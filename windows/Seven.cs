// Interface IDs and method order from 7-Zip's IArchive.h / IStream.h.
// Only the four input handlers below are ever opened. No shell or command line.
using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Collections.Generic;
using System.Security.Cryptography;
using System.Threading;

namespace PackLens {
    [StructLayout(LayoutKind.Explicit,Size=24)]
    public struct Property {
        [FieldOffset(0)] public ushort type;
        [FieldOffset(8)] public ulong number;
        [FieldOffset(8)] public IntPtr ptr;
        [DllImport("ole32.dll")] static extern int PropVariantClear(ref Property p);
        public object Take(){
            try {
                switch(type){
                    case 0: return null;
                    case 8: return Marshal.PtrToStringBSTR(ptr);
                    case 11: return (short)number!=0;
                    case 17: return (long)(byte)number;
                    case 18: return (long)(ushort)number;
                    case 19: return (long)(uint)number;
                    case 21: return checked((long)number);
                    default: throw new IOException("无法验证容器属性。");
                }
            }finally{PropVariantClear(ref this);}
        }
    }
    [ComVisible(true),Guid("23170F69-40C1-278A-0000-000300030000"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface IInput {
        [PreserveSig] int Read(IntPtr data,uint size,IntPtr done);
        [PreserveSig] int Seek(long distance,uint origin,IntPtr pos);
    }
    [ComVisible(true),Guid("23170F69-40C1-278A-0000-000300020000"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface ISink {
        [PreserveSig] int Write(IntPtr data,uint size,IntPtr done);
    }
    [ComVisible(true),Guid("23170F69-40C1-278A-0000-000600100000"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface IOpening {
        [PreserveSig] int SetTotal(IntPtr files,IntPtr bytes);
        [PreserveSig] int SetCompleted(IntPtr files,IntPtr bytes);
    }
    [ComVisible(true),Guid("23170F69-40C1-278A-0000-000600300000"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface IVolumes {
        [PreserveSig] int GetProperty(uint prop,out Property value);
        [PreserveSig] int GetStream([MarshalAs(UnmanagedType.LPWStr)]string name,[MarshalAs(UnmanagedType.Interface)]out IInput stream);
    }
    [ComVisible(true),Guid("23170F69-40C1-278A-0000-000500100000"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface IPassword {
        [PreserveSig] int CryptoGetTextPassword([MarshalAs(UnmanagedType.BStr)]out string password);
    }
    [ComVisible(true),Guid("23170F69-40C1-278A-0000-000600200000"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface IExtraction {
        [PreserveSig] int SetTotal(ulong total);
        [PreserveSig] int SetCompleted(IntPtr complete);
        [PreserveSig] int GetStream(uint index,[MarshalAs(UnmanagedType.Interface)]out ISink output,int mode);
        [PreserveSig] int PrepareOperation(int mode);
        [PreserveSig] int SetOperationResult(int result);
    }
    [ComImport,Guid("23170F69-40C1-278A-0000-000600600000"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface IArchiveReader {
        [PreserveSig] int Open(IInput input,ref ulong scan,IOpening callback);
        [PreserveSig] int Close();
        [PreserveSig] int GetNumberOfItems(out uint count);
        [PreserveSig] int GetProperty(uint index,uint key,out Property value);
        [PreserveSig] int Extract(IntPtr indices,uint count,int test,IExtraction callback);
        [PreserveSig] int GetArchiveProperty(uint key,out Property value);
    }
    internal static class Seven {
        const string Digest="500DB9EB17F3C21B729BA41DD02ECFE1823DA05028C7E4BA129084CC74CC364E";
        [DllImport("kernel32",CharSet=CharSet.Unicode,SetLastError=true)]
        static extern IntPtr LoadLibraryEx(string path,IntPtr file,uint flags);
        [DllImport("kernel32",CharSet=CharSet.Ansi,ExactSpelling=true)]
        static extern IntPtr GetProcAddress(IntPtr module,string name);
        [UnmanagedFunctionPointer(CallingConvention.StdCall)]
        delegate int Factory(ref Guid cls,ref Guid id,[MarshalAs(UnmanagedType.Interface)]out IArchiveReader instance);
        static Factory create;
        internal static void Load(string home,byte[] dll){
            lock(typeof(Seven)){
                if(create!=null)return;
                string dir=Path.Combine(home,"7zip-26.06-x64");
                Directory.CreateDirectory(dir); Output.CheckDirectory(dir);
                var path=Path.Combine(dir,"7z.dll");
                if(!File.Exists(path)){
                    using(var f=new FileStream(path,FileMode.CreateNew,FileAccess.Write,FileShare.None))f.Write(dll,0,dll.Length);
                }
                if((File.GetAttributes(path)&FileAttributes.ReparsePoint)!=0)throw new IOException("引擎不能是链接。");
                using(var file=new FileStream(path,FileMode.Open,FileAccess.Read,FileShare.Read))
                using(var hash=SHA256.Create()){
                    if(BitConverter.ToString(hash.ComputeHash(file)).Replace("-","")!=Digest)
                        throw new IOException("7-Zip 引擎校验失败。");
                    var module=LoadLibraryEx(path,IntPtr.Zero,0x800);
                    var method=module==IntPtr.Zero?IntPtr.Zero:GetProcAddress(module,"CreateObject");
                    if(method==IntPtr.Zero)throw new IOException("无法加载 x64 解压引擎。");
                    create=(Factory)Marshal.GetDelegateForFunctionPointer(method,typeof(Factory));
                }
            }
        }
        internal static IArchiveReader Reader(string format){
            string type;
            switch(format){
                case "ZIP":case "ZIP64":type="01";break;
                case "7z":type="07";break;
                case "RAR 4":type="03";break;
                case "RAR 5":type="CC";break;
                default:throw new IOException("此格式不支持直接解包。");
            }
            var cls=new Guid("23170F69-40C1-278A-1000-000110"+type+"0000");
            var iid=typeof(IArchiveReader).GUID;
            IArchiveReader result;
            if(create(ref cls,ref iid,out result)!=0 || result==null)throw new IOException("无法创建格式处理器。");
            return result;
        }
    }

    // A bounded seekable view over validated input files, with an optional repaired directory.
    internal sealed class PackageSource : IDisposable {
        internal string Format,Name,Password;
        internal long Start,Length;
        internal byte[] Tail;
        internal readonly List<FileStream> Files=new List<FileStream>();
        internal readonly List<long> Ends=new List<long>();
        internal string[] Volumes;
        internal long Physical;
        internal void Open(string[] paths,long[] sizes,long[] times){
            if(paths==null || (paths.Length==0 && (Tail==null || Start!=0 || Length!=0)) || paths.Length>1000 || paths.Length!=sizes.Length || paths.Length!=times.Length)
                throw new IOException("分卷数量错误。");
            foreach(string path in paths){
                int i=Files.Count;
                Output.CheckDirectory(Path.GetDirectoryName(path));
                var attr=File.GetAttributes(path);
                if((attr&(FileAttributes.Directory|FileAttributes.ReparsePoint))!=0)throw new IOException("输入不是常规文件。");
                var f=new FileStream(path,FileMode.Open,FileAccess.Read,FileShare.Read,65536,FileOptions.RandomAccess);
                Files.Add(f);
                if(f.Length!=sizes[i] || Math.Abs(new DateTimeOffset(File.GetLastWriteTimeUtc(path)).ToUnixTimeMilliseconds()-times[i])>1)
                    throw new IOException("输入文件已改变，请重新导入。");
                Ends.Add(Physical=checked(Physical+f.Length));
            }
            if(Volumes!=null && (Volumes.Length!=Files.Count || !Format.StartsWith("RAR") || Start!=0 || Length!=Physical || Tail!=null))
                throw new IOException("RAR 卷组无效。");
            if(Start<0 || Length<0 || Start>Physical-Length || Length+(Tail==null?0:Tail.Length)<=0)
                throw new IOException("压缩包范围越界。");
        }
        public void Dispose(){foreach(var f in Files)f.Dispose();Files.Clear();Password=null;}
    }
    [ComVisible(true),ClassInterface(ClassInterfaceType.None)]
    public sealed class RangeReader : IInput {
        readonly PackageSource src;
        readonly long start,length,limit;
        readonly byte[] buffer;
        readonly Work work;
        long cursor;
        internal RangeReader(PackageSource s,int part,Work job){
            work=job;src=s;
            start=s.Volumes==null?s.Start:part==0?0:s.Ends[part-1];
            length=s.Volumes==null?s.Length:s.Files[part].Length;
            limit=length+(s.Tail==null?0:s.Tail.Length);
            buffer=new byte[s.Volumes==null?524288:65536];
        }
        public int Seek(long distance,uint origin,IntPtr pos){
            try{
                long next=checked((origin==0?0:origin==1?cursor:origin==2?limit:throwOrigin())+distance);
                if(next<0)return 1;
                cursor=next;if(pos!=IntPtr.Zero)Marshal.WriteInt64(pos,cursor);
                return 0;
            }catch(Exception e){return work.Fail(e);}
        }
        static long throwOrigin(){throw new IOException("输入定位错误。");}
        public int Read(IntPtr destination,uint requested,IntPtr done){
            if(done!=IntPtr.Zero)Marshal.WriteInt32(done,0);
            try{
                work.Check();
                if(cursor>=limit || requested==0)return 0;
                int count=(int)Math.Min((long)requested,Math.Min(limit-cursor,buffer.Length));
                if(cursor>=length){
                    Marshal.Copy(src.Tail,(int)(cursor-length),destination,count);
                }else{
                    long absolute=start+cursor;
                    int i=src.Ends.BinarySearch(absolute+1);if(i<0)i=~i;
                    var file=src.Files[i];
                    count=(int)Math.Min(count,Math.Min(length-cursor,src.Ends[i]-absolute));
                    long off=absolute-(i==0?0:src.Ends[i-1]);
                    lock(file){
                        if(file.Position!=off)file.Position=off;
                        count=file.Read(buffer,0,count);
                    }
                    if(count<=0)throw new EndOfStreamException("输入意外中断。");
                    Marshal.Copy(buffer,0,destination,count);
                }
                cursor+=count;if(done!=IntPtr.Zero)Marshal.WriteInt32(done,count);
                return 0;
            }catch(Exception e){return work.Fail(e);}
        }
    }
}
