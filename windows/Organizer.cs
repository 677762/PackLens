using System;
using System.IO;
using System.Linq;
using System.Threading;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using Microsoft.Win32.SafeHandles;

namespace PackLens {
    // File identities and undo records are confined to the current window.
    internal sealed class Organizer {
        [StructLayout(LayoutKind.Sequential)]
        struct Info {
            public uint Attributes;
            public System.Runtime.InteropServices.ComTypes.FILETIME Creation,Access,Write;
            public uint Volume,HighSize,LowSize,Links,High,Low;
        }
        [DllImport("kernel32.dll",SetLastError=true)]
        static extern bool GetFileInformationByHandle(SafeFileHandle file,out Info info);
        static string Identity(FileStream stream){
            Info i;
            if(!GetFileInformationByHandle(stream.SafeFileHandle,out i)||(i.High==0&&i.Low==0))
                throw new IOException("无法确认文件身份，请选择本机磁盘上的普通文件。");
            return i.Volume.ToString("X8")+i.High.ToString("X8")+i.Low.ToString("X8")+
                i.Creation.dwHighDateTime.ToString("X8")+i.Creation.dwLowDateTime.ToString("X8");
        }
        static string Id(string path){
            using(var f=File.Open(path,FileMode.Open,FileAccess.Read,FileShare.ReadWrite|FileShare.Delete))return Identity(f);
        }
        static void Local(string path){
            if(Path.GetPathRoot(path).Length!=3||new DriveInfo(Path.GetPathRoot(path)).DriveType==DriveType.Network)
                throw new IOException("请选择本机磁盘上的文件。");
            Output.CheckDirectory(Path.GetDirectoryName(path));
            var flag=File.GetAttributes(path);
            if((flag&(FileAttributes.ReparsePoint|FileAttributes.System|FileAttributes.Directory|FileAttributes.Offline))!=0)
                throw new IOException("跳过系统文件、链接和未下载的云文件，请重新选择。");
        }
        static string[] Validate(string[] paths,Request q,CancellationToken token){
            FileTools.Validate(paths,q.sizes,q.times);
            string[] keys=new string[paths.Length];
            for(int i=0;i<paths.Length;i++){
                token.ThrowIfCancellationRequested();
                Local(paths[i]);keys[i]=Id(paths[i]);
            }
            if(q.op!="organizeInfo"&&(q.members==null||!keys.SequenceEqual(q.members)||keys.Distinct().Count()!=keys.Length))
                throw new IOException("文件已替换或重复添加，请清空后重新导入。");
            return keys;
        }
        sealed class Move {
            internal string From,To,Key,Temp;
            internal long Size,Time;
            internal Move Reverse(){return new Move{From=To,To=From,Key=Key,Size=Size,Time=Time};}
        }
        List<Move> undo;
        static void Check(string path,string key){
            Local(path);
            if(Id(path)!=key)throw new IOException("文件已被替换，已停止改名。");
        }
        static void Rename(List<Move> changes,CancellationToken token,Action<long> progress){
            if(changes.Count==0)throw new IOException("没有需要更改的名称。");
            var sources=new HashSet<string>(changes.Select(m=>m.From),StringComparer.OrdinalIgnoreCase);
            var dests=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            FileTools.Validate(changes.Select(m=>m.From).ToArray(),changes.Select(m=>m.Size).ToArray(),changes.Select(m=>m.Time).ToArray());
            foreach(var m in changes){
                Check(m.From,m.Key);
                if(!dests.Add(m.To)||Directory.Exists(m.To)||(!sources.Contains(m.To)&&File.Exists(m.To)))
                    throw new IOException("目标名称已被占用，未改名 · "+Path.GetFileName(m.To));
                m.Temp=Path.Combine(Path.GetDirectoryName(m.From),".pl-"+Guid.NewGuid().ToString("N")+".partial");
                if(m.Temp.Length>=260||m.To.Length>=260)throw new IOException("目录或文件名过长，请先缩短。");
            }
            // Two passes allow swaps and changes to capitalization. Never overwrite an existing entry.
            var back=new Stack<Action>();
            int step=0;
            try{
                foreach(var m in changes){
                    token.ThrowIfCancellationRequested();
                    Check(m.From,m.Key);
                    File.Move(m.From,m.Temp);
                    back.Push(()=>{Check(m.Temp,m.Key);File.Move(m.Temp,m.From);});
                    progress(++step*500/changes.Count);
                }
                foreach(var m in changes){
                    token.ThrowIfCancellationRequested();
                    Check(m.Temp,m.Key);
                    File.Move(m.Temp,m.To);
                    back.Push(()=>{Check(m.To,m.Key);File.Move(m.To,m.Temp);});
                    progress(++step*500/changes.Count);
                }
            }catch{
                bool failed=false;
                while(back.Count>0){
                    try{back.Pop()();}catch{failed=true;}
                }
                if(failed)throw new IOException("部分改名无法回退，请检查原目录中的文件及 .pl- 开头的临时文件。");
                throw;
            }
        }
        static void Compare(FileStream original,FileStream copy,string hash,CancellationToken token){
            byte[] a=new byte[262144],b=new byte[a.Length];
            if(original.Length!=copy.Length)throw new IOException("文件长度已改变，请重新扫描。");
            using(var sha=SHA256.Create()){
                int n;
                while((n=original.Read(a,0,a.Length))>0){
                    token.ThrowIfCancellationRequested();
                    if(copy.Read(b,0,n)!=n)throw new IOException("读取不完整，请重新扫描。");
                    for(int j=0;j<n;j++)if(a[j]!=b[j])throw new IOException("文件内容不同，已停止清理。");
                    sha.TransformBlock(a,0,n,null,0);
                }
                sha.TransformFinalBlock(a,0,0);
                if(BitConverter.ToString(sha.Hash).Replace("-","").ToLowerInvariant()!=hash)
                    throw new IOException("文件内容已改变，请重新扫描。");
            }
        }
        static object Cleanup(string[] paths,Request q,CancellationToken token,Action<long> progress){
            if(q.links==null||q.links.Length!=paths.Length||q.names==null||q.names.Length!=paths.Length)
                throw new IOException("缺少保留文件。");
            var targets=Enumerable.Range(0,paths.Length).Where(i=>q.links[i]>=0).ToArray();
            if(targets.Length==0)throw new IOException("请勾选要移入回收站的副本。");
            foreach(int i in targets){
                int k=q.links[i];
                if(k>=paths.Length||q.links[k]!=-1||q.names[i]!=q.names[k]||q.sizes[i]!=q.sizes[k])
                    throw new IOException("每组至少保留一个相同的文件。");
                if(new DriveInfo(Path.GetPathRoot(paths[i])).DriveType!=DriveType.Fixed)
                    throw new IOException("只支持将本机固定磁盘上的副本移入回收站。");
            }
            var done=new List<int>();
            string problem=null;
            foreach(int i in targets){
                try{
                    token.ThrowIfCancellationRequested();
                    int k=q.links[i];
                    Local(paths[k]);Local(paths[i]);
                    using(var keep=File.Open(paths[k],FileMode.Open,FileAccess.Read,FileShare.Read))
                    using(var copy=File.Open(paths[i],FileMode.Open,FileAccess.Read,FileShare.Read|FileShare.Delete)){
                        if(Identity(keep)!=q.members[k]||Identity(copy)!=q.members[i])throw new IOException("文件已变化，请重新扫描。");
                        Compare(keep,copy,q.names[i],token);
                        token.ThrowIfCancellationRequested();
                        Recycle.Send(paths[i],()=>Check(paths[i],q.members[i]));
                    }
                    done.Add(i);progress(1000*done.Count/targets.Length);
                }catch(OperationCanceledException){problem="已停止清理。";break;}
                catch(Exception ex){problem=ex.Message;break;}
            }
            return new{done,problem};
        }
        internal object Run(string[] paths,Request q,CancellationToken token,Action<long> progress){
            if(q.op=="undoBatch"){
                if(undo==null)throw new IOException("没有可撤销的改名。");
                Rename(undo,token,progress);
                int n=undo.Count;undo=null;
                return new{count=n};
            }
            var keys=Validate(paths,q,token);
            if(q.op=="organizeInfo")return new{paths,keys};
            if(q.op=="recycleCopies")return Cleanup(paths,q,token,progress);
            if(q.op!="batchNames"||q.names==null||q.names.Length!=paths.Length)throw new IOException("改名清单不完整。");
            var changes=new List<Move>();
            for(int i=0;i<paths.Length;i++){
                string next=Output.Leaf(q.names[i]);
                if(next!=q.names[i])throw new IOException("名称需要规范化，请重新预览。");
                if(next==Path.GetFileName(paths[i]))continue;
                changes.Add(new Move{From=paths[i],To=Path.Combine(Path.GetDirectoryName(paths[i]),next),
                    Size=q.sizes[i],Time=q.times[i],Key=keys[i]});
            }
            Rename(changes,token,progress);
            undo=changes.Select(m=>m.Reverse()).ToList();
            return new{count=changes.Count};
        }
    }
}
