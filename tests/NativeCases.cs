using System;
using System.IO;
using System.Linq;
using System.Diagnostics;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;

namespace PackLens {
    public class Fixture {
        public string name,format,expect,patch,password;
        public string[] files,volumes;
        public long size,start;
        public int reserve;
        public bool nested,cancel,verify,compare;
        public string hash;
    }
    internal static class NativeCases {
        static void Check(bool ok,string label){
            if(!ok)throw new IOException(label);
        }
        static int Main(string[] args){
            try{
                var root=Environment.CurrentDirectory;
                Seven.Load(root,File.ReadAllBytes(args[0]));
                var cases=new JavaScriptSerializer().Deserialize<Fixture[]>(File.ReadAllText(args[1]));
                foreach(var t in cases){
                    int before=Directory.GetDirectories(root).Length;
                    using(var input=new PackageSource{Format=t.format,Name=t.name,Start=t.start,Length=t.size,
                        Password=t.password,Volumes=t.volumes,Tail=t.patch==null?null:Convert.FromBase64String(t.patch)})
                    using(var token=new CancellationTokenSource())
                    using(var job=new Work(token.Token)){
                        var paths=t.files;
                        input.Open(paths,paths.Select(f=>new FileInfo(f).Length).ToArray(),
                            paths.Select(f=>new DateTimeOffset(File.GetLastWriteTimeUtc(f)).ToUnixTimeMilliseconds()).ToArray());
                        string failure=null;
                        try{
                            using(var pre=new Work(token.Token)){
                                var result=Extractor.Run(input,pre,null,0,false);
                                Check(result.count>0,"empty plan");
                            }
                            Check(before==Directory.GetDirectories(root).Length,"preflight wrote output");
                            if(t.cancel){
                                // Interrupt a staged member before the transaction is published.
                                job.Notify=info=>{if(job.Written>0 && job.Written<job.Total)token.Cancel();};
                                Thread.Sleep(140);
                            }
                            if(t.verify){
                                int files=Directory.GetFiles(root).Length;
                                var result=Extractor.Verify(input,job,t.compare);
                                Check(before==Directory.GetDirectories(root).Length && files==Directory.GetFiles(root).Length,
                                    "verification wrote output");
                                Check(result.bytes==job.Written && result.count>0 && result.sha256==t.hash,"verification mismatch");
                                if(t.compare)Check(result.hashes.Length==result.count && result.hashes.All(v=>v.Length==64),
                                    "missing member hash");
                            }else{
                                var outInfo=Extractor.Run(input,job,root,t.reserve,t.nested);
                                Check(Directory.Exists(Path.Combine(root,outInfo.output)),"missing output");
                                Check(outInfo.bytes==job.Written,"byte count mismatch");
                            }
                        }catch(OperationCanceledException){failure="cancelled";}
                        catch(IOException e){failure=e.Message;}
                        if(t.expect==null)Check(failure==null,t.name+" failed "+failure);
                        else{
                            Check(failure!=null && failure.Contains(t.expect),t.name+" expected "+t.expect+" actual "+failure);
                            Check(before==Directory.GetDirectories(root).Length,"failed job wrote output");
                        }
                        Check(Stage.Pending==0 && Directory.GetDirectories(root,"*.partial").Length==0,"rollback incomplete");
                        Console.WriteLine("PASS "+t.name);
                    }
                }
                using(var work=new Work(CancellationToken.None)){
                    work.Pause(true);var t=Task.Run(()=>work.Check());
                    Check(!t.Wait(80),"pause ignored");work.Pause(false);Check(t.Wait(2000),"resume failed");
                }
                using(var work=new Work(CancellationToken.None)){
                    // Simulate a competing writer without allocating disk space.
                    var disk=new DriveInfo(Path.GetPathRoot(root));
                    work.Drive=disk;work.Total=32;work.Reserve=disk.AvailableFreeSpace+Storage.GiB;
                    int warnings=0;
                    work.Notify=info=>{warnings++;work.Reserve=0;work.Pause(false);};
                    work.CheckSpace(32);
                    Check(warnings==1,"lost disk pause");
                }
                using(var token=new CancellationTokenSource())
                using(var work=new Work(token.Token)){
                    work.Pause(true);token.Cancel();
                    try{work.Check();throw new IOException("cancel at pause ignored");}
                    catch(OperationCanceledException){}
                }
                string obstacle;
                using(var stage=new Stage(root)){
                    using(var f=stage.NewFile("ours"))f.WriteByte(42);
                    obstacle=Path.Combine(stage.Root,"external");
                    File.WriteAllText(obstacle,"untouched");
                }
                Check(Stage.Pending==1 && File.ReadAllText(obstacle)=="untouched","unrelated data modified");
                Check(Stage.Clean()==1,"cleanup must not remove external files");
                var reused=Path.Combine(Path.GetDirectoryName(obstacle),"ours");
                File.WriteAllText(reused,"new owner");
                Check(Stage.Clean()==1 && File.ReadAllText(reused)=="new owner","reused name removed");
                File.Delete(reused);
                File.Delete(obstacle);
                Check(Stage.Clean()==0,"retry cleanup failed");
                Console.WriteLine("PASS pause, resume, simulated low space, cancellation and restricted cleanup");
                return 0;
            }catch(Exception e){Console.Error.WriteLine(e);return 1;}
        }
    }
}
