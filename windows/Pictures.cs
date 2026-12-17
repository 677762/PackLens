using System;
using System.Diagnostics;
using System.IO;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Text.RegularExpressions;

namespace PackLens {
    // This optional worker receives bytes, never filenames, paths or command-line flags from the UI.
    internal static class Pictures {
        const int MaxInput=64*1024*1024;
        static readonly string Python=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),"Python313","python.exe");
        static readonly string Args="-I -B -S -c \"import base64;exec(base64.b64decode('"+Convert.ToBase64String(Boot.Resource("pictures.py"))+"'))\"";
        internal class Metadata {
            public string error {get;set;}
            public string[] formats {get;set;}
            public string thumb {get;set;}
            public string before {get;set;}
            public string after {get;set;}
            public string kind {get;set;}
            public bool alpha {get;set;}
            public bool multi {get;set;}
            public int width {get;set;}
            public int height {get;set;}
            public int w {get;set;}
            public int h {get;set;}
            public int size {get;set;}
            public string name {get;set;}
        }
        internal static void Add(ref MemoryStream buffer,Request q){
            if(q.start==0){
                if(buffer!=null)buffer.Dispose();
                if(q.size<1||q.size>MaxInput)throw new IOException("单张图片不能超过 64 MiB。");
                buffer=new MemoryStream((int)q.size);
            }
            var data=Convert.FromBase64String(q.data);
            if(data.Length>524288||buffer==null||buffer.Length!=q.start||buffer.Length+data.Length>buffer.Capacity)
                throw new IOException("图片传输中断，请重新添加。");
            buffer.Write(data,0,data.Length);
        }
        internal static Metadata ProcessImage(Request q,MemoryStream input,string dir,CancellationToken token){
            bool probe=q.op=="pictureProbe",save=dir!=null;
            var json=new JavaScriptSerializer{MaxJsonLength=6*1024*1024};
            if(!File.Exists(Python))throw new IOException("本机未安装扩展图片组件。");
            if(!probe&&(input==null||input.Length!=q.size||input.Length!=input.Capacity))
                throw new IOException("图片未传输完整。");
            if(save){
                if(!Regex.IsMatch(q.format??"",@"^(jpg|png|webp|gif|bmp|ico|tiff|heic|avif)$")||
                   Path.GetExtension(Output.Leaf(q.name))!="."+q.format)
                    throw new IOException("请选择图片格式。");
            }
            var options=probe?null:json.Deserialize<System.Collections.Generic.Dictionary<string,object>>(q.data);
            if(!probe){
                options["ext"]=q.format;
                options["save"]=save;
                options["probe"]=false;
            }
            var line=Encoding.UTF8.GetBytes((probe?"{\"probe\":true}":json.Serialize(options))+"\n");
            var psi=new ProcessStartInfo(Python,Args){
                WorkingDirectory=Path.GetDirectoryName(Python),UseShellExecute=false,CreateNoWindow=true,
                RedirectStandardInput=true,RedirectStandardOutput=true,RedirectStandardError=true
            };
            using(var proc=Process.Start(psi))
            using(var timeout=new CancellationTokenSource(probe?12000:120000))
            using(var stop=CancellationTokenSource.CreateLinkedTokenSource(token,timeout.Token))
            using(stop.Token.Register(()=>{try{if(!proc.HasExited)proc.Kill();}catch{}})){
                try{
                    proc.BeginErrorReadLine();
                    using(var stdin=proc.StandardInput.BaseStream){
                        stdin.Write(line,0,line.Length);
                        if(!probe)input.WriteTo(stdin);
                    }
                    using(var reader=new BinaryReader(proc.StandardOutput.BaseStream)){
                        int head=reader.ReadInt32(),size=reader.ReadInt32();
                        if(head<2||head>6*1024*1024||size<0||size>200*1024*1024||(!save&&size!=0))
                            throw new IOException("图片数据异常。");
                        var meta=json.Deserialize<Metadata>(Encoding.UTF8.GetString(reader.ReadBytes(head)));
                        if(meta.error!=null)throw new InvalidDataException(meta.error);
                        if(save){
                            if(size<1||size!=meta.size)throw new IOException("转换后的图片不完整。");
                            var disk=new DriveInfo(Path.GetPathRoot(dir));
                            Storage.Check(dir,size,size,Storage.SystemDisk(disk)?(q.systemReserve??120):(q.otherReserve??20));
                            using(var output=new Output(dir,q.name,size)){
                                byte[] buffer=new byte[131072];
                                for(int left=size;left>0;){
                                    stop.Token.ThrowIfCancellationRequested();
                                    int count=reader.Read(buffer,0,Math.Min(left,buffer.Length));
                                    if(count<=0)throw new EndOfStreamException();
                                    output.Write(buffer,count);left-=count;
                                }
                                if(reader.BaseStream.ReadByte()!=-1)throw new IOException("图片长度异常。");
                                proc.WaitForExit();
                                stop.Token.ThrowIfCancellationRequested();
                                if(proc.ExitCode!=0)throw new IOException("编码未完成，未保存。");
                                meta.name=output.Commit();
                            }
                        }
                        return meta;
                    }
                }catch(Exception){
                    token.ThrowIfCancellationRequested();
                    if(timeout.IsCancellationRequested)throw new IOException("这张图片处理时间太长，请缩小后重试。");
                    throw;
                }finally{
                    try{if(!proc.HasExited&&!proc.WaitForExit(250))proc.Kill();}catch{}
                }
            }
        }
    }
}
