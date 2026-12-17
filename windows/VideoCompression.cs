using System;
using System.IO;
using System.Diagnostics;
using System.Globalization;
using System.Threading;
using System.Linq;
using System.Web.Script.Serialization;

namespace PackLens {
    // Only host-resolved input files and fixed, local codec installations are accepted.
    internal static class VideoCompression {
        static string Bin(){
            var packages=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "Microsoft","WinGet","Packages","Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe");
            var dirs=new[]{Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),"ffmpeg","bin")}.AsEnumerable();
            if(Directory.Exists(packages))
                dirs=dirs.Concat(Directory.GetDirectories(packages,"ffmpeg-*_build").OrderByDescending(x=>x).Select(x=>Path.Combine(x,"bin")));
            foreach(string dir in dirs){
                if(!Directory.Exists(dir))continue;
                Output.CheckDirectory(dir);
                if(new[]{"ffmpeg.exe","ffprobe.exe"}.All(n=>File.Exists(Path.Combine(dir,n))&&
                    (File.GetAttributes(Path.Combine(dir,n))&FileAttributes.ReparsePoint)==0))return dir;
            }
            throw new IOException("未找到 FFmpeg 和 FFprobe。请安装 Windows 版 Gyan.FFmpeg 后重试。");
        }
        static string Quote(string value){
            if(!Path.IsPathRooted(value)||value.IndexOf('"')>=0||Path.GetPathRoot(value).Length!=3)
                throw new IOException("请使用本机磁盘上的视频。");
            return "\""+value+"\"";
        }
        static ProcessStartInfo Tool(string bin,string name,string args){
            var info=new ProcessStartInfo(Path.Combine(bin,name+".exe"),args){
                WorkingDirectory=bin,UseShellExecute=false,CreateNoWindow=true,
                RedirectStandardOutput=true,RedirectStandardError=true
            };
            info.EnvironmentVariables.Remove("FFREPORT");
            return info;
        }
        static void Stop(Process p){try{if(!p.HasExited)p.Kill();}catch{}}
        public class Track {public string codec_type {get;set;} public int width {get;set;} public int height {get;set;}}
        public class Format {public string duration {get;set;}}
        public class Media {public Format format {get;set;} public Track[] streams {get;set;} public double seconds; public bool audio;}
        const string Input="-protocol_whitelist file -f mov -enable_drefs 0 -use_absolute_path 0 -i ";
        static Media Probe(string bin,string path,CancellationToken token){
            var info=Tool(bin,"ffprobe","-v error -show_entries format=duration:stream=codec_type,width,height -of json "+Input+Quote(path));
            using(var proc=Process.Start(info))
            using(var timeout=new CancellationTokenSource(30000))
            using(timeout.Token.Register(()=>Stop(proc)))
            using(token.Register(()=>Stop(proc))){
                proc.BeginErrorReadLine();
                var text=proc.StandardOutput.ReadToEnd();
                proc.WaitForExit();token.ThrowIfCancellationRequested();
                if(proc.ExitCode!=0)throw new IOException("无法读取 MP4 视频，请检查视频能否播放。");
                var data=new JavaScriptSerializer().Deserialize<Media>(text);
                if(data==null||data.format==null||data.streams==null||
                    !Double.TryParse(data.format.duration,NumberStyles.Float,CultureInfo.InvariantCulture,out data.seconds)||
                    !(data.seconds>0)||Double.IsInfinity(data.seconds)||!data.streams.Any(t=>t.codec_type=="video"&&t.width>0&&t.height>0))
                    throw new IOException("视频长度或画面异常。");
                data.audio=data.streams.Any(t=>t.codec_type=="audio");
                return data;
            }
        }
        static string EncodeArgs(string path,int rate,int edge,bool audio,bool sample){
            int sound=audio?(rate<180000?32000:rate<500000?64000:rate<1500000?96000:128000):0;
            int video=rate-sound;
            if(video<32000)throw new IOException("目标太小，请适当提高大小，以保留画面和声音。");
            string size="scale=w='min("+edge+",iw)':h='min("+edge+",ih)':force_original_aspect_ratio=decrease:force_divisible_by=2:reset_sar=1";
            return "-hide_banner -v error -nostdin -n -xerror -nostats -progress pipe:2 "+Input+Quote(path)+
                (sample?" -t 2":"")+" -map 0:V:0 -map 0:a:0? -map_metadata -1 -map_chapters -1 -sn -dn -vf \""+size+
                "\" -c:v libx264 -preset veryfast -pix_fmt yuv420p -threads 4 -b:v "+video+
                " -maxrate "+(video*12/10)+" -bufsize "+(video*2)+
                (audio?" -c:a aac -ac 2 -b:a "+sound:" -an")+
                (sample?" -movflags +frag_keyframe+empty_moov+default_base_moof -f mp4 pipe:1":" -movflags +faststart -f mp4 ");
        }
        // The short sample is returned in memory. No directory selection or temporary file is necessary.
        static string Sample(string bin,string args,CancellationToken token){
            using(var proc=Process.Start(Tool(bin,"ffmpeg",args)))
            using(token.Register(()=>Stop(proc)))
            using(var data=new MemoryStream()){
                try{
                    proc.BeginErrorReadLine();
                    byte[] buf=new byte[65536];
                    int n;
                    while((n=proc.StandardOutput.BaseStream.Read(buf,0,buf.Length))>0){
                        if(data.Length+n>7*1024*1024)throw new IOException("预览片段过大，可以直接压缩。");
                        data.Write(buf,0,n);
                    }
                    proc.WaitForExit();token.ThrowIfCancellationRequested();
                    if(proc.ExitCode!=0||data.Length<64)throw new IOException("无法生成视频预览。");
                    return Convert.ToBase64String(data.ToArray());
                }finally{Stop(proc);}
            }
        }
        static bool Encode(string bin,string args,string tmp,DriveInfo drive,int floor,long cap,double seconds,
                           CancellationToken token,Action<long> progress){
            using(var proc=new Process{StartInfo=Tool(bin,"ffmpeg",args+Quote(tmp))}){
                proc.ErrorDataReceived+=(sender,e)=>{
                    long us;
                    if(e.Data!=null&&e.Data.StartsWith("out_time_us=")&&Int64.TryParse(e.Data.Substring(12),out us))
                        progress((long)Math.Min(990,Math.Max(0,us/(seconds*1000))));
                };
                proc.Start();
                using(token.Register(()=>Stop(proc))){
                    try{
                        proc.BeginErrorReadLine();
                        proc.BeginOutputReadLine();
                        while(!proc.WaitForExit(200)){
                            token.ThrowIfCancellationRequested();
                            if(drive.AvailableFreeSpace<floor*Storage.GiB)throw new IOException("磁盘可用空间已低于保护线。");
                            if(File.Exists(tmp)&&new FileInfo(tmp).Length>cap)return false;
                        }
                        proc.WaitForExit();token.ThrowIfCancellationRequested();
                        if(proc.ExitCode!=0)throw new IOException("视频编码失败，请检查视频格式和输出空间。");
                        return true;
                    }finally{Stop(proc);proc.WaitForExit();}
                }
            }
        }
        internal static object Run(string[] paths,Request q,string root,int floor,CancellationToken token,Action<long> progress){
            FileTools.Validate(paths,q.sizes,q.times);
            if(paths.Length!=1||q.rate<48000||q.rate>20000000||q.edge<256||q.edge>2160||q.size<0)
                throw new IOException("视频设置无效。");
            string source=paths[0],bin=Bin();
            bool sample=q.op=="videoSample";
            using(var input=new FileStream(source,FileMode.Open,FileAccess.Read,FileShare.Read)){
                FileTools.Validate(paths,q.sizes,q.times);
                byte[] head=new byte[12];
                if(input.Read(head,0,head.Length)!=head.Length||System.Text.Encoding.ASCII.GetString(head,4,4)!="ftyp")
                    throw new IOException("只支持 MP4 视频。");
                var media=Probe(bin,source,token);
                int rate=q.rate;
                if(sample)return new{data=Sample(bin,EncodeArgs(source,rate,q.edge,media.audio,true),token)};
                string leaf=Output.Leaf(q.name);
                if(!leaf.EndsWith(".mp4",StringComparison.OrdinalIgnoreCase))throw new IOException("请另存为 MP4。");
                long limit=q.size==0?input.Length-1:Math.Min(input.Length-1,q.size);
                var drive=Storage.Check(root,limit,limit,floor);
                for(int pass=0;pass<3&&rate>=48000;pass++){
                    token.ThrowIfCancellationRequested();
                    string tmp=Path.Combine(root,".packlens-"+Guid.NewGuid().ToString("N")+".partial");
                    if(File.Exists(tmp)||Directory.Exists(tmp))throw new IOException("临时名称冲突，请重试。");
                    try{
                        bool complete=Encode(bin,EncodeArgs(source,rate,q.edge,media.audio,false),tmp,drive,floor,limit,media.seconds,token,progress);
                        long length=new FileInfo(tmp).Length;
                        if(complete&&length>0&&length<=limit){
                            var output=Probe(bin,tmp,token);
                            if(output.audio!=media.audio||Math.Abs(output.seconds-media.seconds)>Math.Max(.15,media.seconds*.001))
                                throw new IOException("视频时长或声音校验未通过，未保存。");
                            token.ThrowIfCancellationRequested();
                            Storage.Check(root,0,0,floor);
                            string saved=Output.PublishPrepared(root,leaf,tmp);
                            return new{name=saved,size=length};
                        }
                        rate=(int)(rate*Math.Min(.77,.88*limit/Math.Max(1,length)));
                    }finally{if(File.Exists(tmp))File.Delete(tmp);}
                }
                throw new IOException(q.size>0?"视频无法压到指定大小，请提高目标。":"视频没有变小，请试试极限压缩。");
            }
        }
    }
}
