using System;
using System.IO;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;

namespace PackLens {
    internal static class FileParts {
        const string Suffix=".packlens.json";
        static string Digest(SHA256 hash){
            hash.TransformFinalBlock(new byte[0],0,0);
            return BitConverter.ToString(hash.Hash).Replace("-","").ToLowerInvariant();
        }
        static string Part(string name,int i){return name+"."+(i+1).ToString("D3",System.Globalization.CultureInfo.InvariantCulture);}
        static string Transfer(Stream input,long size,Action<byte[],int> write,SHA256 total,byte[] buffer,CancellationToken token,Action<int> tick){
            using(var hash=SHA256.Create()){
                while(size>0){
                    token.ThrowIfCancellationRequested();
                    int n=input.Read(buffer,0,(int)Math.Min(buffer.Length,size));
                    if(n==0)throw new IOException("读取意外中断，请重新导入文件。");
                    total.TransformBlock(buffer,0,n,null,0);
                    hash.TransformBlock(buffer,0,n,null,0);
                    write(buffer,n);
                    size-=n;tick(n);
                }
                return Digest(hash);
            }
        }
        internal static object Run(string[] paths,Request q,string root,int floor,CancellationToken token,Action<long> progress){
            FileTools.Validate(paths,q.sizes,q.times);
            bool split=q.op=="splitFile";
            string name=Output.Leaf(q.name);
            if(name!=q.name||name.Length>225||q.size<1000||q.size>1000000000000L)
                throw new IOException("请检查文件名和分片大小。");
            long size=0;
            foreach(long s in q.sizes)size=checked(size+s);
            long pieces=size==0?0:1+(size-1)/q.size;
            if(pieces<2||pieces>999)throw new IOException("请调整分片大小，每次可分成 2 至 999 片。");
            int count=(int)pieces;
            var drive=Storage.Check(root,size+131072,split?q.size:size,floor);
            long processed=0,last=-1;
            Action<int> tick=n=>{
                processed+=n;
                long now=(long)(processed*1000.0/size);
                if(now!=last){
                    last=now;
                    if(drive.AvailableFreeSpace<floor*Storage.GiB)throw new IOException("可用空间已低于保护线。");
                    progress(now);
                }
            };
            byte[] buffer=new byte[1024*1024];
            using(var total=SHA256.Create()){
                if(split){
                    if(paths.Length!=1||Path.GetFileName(paths[0])!=name)
                        throw new IOException("请一次选择一个原文件。");
                    using(var input=File.Open(paths[0],FileMode.Open,FileAccess.Read,FileShare.Read))
                    using(var stage=new Stage(root)){
                        FileTools.Validate(paths,q.sizes,q.times);
                        var hashes=new string[count];
                        for(int i=0;i<count;i++){
                            token.ThrowIfCancellationRequested();
                            using(var part=stage.NewFile(Part(name,i))){
                                long len=Math.Min(q.size,size-i*q.size);
                                hashes[i]=Transfer(input,len,(buf,n)=>part.Write(buf,0,n),total,buffer,token,tick);
                                part.Flush(true);
                                if(part.Length!=len)throw new IOException("分片长度异常。");
                            }
                        }
                        string sha256=Digest(total);
                        var manifest=new{format="PackLens/1",name,size,chunk=q.size,hashes,sha256};
                        byte[] data=Encoding.UTF8.GetBytes(new JavaScriptSerializer().Serialize(manifest));
                        using(var file=stage.NewFile(name+Suffix)){file.Write(data,0,data.Length);file.Flush(true);}
                        token.ThrowIfCancellationRequested();
                        Storage.Check(root,0,0,floor);
                        string saved=stage.Finish(name+"-分片");
                        return new{name=saved,sha256,count};
                    }
                }
                if(count!=paths.Length||q.names==null||q.names.Length!=count||String.IsNullOrEmpty(q.data))
                    throw new IOException("分片数量与校验清单不符。");
                using(var output=new Output(root,name,size)){
                    for(int i=0;i<count;i++){
                        string part=Part(name,i);
                        if(Path.GetFileName(paths[i])!=part||q.sizes[i]!=Math.Min(q.size,size-i*q.size))
                            throw new IOException("分片名或长度不匹配 · "+part);
                        using(var input=File.Open(paths[i],FileMode.Open,FileAccess.Read,FileShare.Read)){
                            if(input.Length!=q.sizes[i]||Transfer(input,q.sizes[i],output.Write,total,buffer,token,tick)!=q.names[i])
                                throw new IOException("分片校验失败，未保存 · "+part);
                        }
                    }
                    string sha256=Digest(total);
                    if(sha256!=q.data)throw new IOException("整体 SHA-256 不符，未保存。");
                    token.ThrowIfCancellationRequested();
                    Storage.Check(root,0,0,floor);
                    return new{name=output.Commit(),sha256,count};
                }
            }
        }
    }
}
