using System;
using System.IO;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;

namespace PackLens {
    // Run only in the fresh test directory assigned by scripts/windows.mjs.
    internal static class OutputTests {
        static void Check(bool ok, string message) {
            if(!ok) throw new Exception(message);
        }
        static void ExpectIO(Action run, string message) {
            try { run(); } catch(IOException e) {
                Check(e.Message.Contains(message), e.Message);
                return;
            }
            throw new Exception("Expected IOException: " + message);
        }
        static void Main() {
            string dir = Path.Combine(Environment.CurrentDirectory, "output-tests");
            Check(!Directory.Exists(dir), "Test folder exists");
            Directory.CreateDirectory(dir);
            foreach(var name in new[]{"..", @"..\escape.zip", "COM1.txt", "a.zip:extra", "x."})
                ExpectIO(()=>Output.Leaf(name), "文件名");
            var disk = new DriveInfo(Path.GetPathRoot(dir));
            if(disk.DriveType==DriveType.Fixed && disk.DriveFormat!="FAT32") {
                ExpectIO(()=>{using(new Output(dir,"huge.zip",long.MaxValue)){}}, "可用空间不足");
                Check(Directory.GetFiles(dir).Length==0, "Capacity check created a file");
                Console.WriteLine("PASS fixed-disk preflight without allocating data");
            }
            ExpectIO(()=>{using(var f=new Output(dir,"short",2)) f.Commit();}, "长度");
            ExpectIO(()=>{using(var f=new Output(dir,"long",1)) f.Write(new byte[2],2);}, "大小");
            const string leaf="素材 & 海风.zip";
            string original=Path.Combine(dir,leaf);
            File.WriteAllBytes(original,new byte[]{99});
            Parallel.For(0,8,i=>{
                using(var f=new Output(dir,leaf,1)){
                    f.Write(new[]{(byte)i},1);
                    f.Commit();
                }
            });
            var data=Directory.GetFiles(dir,"*.zip").Select(path=>File.ReadAllBytes(path).Single()).OrderBy(x=>x);
            Check(data.SequenceEqual(new byte[]{0,1,2,3,4,5,6,7,99}), "Lost concurrent output");
            Check(File.ReadAllBytes(original).Single()==99,"Existing file overwritten");
            Console.WriteLine("PASS eight simultaneous same-name commits with an existing output");
            var id=new DateTimeOffset(File.GetLastWriteTimeUtc(original)).ToUnixTimeMilliseconds();
            var dirs=new[]{original,original};
            var sizes=new long[]{1,1};
            var times=new[]{id,id};
            ExpectIO(()=>Output.Copy(dir,"changed",dirs,sizes,new[]{id-10000,id},0,1,
                CancellationToken.None,n=>{}),"源文件已改变");
            try {
                Output.Copy(dir,"cancelled",dirs,sizes,times,0,1,new CancellationToken(true),n=>{});
                throw new Exception("Cancellation ignored");
            }catch(OperationCanceledException){}
            var file=Output.Copy(dir,"two",dirs,sizes,times,0,2,CancellationToken.None,n=>{});
            Check(File.ReadAllBytes(Path.Combine(dir,file)).SequenceEqual(new byte[]{99,99}),"Two ranges");
            Check(Directory.GetFiles(dir).Length==10 && Directory.GetFiles(dir,"*.partial").Length==0,
                  "Unexpected files after cancellation or failure");
            Console.WriteLine("PASS paths, length limits, changed input, cancellation and multi-file copy");
        }
    }
}
