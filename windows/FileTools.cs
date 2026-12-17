using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Security.Cryptography;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;

namespace PackLens {
    internal static class FileTools {
        static void CheckSource(string path,long size,long time){
            var f=new FileInfo(path);
            if(!f.Exists || (f.Attributes & (FileAttributes.ReparsePoint|FileAttributes.Directory))!=0)
                throw new IOException("源文件已移动或为链接，请重新拖入文件。");
            if(size!=f.Length || Math.Abs(new DateTimeOffset(f.LastWriteTimeUtc).ToUnixTimeMilliseconds()-time)>1)
                throw new IOException("源文件已改变，请重新拖入。");
        }
        internal static void Validate(string[] paths,long[] sizes,long[] times){
            if(paths==null||sizes==null||times==null||paths.Length<1||paths.Length>1000||
                sizes.Length!=paths.Length||times.Length!=paths.Length)throw new IOException("文件列表不完整。");
            for(int i=0;i<paths.Length;i++)CheckSource(paths[i],sizes[i],times[i]);
        }
        // The native side derives the destination directory and base name from the chosen File.
        internal static string Rename(string[] paths,long[] sizes,long[] times,string name,string copyTo,
                                      int reserve,CancellationToken token,Action<long> progress){
            Validate(paths,sizes,times);
            if(paths.Length!=1)throw new IOException("请一次选择一个文件。");
            string source=paths[0],old=Path.GetFileName(source);
            int cut=old.LastIndexOf('.');
            string prefix=(cut>0?old.Substring(0,cut):old)+".";
            Output.Leaf(name);
            if(!name.StartsWith(prefix,StringComparison.Ordinal)||
                name.Equals(old,StringComparison.OrdinalIgnoreCase)||name.Length-prefix.Length>64||
                !Regex.IsMatch(name.Substring(prefix.Length),@"\A[\p{L}\p{N}_+-]+(\.[\p{L}\p{N}_+-]+)*\z"))
                throw new IOException("请保留原文件名，只更改后缀。");
            token.ThrowIfCancellationRequested();
            if(copyTo!=null){
                Storage.Check(copyTo,sizes[0],sizes[0],reserve);
                if(sizes[0]!=0)return Output.Copy(copyTo,name,paths,sizes,times,0,sizes[0],token,progress);
                using(var empty=new Output(copyTo,name,0))return empty.Commit();
            }
            string dir=Path.GetDirectoryName(source);
            Output.CheckDirectory(dir);
            string dest=Path.Combine(dir,name);
            if(File.Exists(dest)||Directory.Exists(dest))throw new IOException("原目录已有同名项目。请换一个后缀或选择另存副本。");
            CheckSource(source,sizes[0],times[0]);
            token.ThrowIfCancellationRequested();
            File.Move(source,dest);
            return name;
        }

        // All destinations share one logical archive starting at zero, regardless of cover length.
        // Non-seekable ZipArchive writes data descriptors, so no second archive is staged.
        sealed class Payload : Stream {
            readonly Output[] outputs;
            readonly CancellationToken token;
            internal SHA256 Digest;
            long used;
            internal Payload(Output[] dest,CancellationToken stop){outputs=dest;token=stop;}
            public override bool CanRead{get{return false;}}
            public override bool CanSeek{get{return false;}}
            public override bool CanWrite{get{return true;}}
            public override long Position{get{return used;}set{throw new NotSupportedException();}}
            public override long Length{get{return used;}}
            public override void Flush(){}
            public override void Write(byte[] buffer,int offset,int count){
                token.ThrowIfCancellationRequested();
                if(Digest!=null)Digest.TransformBlock(buffer,offset,count,null,0);
                foreach(var output in outputs)output.Write(buffer,offset,count);
                used+=count;
            }
            public override int Read(byte[] b,int i,int n){throw new NotSupportedException();}
            public override void SetLength(long n){throw new NotSupportedException();}
            public override long Seek(long p,SeekOrigin way){throw new NotSupportedException();}
        }
        static void CheckMembers(string[] members,int count){
            if(members==null||members.Length!=count)throw new IOException("文件清单不匹配。");
            var files=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            var dirs=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach(string path in members){
                string[] parts=path.Split('/');
                if(parts.Length>48||path.Length>240||Encoding.UTF8.GetByteCount(path)>1024)throw new IOException("包内路径过长。");
                string key="";
                for(int i=0;i<parts.Length;i++){
                    key+=(i>0?"/":"")+Output.Leaf(parts[i]);
                    if(files.Contains(key))throw new IOException("包内文件重名。");
                    if(i==parts.Length-1){
                        if(dirs.Contains(key))throw new IOException("包内路径冲突。");
                        files.Add(key);
                    }else dirs.Add(key);
                }
            }
        }
        internal static string Create(string dir,string name,string[] paths,long[] sizes,long[] times,
                string[] members,byte[] cover,bool reuse,int reserve,CancellationToken token,Action<long> progress){
            return CreateMany(dir,new[]{name},paths,sizes,times,members,new[]{cover},reuse?"zip":null,reserve,token,progress)[0];
        }
        static string FinishHash(SHA256 digest){
            digest.TransformFinalBlock(new byte[0],0,0);
            return BitConverter.ToString(digest.Hash).Replace("-","").ToLowerInvariant();
        }
        static bool Movie(byte[] b){
            bool moov=false,mdat=false;
            int i=0;
            if(b.Length<24||Encoding.ASCII.GetString(b,4,4)!="ftyp")return false;
            while(i+8<=b.Length){
                long n=((long)b[i]<<24)+(b[i+1]<<16)+(b[i+2]<<8)+b[i+3];
                if(n==1&&i+16<=b.Length){
                    if(BitConverter.ToUInt32(b,i+8)!=0)return false;
                    n=((long)b[i+12]<<24)+(b[i+13]<<16)+(b[i+14]<<8)+b[i+15];
                    if(n<16)return false;
                }
                if(n<8||n>b.Length-i)return false;
                var type=Encoding.ASCII.GetString(b,i+4,4);
                moov|=type=="moov";mdat|=type=="mdat";i+=(int)n;
            }
            return i==b.Length&&moov&&mdat;
        }
        static bool ValidCover(string ext,byte[] b){
            int n=b.Length;
            if(n<14||n>1572864)return false;
            switch(ext){
                case ".png":return n>=45&&b.Take(8).SequenceEqual(new byte[]{137,80,78,71,13,10,26,10})&&
                    b.Skip(n-12).SequenceEqual(new byte[]{0,0,0,0,73,69,78,68,174,66,96,130});
                case ".jpg":return b[0]==255&&b[1]==216&&b[2]==255&&b[n-2]==255&&b[n-1]==217;
                case ".gif":return (Encoding.ASCII.GetString(b,0,6)=="GIF87a"||Encoding.ASCII.GetString(b,0,6)=="GIF89a")&&b[n-1]==59;
                case ".webp":return n>=26&&Encoding.ASCII.GetString(b,0,4)=="RIFF"&&
                    Encoding.ASCII.GetString(b,8,4)=="WEBP"&&BitConverter.ToUInt32(b,4)==n-8;
                case ".mp4":return Movie(b);
                default:return false;
            }
        }
        internal static string[] CreateMany(string dir,string[] names,string[] paths,long[] sizes,long[] times,
                string[] members,byte[][] covers,string original,int reserve,CancellationToken token,Action<long> progress,long start=0,string[] hashes=null,long? shrinkLimit=null){
            Validate(paths,sizes,times);
            CheckMembers(members,paths.Length);
            if(hashes!=null && hashes.Length!=paths.Length+1)throw new IOException("校验清单不完整。");
            bool reuse=original!=null;
            if(reuse&&(paths.Length!=1||!(new[]{"zip","7z","rar"}).Contains(original)))
                throw new IOException("请只选择一个可复用的原包。");
            if(start!=0&&(!reuse||start<14||start>1572864||start>=sizes[0]))throw new IOException("原封面范围无效。");
            if(names==null||covers==null||names.Length!=covers.Length||names.Length<1||names.Length>6)
                throw new IOException("输出列表无效。");
            var seen=new HashSet<string>();
            for(int i=0;i<names.Length;i++){
                string ext=Path.GetExtension(Output.Leaf(names[i])).ToLowerInvariant();
                if(!seen.Add(ext)||(covers[i]==null?ext!="."+(original??"zip"):!ValidCover(ext,covers[i])))
                    throw new IOException("封面与输出格式不符或格式重复。");
            }
            long total=sizes.Sum()-start,archive=checked(total+(reuse?0:total/50+4096L*paths.Length+65536));
            var caps=covers.Select(b=>checked(archive+(b==null?0:b.Length))).ToArray();
            long cap=caps.Sum();
            var disk=Storage.Check(dir,cap,caps.Max(),reserve);
            var watch=Stopwatch.StartNew();
            var buffer=new byte[1024*1024];
            long read=0,next=0;
            var outputs=new Output[names.Length];
            var saved=new List<string>();
            try{
                for(int i=0;i<outputs.Length;i++){
                    token.ThrowIfCancellationRequested();
                    outputs[i]=new Output(dir,names[i],caps[i]);
                    if(covers[i]!=null)outputs[i].Write(covers[i],covers[i].Length);
                }
                // Hash the exact byte streams entering the compressor and leaving it, before fan-out.
                using(var digest=hashes==null?null:SHA256.Create())
                using(var payload=new Payload(outputs,token){Digest=digest}){
                    using(var zip=reuse?null:new ZipArchive(payload,ZipArchiveMode.Create,true,Encoding.UTF8)){
                        for(int i=0;i<paths.Length;i++){
                            token.ThrowIfCancellationRequested();
                            using(var src=new FileStream(paths[i],FileMode.Open,FileAccess.Read,FileShare.Read,65536,FileOptions.SequentialScan)){
                                CheckSource(paths[i],sizes[i],times[i]);
                                if(start>0)src.Position=start;
                                var entry=reuse?null:zip.CreateEntry(members[i],shrinkLimit.HasValue?CompressionLevel.Optimal:CompressionLevel.Fastest);
                                var stamp=File.GetLastWriteTime(paths[i]);
                                if(entry!=null&&stamp.Year>=1980&&stamp.Year<=2107)entry.LastWriteTime=stamp;
                                using(var sourceHash=hashes==null||reuse?null:SHA256.Create())
                                using(var item=reuse?null:entry.Open()){
                                    int n;
                                    while((n=src.Read(buffer,0,buffer.Length))>0){
                                        token.ThrowIfCancellationRequested();
                                        if(read>=next){
                                            if(disk.AvailableFreeSpace<reserve*Storage.GiB+Math.Min(cap,10*1024*1024L*outputs.Length))
                                                throw new IOException("可用空间低于保护线，已停止制作。");
                                            next=read+8*1024*1024;
                                        }
                                        if(sourceHash!=null)sourceHash.TransformBlock(buffer,0,n,null,0);
                                        (item??payload).Write(buffer,0,n);read+=n;
                                        if(read==n||watch.ElapsedMilliseconds>80){progress(read);watch.Restart();}
                                    }
                                    if(sourceHash!=null)hashes[i+1]=FinishHash(sourceHash);
                                }
                            }
                        }
                    }
                    if(digest!=null)hashes[0]=FinishHash(digest);
                }
                token.ThrowIfCancellationRequested();
                if(read!=total)throw new IOException("源文件长度异常，已停止制作。");
                if(disk.AvailableFreeSpace<reserve*Storage.GiB)throw new IOException("磁盘容量已低于保护线。");
                if(shrinkLimit.HasValue){
                    if(outputs[0].Written>=total)throw new IOException("无损 ZIP 没有变小，已保留原文件。");
                    if(shrinkLimit.Value>0&&outputs[0].Written>shrinkLimit.Value)throw new IOException("无损 ZIP 超出目标大小，请放宽目标。");
                }
                foreach(var dest in outputs)saved.Add(reuse?dest.Commit():dest.CommitPackage());
                return saved.ToArray();
            }catch(IOException ex){
                if(saved.Count==0)throw;
                throw new IOException("已保存 "+String.Join("、",saved)+"。其余输出未完成。"+ex.Message,ex);
            }finally{
                foreach(var dest in outputs)if(dest!=null)dest.Dispose();
            }
        }
    }
}
