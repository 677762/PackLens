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
        static void Main(string[] args){
            string dir=Path.Combine(Environment.CurrentDirectory,"file-tools-test-"+Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(dir);
            var cover=File.ReadAllBytes(args[0]);
            var original=new byte[3*1024*1024+100];
            new Random(52).NextBytes(original);
            var paths=new[]{"点.01.dat","empty","text.txt"}.Select(p=>Path.Combine(dir,p)).ToArray();
            File.WriteAllBytes(paths[0],original);
            File.WriteAllBytes(paths[1],new byte[0]);
            File.WriteAllText(paths[2],new string('文',15000));
            var sizes=paths.Select(p=>new FileInfo(p).Length).ToArray();
            var times=paths.Select(p=>new DateTimeOffset(File.GetLastWriteTimeUtc(p)).ToUnixTimeMilliseconds()).ToArray();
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
