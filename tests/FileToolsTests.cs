using System;
using System.IO;
using System.Linq;
using System.Threading;
using System.Text;
using System.IO.Compression;

namespace PackLens {
    internal static class FileToolsTests {
        static void Require(bool check,string message){
            if(!check)throw new Exception(message);
        }
        static void ExpectFailure(Action action,string hint){
            try{action();}
            catch(IOException ex){Require(ex.Message.Contains(hint),ex.Message);return;}
            throw new Exception("expected failure "+hint);
        }
        static void TestOrganizer(string dir){
            var org=new Organizer();
            var token=CancellationToken.None;
            Action<long> idle=n=>{};
            var paths=new[]{"A.dat","B.dat"}.Select(n=>Path.Combine(dir,n)).ToArray();
            File.WriteAllText(paths[0],"01");File.WriteAllText(paths[1],"02");
            var scan=new Request{op="organizeInfo",sizes=paths.Select(p=>new FileInfo(p).Length).ToArray(),
                times=paths.Select(p=>new DateTimeOffset(File.GetLastWriteTimeUtc(p)).ToUnixTimeMilliseconds()).ToArray()};
            var info=org.Run(paths,scan,token,idle);
            scan.members=(string[])info.GetType().GetProperty("keys").GetValue(info);
            scan.op="batchNames";scan.names=new[]{"B.dat","A.dat"};
            foreach(int step in new[]{250,750}){
                using(var cancel=new CancellationTokenSource()){
                    try{
                        org.Run(paths,scan,cancel.Token,n=>{if(n>=step)cancel.Cancel();});
                        throw new Exception("rename ignored cancellation");
                    }catch(OperationCanceledException){}
                }
                Require(File.ReadAllText(paths[0])=="01"&&File.ReadAllText(paths[1])=="02","partial rename");
                Require(!Directory.GetFiles(dir,"*.partial").Any(),"rename staging leak");
            }
            org.Run(paths,scan,token,idle);
            Require(File.ReadAllText(paths[0])=="02"&&File.ReadAllText(paths[1])=="01","swap failed");
            var undo=new Request{op="undoBatch"};
            org.Run(new string[0],undo,token,idle);
            Require(File.ReadAllText(paths[0])=="01"&&File.ReadAllText(paths[1])=="02","swap undo failed");
            scan.names=new[]{"a.dat","B.dat"};
            org.Run(paths,scan,token,idle);
            Require(Directory.GetFiles(dir).Select(p=>Path.GetFileName(p)).Contains("a.dat"),"case only");
            org.Run(new string[0],undo,token,idle);
            var stamp=File.GetLastWriteTimeUtc(paths[1]);
            File.Move(paths[1],Path.Combine(dir,"backup.dat"));
            File.WriteAllText(paths[1],"02");File.SetLastWriteTimeUtc(paths[1],stamp);
            ExpectFailure(()=>org.Run(paths,scan,token,idle),"替换");
            var guard=new Recycle.Guard{Validate=()=>{throw new IOException();}};
            Require(guard.PreDeleteItem(0,IntPtr.Zero)<0&&guard.PreDeleteItem(128,IntPtr.Zero)<0,"missing recycle guard");
            Console.WriteLine("PASS two-phase rollback, swap, case-only rename, undo, replaced file and recycle guard");
        }
        static void Main(string[] args){
            string dir=Path.Combine(Environment.CurrentDirectory,"file-tools-test-"+Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(dir);
            TestOrganizer(dir);
            var cover=File.ReadAllBytes(args[0]);
            var original=new byte[3*1024*1024+100];
            new Random(52).NextBytes(original);
            var paths=new[]{"点.01.dat","empty","text.txt"}.Select(p=>Path.Combine(dir,p)).ToArray();
            File.WriteAllBytes(paths[0],original);
            File.WriteAllBytes(paths[1],new byte[0]);
            File.WriteAllText(paths[2],new string('文',15000));
            var sizes=paths.Select(p=>new FileInfo(p).Length).ToArray();
            var times=paths.Select(p=>new DateTimeOffset(File.GetLastWriteTimeUtc(p)).ToUnixTimeMilliseconds()).ToArray();
            var split=new Request{op="splitFile",name=Path.GetFileName(paths[0]),size=1100000,sizes=new[]{sizes[0]},times=new[]{times[0]}};
            using(var cancel=new CancellationTokenSource()){
                var before=Directory.GetFileSystemEntries(dir).OrderBy(p=>p).ToArray();
                ExpectFailure(()=>FileParts.Run(new[]{paths[0]},split,dir,100000,cancel.Token,n=>{}),"保护线");
                try{
                    FileParts.Run(new[]{paths[0]},split,dir,0,cancel.Token,n=>{if(n>350)cancel.Cancel();});
                    throw new Exception("split ignored cancellation");
                }catch(OperationCanceledException){}
                Require(before.SequenceEqual(Directory.GetFileSystemEntries(dir).OrderBy(p=>p)),"split staging leak");
                Console.WriteLine("PASS split low space and cancellation after first part");
            }
            var members=new[]{"数据/点.01.dat","数据/empty","alpha/text.txt"};
            Action<long> noProgress=n=>{};
            var token=CancellationToken.None;
            foreach(string source in args.Skip(1)){
                var info=new FileInfo(source);
                string ext=info.Extension.Substring(1);
                var wrapped=FileTools.CreateMany(dir,new[]{ext+".png",ext+"."+ext},new[]{source},new[]{info.Length},
                    new[]{new DateTimeOffset(info.LastWriteTimeUtc).ToUnixTimeMilliseconds()},new[]{info.Name},
                    new byte[][]{cover,null},ext,0,token,noProgress);
                var expected=File.ReadAllBytes(source);
                Require(File.ReadAllBytes(Path.Combine(dir,wrapped[0])).SequenceEqual(cover.Concat(expected)),"cover "+ext);
                Require(File.ReadAllBytes(Path.Combine(dir,wrapped[1])).SequenceEqual(expected),"original "+ext);
            }
            File.WriteAllText(Path.Combine(dir,"test.png"),"keep");
            using(var c=new CancellationTokenSource()){
                try{
                    FileTools.Create(dir,"test.png",paths,sizes,times,members,cover,false,0,c.Token,n=>{if(n>0&&n<sizes.Sum())c.Cancel();});
                    throw new Exception("expected cancellation");
                }catch(OperationCanceledException){}
            }
            Require(Directory.GetFiles(dir,"*.partial").Length==0&&Directory.GetFiles(dir,"test*.png").Length==1,"cancellation leak");
            var choices=new[]{"trial.png","trial.zip"};
            var covers=new byte[][]{cover,null};
            using(var c=new CancellationTokenSource()){
                try{
                    FileTools.CreateMany(dir,choices,paths,sizes,times,members,covers,null,0,c.Token,n=>c.Cancel());
                    throw new Exception("expected cancellation");
                }catch(OperationCanceledException){}
            }
            ExpectFailure(()=>FileTools.CreateMany(dir,new[]{"trial.jpg","trial.zip"},paths,sizes,times,members,covers,null,0,token,noProgress),"封面");
            ExpectFailure(()=>FileTools.CreateMany(dir,choices,paths,sizes,times,members,covers,null,100000,token,noProgress),"保护线");
            Require(Directory.GetFiles(dir,"*.partial").Length==0&&Directory.GetFiles(dir,"trial.*").Length==0,"multi-output rollback");
            ExpectFailure(()=>FileTools.Create(dir,"test.png",paths,sizes,times,new[]{"A","a/child","z"},cover,false,0,token,noProgress),"重名");
            ExpectFailure(()=>FileTools.Create(dir,"test.png",paths,sizes,times,new[]{"../bad","b","c"},cover,false,0,token,noProgress),"文件名");
            ExpectFailure(()=>FileTools.Create(dir,"test.png",paths,sizes,times,members,cover,false,100000,token,noProgress),"保护线");
            string name=FileTools.Create(dir,"test.png",paths,sizes,times,members,cover,false,0,token,noProgress);
            Require(name=="test (2).png"&&File.ReadAllText(Path.Combine(dir,"test.png"))=="keep","overwrote existing name");
            byte[] result=File.ReadAllBytes(Path.Combine(dir,name));
            Require(result.Take(cover.Length).SequenceEqual(cover),"wrong cover");
            using(var zip=new ZipArchive(new MemoryStream(result.Skip(cover.Length).ToArray()),ZipArchiveMode.Read)){
                Require(zip.Entries.Count==3,"count");
                for(int i=0;i<3;i++){
                    using(var stream=zip.GetEntry(members[i]).Open())
                    using(var bytes=new MemoryStream()){
                        stream.CopyTo(bytes);
                        Require(bytes.ToArray().SequenceEqual(File.ReadAllBytes(paths[i])),"content "+members[i]);
                    }
                }
            }
            Require(original.SequenceEqual(File.ReadAllBytes(paths[0])),"changed original");
            string[] single={paths[1]};long[] zero={0},stamp={times[1]};
            string copy=FileTools.Rename(single,zero,stamp,"empty.txt",dir,0,token,noProgress);
            Require(copy=="empty.txt"&&new FileInfo(Path.Combine(dir,copy)).Length==0&&File.Exists(paths[1]),"empty copy");
            ExpectFailure(()=>FileTools.Rename(single,zero,stamp,"changed.zip",null,0,token,noProgress),"后缀");
            ExpectFailure(()=>FileTools.Rename(single,zero,stamp,"empty.txt",null,0,token,noProgress),"同名");
            File.AppendAllText(paths[1],"edited");
            ExpectFailure(()=>FileTools.Rename(single,zero,stamp,"empty.zip",null,0,token,noProgress),"改变");
            ExpectFailure(()=>FileTools.Create(dir,"edited.zip",paths,sizes,times,members,null,false,0,token,noProgress),"改变");
            Require(!File.Exists(Path.Combine(dir,"edited.zip"))&&File.ReadAllText(paths[1])=="edited","wrote after source change");
            Console.WriteLine("PASS nested names, content, empty copy, no clobber, low space, changed inputs, cancellation with rollback");
        }
    }
}
