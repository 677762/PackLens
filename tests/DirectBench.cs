using System;
using System.Diagnostics;
using System.IO;
using System.Threading;
using System.Web.Script.Serialization;

namespace PackLens {
    internal static class DirectBench {
        static int Main(string[] args){
            try{
                var cwd=Environment.CurrentDirectory;
                Seven.Load(cwd,File.ReadAllBytes(args[0]));
                string path=Path.Combine(cwd,"input.mp4");
                long size=new FileInfo(path).Length, offset=Int64.Parse(args[1]);
                using(var input=new PackageSource{Format="ZIP64",Name="game.zip",Start=offset,Length=size-offset})
                using(var work=new Work(CancellationToken.None)){
                    input.Open(new[]{path},new[]{size},new[]{new DateTimeOffset(File.GetLastWriteTimeUtc(path)).ToUnixTimeMilliseconds()});
                    var sw=Stopwatch.StartNew();
                    var result=Extractor.Run(input,work,cwd,20,false);
                    sw.Stop();
                    if(result.count!=1 || result.output!="game" || result.bytes!=Int64.Parse(args[2]))throw new IOException("Unexpected output");
                    Console.WriteLine(new JavaScriptSerializer().Serialize(new{bytes=result.bytes,elapsedMs=sw.ElapsedMilliseconds,
                        peakWorkingSet=Process.GetCurrentProcess().PeakWorkingSet64}));
                }
                return 0;
            }catch(Exception e){Console.Error.WriteLine(e);return 1;}
        }
    }
}
