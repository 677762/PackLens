using System;
using System.IO;
using System.Threading;
using System.Diagnostics;
using System.Text.RegularExpressions;
using System.Text;

namespace PackLens {
    // Never opens a destination by its final name for writing.
    // A complete, flushed temporary file is renamed with no replace permission.
    internal sealed class Output : IDisposable {
        readonly string parent, name, temp;
        readonly long expected;
        FileStream stream;
        bool published;
        public static string Leaf(string raw) {
            if(String.IsNullOrWhiteSpace(raw) || raw.Length>240 || raw!=raw.Trim() ||
                raw.EndsWith(".") || raw.IndexOfAny(Path.GetInvalidFileNameChars())>=0 ||
                Regex.IsMatch(raw, @"^(con(in\$|out\$)?|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(\.|$)|[\u007f-\u009f\u202a-\u202e\u2066-\u2069]", RegexOptions.IgnoreCase))
                throw new IOException("文件名不安全或过长。");
            return raw.Normalize(NormalizationForm.FormC);
        }
        public static void CheckDirectory(string dir) {
            for(var p=new DirectoryInfo(dir); p!=null; p=p.Parent)
                if(!p.Exists || (p.Attributes & FileAttributes.ReparsePoint)!=0)
                    throw new IOException("请选择不含链接或重定向的本机目录。");
        }
        public static string FreshDirectory(string dir,string name) {
            CheckDirectory(dir);
            name=Leaf(name);
            for(int i=1;i<=10000;i++){
                var next=Path.Combine(dir,i==1?name:name+" ("+i+")");
                if(File.Exists(next)||Directory.Exists(next))continue;
                Directory.CreateDirectory(next);
                CheckDirectory(next);
                return next;
            }
            throw new IOException("输出目录重名过多。");
        }
        public Output(string dir,string leaf,long size) {
            CheckDirectory(dir);
            parent=dir; name=Leaf(leaf);expected=size;
            if(size<0)throw new IOException("写入长度无效。");
            var root=Path.GetPathRoot(dir);
            if(!String.IsNullOrEmpty(root) && root.Length==3){
                var drive=new DriveInfo(root);
                if(drive.IsReady && drive.DriveType==DriveType.Fixed){
                    if(size>=4294967296L && drive.DriveFormat=="FAT32")
                        throw new IOException("FAT32 无法保存 4 GiB 及以上文件，请另选输出目录。");
                    if(size>drive.AvailableFreeSpace)
                        throw new IOException("输出盘可用空间不足，未开始写入。请更换目录后重试。");
                }
            }
            temp=Path.Combine(dir,".packlens-"+Guid.NewGuid().ToString("N")+".partial");
            stream=new FileStream(temp,FileMode.CreateNew,FileAccess.Write,FileShare.None,65536,FileOptions.SequentialScan);
        }
        public void Write(byte[] data,int count){Write(data,0,count);}
        internal void Write(byte[] data,int offset,int count){
            if(count>expected-stream.Position)throw new IOException("写入大小超出预期。");
            stream.Write(data,offset,count);
        }
        public string Commit(){return Publish(expected);}
        // Compressed length is unknown until ZipArchive writes the central directory.
        internal long Written { get{return stream.Position;} }
        internal string CommitPackage(){
            if(stream.Position<22||stream.Position>expected)throw new IOException("压缩包写入长度异常。");
            return Publish(stream.Position);
        }
        string Publish(long actual){
            if(stream.Position!=actual)throw new IOException("写入长度不符。");
            stream.Flush(true);stream.Dispose();stream=null;
            string leaf=PublishPrepared(parent,name,temp);
            published=true;
            return leaf;
        }
        internal static string PublishPrepared(string parent,string name,string temp){
            CheckDirectory(parent);Leaf(name);
            if(!String.Equals(Path.GetDirectoryName(Path.GetFullPath(temp)).TrimEnd(Path.DirectorySeparatorChar),
                              Path.GetFullPath(parent).TrimEnd(Path.DirectorySeparatorChar),StringComparison.OrdinalIgnoreCase)||
               (File.GetAttributes(temp)&FileAttributes.ReparsePoint)!=0)
                throw new IOException("临时输出路径异常。");
            var ext=Path.GetExtension(name);
            for(int i=1;i<=10000;i++){
                string next=i==1?name:Path.GetFileNameWithoutExtension(name)+" ("+i+")"+ext;
                var dest=Path.Combine(parent,next);
                if(Directory.Exists(dest)||File.Exists(dest)) continue;
                try{File.Move(temp,dest);return next;}
                catch(IOException){if(!File.Exists(dest)&&!Directory.Exists(dest))throw;}
            }
            throw new IOException("输出文件重名过多。");
        }
        public void Dispose(){
            if(stream!=null){stream.Dispose();stream=null;}
            if(!published && File.Exists(temp)) File.Delete(temp);
        }

        public static string Copy(string dir,string name,string[] paths,long[] sizes,long[] timestamps,long start,long length,
                                  CancellationToken token,Action<long> progress,Output existing=null){
            if(start<0 || length<=0 || sizes.Length!=paths.Length || timestamps.Length!=paths.Length)
                throw new IOException("文件范围错误。");
            var timer=Stopwatch.StartNew();
            byte[] buf=new byte[2*1024*1024];
            long done=0;
            var output=existing??new Output(dir,name,length);
            try{
                for(int i=0;i<paths.Length && done<length;i++){
                    token.ThrowIfCancellationRequested();
                    var info=new FileInfo(paths[i]);
                    if(!info.Exists || (info.Attributes & (FileAttributes.Directory|FileAttributes.ReparsePoint))!=0)
                        throw new IOException("源文件无效或为链接。");
                    using(var input=new FileStream(paths[i],FileMode.Open,FileAccess.Read,FileShare.Read,65536,FileOptions.SequentialScan)){
                        if(input.Length!=sizes[i] || Math.Abs(new DateTimeOffset(File.GetLastWriteTimeUtc(paths[i])).ToUnixTimeMilliseconds()-timestamps[i])>1)
                            throw new IOException("源文件已改变，请重新导入。");
                        if(start>=input.Length){start-=input.Length;continue;}
                        input.Position=start;start=0;
                        while(done<length && input.Position<input.Length){
                            token.ThrowIfCancellationRequested();
                            int read=input.Read(buf,0,(int)Math.Min(buf.Length,length-done));
                            if(read<=0)throw new IOException("源文件意外中断。");
                            token.ThrowIfCancellationRequested();
                            output.Write(buf,read);done+=read;
                            if(timer.ElapsedMilliseconds>80){progress(done);timer.Restart();}
                        }
                    }
                }
                token.ThrowIfCancellationRequested();
                if(done!=length)throw new IOException("源文件大小不足。");
                return existing==null?output.Commit():"";
            }finally{if(existing==null)output.Dispose();}
        }
    }
}
