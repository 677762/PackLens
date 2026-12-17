using System;
using System.IO;
using System.Security.Cryptography;
using System.Linq;
using System.Threading;
using System.Collections.Generic;
using System.Runtime.InteropServices;

namespace PackLens {
    internal sealed class Entry {
        internal string Path,Hash;
        internal long Size;
        internal bool Directory,Done;
    }
    internal sealed class UnpackResult {
        public long bytes,largest;
        public int count,archives;
        public string output;
        public bool locked;
        public string sha256;
        public string[] members,hashes;
        public long[] lengths;
    }
    [ComVisible(true),ClassInterface(ClassInterfaceType.None)]
    public sealed class Extractor : IOpening, IVolumes, IPassword, IExtraction, ISink, IDisposable {
        const long Max=512*Storage.GiB;
        readonly PackageSource src;
        readonly Work job;
        readonly IArchiveReader reader;
        readonly string prefix;
        readonly byte[] scratch=new byte[1024*1024];
        internal readonly List<Entry> Entries=new List<Entry>();
        internal long Bytes,Largest;
        internal bool Locked;
        bool passwordRequested;
        Stream current;
        bool verifying,compare;
        SHA256 itemHash;
        Stage stage;
        Entry entry;
        long offset;
        Extractor(PackageSource input,Work work,string baseDir){
            src=input;job=work;prefix=baseDir;
            reader=Seven.Reader(src.Format);
        }
        public void Dispose(){
            try{if(itemHash!=null)itemHash.Dispose();if(current!=null)current.Dispose();}
            finally{try{reader.Close();}finally{Marshal.FinalReleaseComObject(reader);}}
        }
        int Poll(){try{job.Check();return 0;}catch(Exception e){return job.Fail(e);}}
        public int SetTotal(IntPtr files,IntPtr bytes){return Poll();}
        public int SetCompleted(IntPtr files,IntPtr bytes){return Poll();}
        public int SetTotal(ulong total){return Poll();}
        public int SetCompleted(IntPtr complete){return Poll();}
        public int PrepareOperation(int mode){return Poll();}
        public int CryptoGetTextPassword(out string password){
            passwordRequested=true;password=src.Password;
            if(String.IsNullOrEmpty(password))return job.Fail(new IOException("PASSWORD:此压缩包需要密码。"));
            return Poll();
        }
        public int GetProperty(uint key,out Property value){
            value=new Property();
            try{
                if(key==4){
                    value.type=8;
                    value.ptr=Marshal.StringToBSTR(src.Volumes==null?src.Name:src.Volumes[0]);
                }else if(key==7){
                    value.type=21;value.number=(ulong)(src.Volumes==null?src.Length:src.Files[0].Length);
                }
                return Poll();
            }catch(Exception e){return job.Fail(e);}
        }
        public int GetStream(string name,out IInput stream){
            stream=null;
            try{
                job.Check();
                if(src.Volumes==null)return 1;
                int i=Array.FindIndex(src.Volumes,n=>String.Equals(n,name,StringComparison.OrdinalIgnoreCase));
                if(i<0)return 1;
                stream=new RangeReader(src,i,job);
                return 0;
            }catch(Exception e){return job.Fail(e);}
        }
        object Get(uint i,uint key){
            Property p;
            int rc=reader.GetProperty(i,key,out p);
            if(rc!=0)throw new IOException("无法读取压缩包目录属性。");
            return p.Take();
        }
        bool Flag(uint i,uint key){return Object.Equals(Get(i,key),true);}
        long Number(uint i,uint key){return (long)(Get(i,key)??0L);}
        internal static string Relative(string raw){
            if(String.IsNullOrWhiteSpace(raw) || raw.Length>240 || raw.IndexOf('\0')>=0)
                throw new IOException("条目路径为空或过长。");
            var parts=raw.Replace('/','\\').Split('\\');
            if(parts.Length>48)throw new IOException("目录深度超过 48 层。");
            return String.Join("\\",parts.Select(Output.Leaf));
        }
        void Inspect(){
            job.Check();
            ulong scan=0;
            int rc=reader.Open(new RangeReader(src,0,job),ref scan,this);
            job.Check();
            if(rc!=0)throw new IOException(passwordRequested?"PASSWORD:密码错误或加密目录损坏。":"无法打开压缩包，可能缺卷或数据已损坏。");
            Property av;
            if(reader.GetArchiveProperty(71,out av)!=0 || (long)(av.Take()??0L)!=0)
                throw new IOException("目录存在错误，可能缺卷或数据不完整。");
            uint count;
            if(reader.GetNumberOfItems(out count)!=0 || count==0 || count>100000 || count+job.Count>100000)
                throw new IOException("压缩包为空或累计条目超过 100,000。");
            var names=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            var parents=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            var files=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            long pathChars=0;
            for(uint i=0;i<count;i++){
                job.Check();
                bool directory=Flag(i,6);
                string path=Path.Combine(prefix,Relative(Get(i,3) as string));
                if((pathChars+=path.Length)>8000000)throw new IOException("路径清单过大。");
                if(!names.Add(path) || (!directory && parents.Contains(path)))throw new IOException("条目重名或有目录冲突。");
                for(string d=Path.GetDirectoryName(path);!String.IsNullOrEmpty(d);d=Path.GetDirectoryName(d)){
                    if(files.Contains(d))throw new IOException("文件与目录同名。");
                    parents.Add(d);
                }
                if(!directory)files.Add(path);
                long attr=Number(i,9),mode=Number(i,53);
                if(mode==0)mode=attr>>16;
                long kind=mode&0xF000;
                if((attr&0x440)!=0 || (kind!=0 && kind!=(directory?0x4000:0x8000)) ||
                    Get(i,54)!=null || Get(i,90)!=null || Get(i,95)!=null ||
                    Flag(i,63) || Flag(i,21) || Flag(i,65))
                    throw new IOException("拒绝链接、设备、数据流或特殊文件。");
                if(Flag(i,16)||Flag(i,17))throw new IOException("分卷不完整，请重新导入完整卷组。");
                if(Number(i,18)>512L*1024*1024)throw new IOException("解压字典超出限制。");
                Locked|=Flag(i,15);
                object rawSize=Get(i,7);
                if(rawSize==null && !directory)throw new IOException("文件大小未知，无法预检。");
                long size=(long)(rawSize??0L);
                if(size<0 || (directory && size!=0) || size>Max-job.Total-Bytes)
                    throw new IOException("展开容量超出每个任务 512 GiB 额度。");
                Bytes+=size;Largest=Math.Max(Largest,size);
                Entries.Add(new Entry{Path=path,Size=size,Directory=directory});
            }
            if(Bytes>64*1024*1024 && (Bytes-1)/1000>=Math.Max(src.Length+(src.Tail==null?0:src.Tail.Length),1))
                throw new IOException("解压倍率超过 1,000 倍，已阻止写入。");
            if(Locked && String.IsNullOrEmpty(src.Password))throw new IOException("PASSWORD:请输入此包的解压密码。");
            job.Total+=Bytes;job.Count+=Entries.Count;job.Archives++;
        }
        public int GetStream(uint index,out ISink sink,int mode){
            sink=null;
            try{
                job.Check();
                if(mode!=0)return 0;
                if(entry!=null || index>=Entries.Count)throw new IOException("条目状态错误。");
                entry=Entries[(int)index];offset=0;
                if(entry.Done)throw new IOException("重复条目。");
                job.Current=entry.Path;
                if(verifying){
                    if(!entry.Directory){
                        if(compare)itemHash=SHA256.Create();
                        current=Stream.Null;sink=this;
                    }
                }
                else if(entry.Directory)stage.DirectoryFor(entry.Path);
                else{current=stage.NewFile(entry.Path);sink=this;}
                return 0;
            }catch(Exception e){return job.Fail(e);}
        }
        public int Write(IntPtr bytes,uint size,IntPtr done){
            if(done!=IntPtr.Zero)Marshal.WriteInt32(done,0);
            try{
                if(current==null || size>entry.Size-offset)throw new IOException("实际写入超出声明大小。");
                for(long at=0;at<size;){
                    int amount=(int)Math.Min(size-at,scratch.Length);
                    job.CheckSpace(amount);
                    Marshal.Copy(new IntPtr(bytes.ToInt64()+at),scratch,0,amount);
                    if(itemHash!=null)itemHash.TransformBlock(scratch,0,amount,null,0);
                    current.Write(scratch,0,amount);
                    at+=amount;offset+=amount;job.Written+=amount;
                    // Report the start of decoding even if the digest just reported progress.
                    job.Tick(verifying && job.Written==amount);
                }
                if(done!=IntPtr.Zero)Marshal.WriteInt32(done,(int)size);
                return 0;
            }catch(Exception e){return job.Fail(e);}
        }
        public int SetOperationResult(int result){
            try{
                job.Check();
                if(current!=null){current.Dispose();current=null;}
                if(result!=0){
                    if(result==9 || ((Locked||passwordRequested) && (result==2||result==3)))
                        throw new IOException("PASSWORD:密码错误或加密内容损坏。");
                    throw new IOException(result==1?"此压缩算法暂不支持。":"内容校验失败，可能存在损坏或缺卷。");
                }
                if(entry==null)return 0;
                if(offset!=entry.Size)throw new IOException("解压后长度与声明不符。");
                if(itemHash!=null){
                    entry.Hash=Finish(itemHash);itemHash.Dispose();itemHash=null;
                }
                entry.Done=true;job.Completed++;entry=null;job.Tick(false);
                return 0;
            }catch(Exception e){return job.Fail(e);}
        }
        void Decode(Stage destination){
            job.Check();stage=destination;
            int rc;
            // A cancelled Write may return without SetOperationResult. Release
            // the exclusive file handle before Stage.Dispose attempts rollback.
            try{rc=reader.Extract(IntPtr.Zero,UInt32.MaxValue,0,this);}
            finally{if(current!=null){current.Dispose();current=null;}}
            job.Check();
            if(rc!=0 || Entries.Any(e=>!e.Done))throw new IOException("解压未完成，已撤销本次输出。");
        }
        static string Finish(SHA256 hash){
            hash.TransformFinalBlock(new byte[0],0,0);
            return BitConverter.ToString(hash.Hash).Replace("-","").ToLowerInvariant();
        }
        // The range and file handles are validated by PackageSource.Open. No staging directory
        // or output paths are created for a test. Feed the actual decoder to a discard sink.
        internal static string HashRange(PackageSource source,Work job){
            if(source.Files.Count!=1||source.Tail!=null||source.Volumes!=null)
                throw new IOException("请使用完整单文件校验。");
            var input=source.Files[0];input.Position=source.Start;
            long left=source.Length;
            var block=new byte[1024*1024];
            using(var hash=SHA256.Create()){
                while(left>0){
                    job.Check();
                    int n=input.Read(block,0,(int)Math.Min(left,block.Length));
                    if(n<=0)throw new IOException("文件读取不完整。");
                    hash.TransformBlock(block,0,n,null,0);left-=n;
                    job.Written=source.Length-left;job.Total=source.Length;job.Tick(false);
                }
                job.Check(); job.Written=job.Total=0;
                return Finish(hash);
            }
        }
        internal static UnpackResult Verify(PackageSource source,Work job,bool compare,bool quick=false){
            string digest=HashRange(source,job);
            using(var extract=new Extractor(source,job,""){verifying=true,compare=compare}){
                extract.Inspect();
                if(quick && extract.Bytes>256L*1024*1024)
                    throw new IOException("展开后超过 256 MiB，请转到完整性校验。");
                if(compare && extract.Entries.Count>1000)throw new IOException("与打包清单中的数量不符。");
                extract.Decode(null);
                job.Check();
                if(job.Written!=job.Total||job.Completed!=job.Count)throw new IOException("内容校验未完成。");
                var files=extract.Entries.Where(e=>!e.Directory).ToList();
                var result=new UnpackResult{bytes=extract.Bytes,count=files.Count,sha256=digest};
                if(compare){
                    if(files.Count!=extract.Entries.Count)throw new IOException("包内存在额外目录。");
                    result.members=files.Select(e=>e.Path.Replace('\\','/')).ToArray();
                    result.lengths=files.Select(e=>e.Size).ToArray();
                    result.hashes=files.Select(e=>e.Hash).ToArray();
                }
                job.Tick(true);return result;
            }
        }
        static string Kind(string path){
            var b=new byte[8];
            using(var file=File.OpenRead(path)){if(file.Read(b,0,8)!=8)return null;}
            string sig=BitConverter.ToString(b);
            if(sig.StartsWith("50-4B-03-04"))return "ZIP";
            if(sig.StartsWith("37-7A-BC-AF-27-1C"))return "7z";
            if(sig.StartsWith("52-61-72-21-1A-07-00"))return "RAR 4";
            if(sig=="52-61-72-21-1A-07-01-00")return "RAR 5";
            return null;
        }
        void Children(Stage target,int reserve,int depth){
            if(depth>=3)return;
            foreach(var e in Entries){
                job.Check();
                if(e.Directory || !new[]{".zip",".7z",".rar"}.Contains(Path.GetExtension(e.Path).ToLowerInvariant()))continue;
                var path=Path.Combine(target.Root,e.Path);
                string format=Kind(path);
                if(format==null)continue;
                if(job.Archives>=32)throw new IOException("嵌套包数量超过 32，请关闭自动展开。");
                string nested=e.Path+".contents";
                if(Directory.Exists(Path.Combine(target.Root,nested)) || File.Exists(Path.Combine(target.Root,nested)))
                    throw new IOException("嵌套输出目录重名。");
                using(var sub=new PackageSource{Format=format,Length=e.Size,Password=src.Password,Name=Path.GetFileName(path)}){
                    sub.Open(new[]{path},new[]{e.Size},new[]{new DateTimeOffset(File.GetLastWriteTimeUtc(path)).ToUnixTimeMilliseconds()});
                    using(var child=new Extractor(sub,job,nested)){
                        child.Inspect();child.ValidateTarget(target.Parent,reserve);
                        child.Decode(target);child.Children(target,reserve,depth+1);
                    }
                }
            }
        }
        void ValidateTarget(string folder,int reserve){
            if(Entries.Any(e=>folder.Length+e.Path.Length+Math.Max(50,src.Name.Length+10)>246))
                throw new IOException("解包路径过长，请选择更短的输出路径。");
            job.Drive=Storage.Check(folder,Bytes+Entries.Count*4096L+1048576,Largest,reserve);
            job.Reserve=reserve*Storage.GiB;
        }
        internal static UnpackResult Run(PackageSource source,Work job,string folder,int reserve,bool nested){
            using(var extract=new Extractor(source,job,"")){
                extract.Inspect();
                var result=new UnpackResult{bytes=extract.Bytes,largest=extract.Largest,count=extract.Entries.Count,
                    locked=extract.Locked,archives=1};
                if(folder==null)return result;
                var name=Output.Leaf(Path.GetFileNameWithoutExtension(source.Name));
                extract.ValidateTarget(folder,reserve);
                using(var stage=new Stage(folder)){
                    extract.Decode(stage);
                    if(nested)extract.Children(stage,reserve,0);
                    job.Check();
                    if(job.Written!=job.Total || job.Completed!=job.Count)throw new IOException("未完成全部文件。");
                    result.output=stage.Finish(name);
                    result.bytes=job.Written;result.count=job.Completed;result.archives=job.Archives;
                    job.Tick(true);
                    return result;
                }
            }
        }
    }
}
