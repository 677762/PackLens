using System;
using System.IO;
using System.Linq;
using System.Threading;
using System.Collections.Generic;
using System.Diagnostics;

namespace PackLens {
    internal static class Storage {
        internal const long GiB=1073741824L;
        internal static bool SystemDisk(DriveInfo d){
            return d.Name.Equals(Path.GetPathRoot(Environment.SystemDirectory),StringComparison.OrdinalIgnoreCase);
        }
        internal static object Inventory(){
            var drives=new List<object>();
            foreach(var drive in DriveInfo.GetDrives()){
                try{
                    if((drive.DriveType==DriveType.Fixed || drive.DriveType==DriveType.Removable) && drive.IsReady)
                        drives.Add(new{root=drive.Name,free=drive.AvailableFreeSpace,total=drive.TotalSize,
                            format=drive.DriveFormat,system=SystemDisk(drive),removable=drive.DriveType==DriveType.Removable});
                }catch(IOException){}catch(UnauthorizedAccessException){}
            }
            return new{drives,pending=Stage.Pending};
        }
        internal static string DefaultFolder(string root,bool images=false,bool compressed=false){
            var disk=DriveInfo.GetDrives().FirstOrDefault(d=>d.Name==root && d.IsReady &&
                (d.DriveType==DriveType.Fixed || d.DriveType==DriveType.Removable));
            if(disk==null)throw new IOException("所选磁盘不可用。");
            var path=disk.Name;
            foreach(var leaf in new[]{"PackLens",compressed?"Compressed":images?"Pictures":"Extracted"}){
                Output.CheckDirectory(path);
                path=Path.Combine(path,leaf);
                Directory.CreateDirectory(path);Output.CheckDirectory(path);
            }
            return path;
        }
        internal static DriveInfo Check(string path,long need,long largest,int reserve){
            Output.CheckDirectory(path);
            string root=Path.GetPathRoot(path);
            if(root.Length!=3 || reserve<0 || reserve>100000)throw new IOException("请选择本机盘符，并检查保留空间。");
            var drive=new DriveInfo(root);
            if(!drive.IsReady || (drive.DriveType!=DriveType.Fixed && drive.DriveType!=DriveType.Removable))
                throw new IOException("输出盘不可用。");
            if(drive.DriveFormat=="FAT32" && largest>=4*GiB)
                throw new IOException("FAT32 无法保存 4 GiB 及以上文件，请更换输出盘。");
            if(need>drive.AvailableFreeSpace-reserve*GiB)
                throw new IOException("可用空间不足或将低于保护线，请更换磁盘。");
            return drive;
        }
    }

    // Private, sibling staging directory. Only names created by this transaction
    // may be removed on rollback. Never recurse through user files or reparse points.
    internal sealed class Stage : IDisposable {
        static readonly List<Stage> pending=new List<Stage>();
        internal static int Pending {get{return pending.Count;}}
        internal static int Clean(){
            foreach(var stage in pending.ToArray())if(stage.Rollback())pending.Remove(stage);
            return Pending;
        }
        readonly List<string> created=new List<string>();
        readonly Dictionary<string,string> dirs=new Dictionary<string,string>(StringComparer.OrdinalIgnoreCase);
        internal readonly string Root,Parent;
        bool committed;
        public Stage(string parent){
            Parent=parent;Output.CheckDirectory(parent);
            Root=Path.Combine(parent,".pl-"+Guid.NewGuid().ToString("N")+".partial");
            if(Directory.Exists(Root))throw new IOException("临时目录冲突。");
            Directory.CreateDirectory(Root);Output.CheckDirectory(Root);
            dirs.Add("",Root);
        }
        internal string DirectoryFor(string relative){
            string path;
            if(dirs.TryGetValue(relative,out path)){Output.CheckDirectory(path);return path;}
            string p=DirectoryFor(Path.GetDirectoryName(relative)??"");
            path=Path.Combine(p,Output.Leaf(Path.GetFileName(relative)));
            if(Directory.Exists(path))throw new IOException("子目录发生外部变化。");
            Directory.CreateDirectory(path);Output.CheckDirectory(path);dirs.Add(relative,path);
            return path;
        }
        internal FileStream NewFile(string relative){
            var path=Path.Combine(DirectoryFor(Path.GetDirectoryName(relative)??""),Output.Leaf(Path.GetFileName(relative)));
            var f=new FileStream(path,FileMode.CreateNew,FileAccess.Write,FileShare.None,131072,FileOptions.SequentialScan);
            created.Add(path);return f;
        }
        internal string Finish(string name){
            Output.CheckDirectory(Root);
            name=Output.Leaf(name);
            for(int i=1;i<=10000;i++){
                string leaf=i==1?name:name+" ("+i+")",dest=Path.Combine(Parent,leaf);
                if(Directory.Exists(dest)||File.Exists(dest))continue;
                try{Directory.Move(Root,dest);committed=true;return leaf;}
                catch(IOException){if(!Directory.Exists(dest)&&!File.Exists(dest))throw;}
            }
            throw new IOException("同名目录过多。");
        }
        bool Rollback(){
            try{
                if(!Directory.Exists(Root))return true;
                Output.CheckDirectory(Root);
                // Forget released names immediately, even when a later item is
                // still locked. A subsequent cleanup must not reclaim a reused name.
                while(created.Count>0){
                    int last=created.Count-1;
                    string file=created[last];
                    if(File.Exists(file)){
                        Output.CheckDirectory(Path.GetDirectoryName(file));
                        if((File.GetAttributes(file)&FileAttributes.ReparsePoint)!=0)return false;
                        File.Delete(file);
                    }
                    created.RemoveAt(last);
                }
                foreach(var pair in dirs.OrderByDescending(p=>p.Value.Length).ToArray()){
                    if(Directory.Exists(pair.Value)){
                        Output.CheckDirectory(pair.Value);Directory.Delete(pair.Value,false);
                    }
                    dirs.Remove(pair.Key);
                }
                return true;
            }catch(IOException){return false;}catch(UnauthorizedAccessException){return false;}
        }
        public void Dispose(){if(!committed && !Rollback())pending.Add(this);}
    }
    internal sealed class Work : IDisposable {
        internal readonly CancellationToken Token;
        readonly ManualResetEventSlim gate=new ManualResetEventSlim(true);
        internal Exception Error;
        internal Action<object> Notify;
        internal long Written,Total,LastSpace,Reserve;
        internal int Count,Completed,Archives;
        internal DriveInfo Drive;
        internal string Current="";
        readonly Stopwatch clock=Stopwatch.StartNew();
        long last;
        internal Work(CancellationToken token){Token=token;}
        internal void Pause(bool paused){if(paused)gate.Reset();else gate.Set();}
        internal int Fail(Exception e){Interlocked.CompareExchange(ref Error,e,null);return unchecked((int)0x80004004);}
        internal void Check(){
            if(Error!=null)throw Error;
            Token.ThrowIfCancellationRequested();gate.Wait(Token);
        }
        internal void Tick(bool final){
            if(Notify==null || (!final && clock.ElapsedMilliseconds-last<120))return;
            last=clock.ElapsedMilliseconds;
            Notify(new{bytes=Written,total=Total,files=Completed,count=Count,path=Current,ms=last});
        }
        internal void CheckSpace(int size){
            Check();
            if(Drive==null || Written<LastSpace)return;
            while(Drive.AvailableFreeSpace<Reserve+Math.Min(Total-Written,16*1024*1024L)+size){
                if(Notify==null)throw new IOException("磁盘空间低于保护线。");
                gate.Reset();
                Notify(new{space=true,bytes=Written,total=Total,files=Completed,count=Count,path=Current});
                Check();
            }
            LastSpace=Written+8*1024*1024L;
        }
        public void Dispose(){gate.Dispose();}
    }
}
