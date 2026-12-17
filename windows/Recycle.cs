using System;
using System.IO;
using System.Threading;
using System.Runtime.InteropServices;

namespace PackLens {
    // Windows Shell only. No fallback to permanent deletion.
    public static class Recycle {
        [ComImport,Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        interface IShellItem {}
        [DllImport("shell32.dll", CharSet=CharSet.Unicode, ExactSpelling=true, PreserveSig=false)]
        static extern void SHCreateItemFromParsingName(string path,IntPtr bind,ref Guid iid,out IShellItem result);

        [ComImport,Guid("947AAB5F-0A5C-4C13-B4D6-4BF7836FC9F8"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        interface Operation {
            void Advise(IntPtr a,out uint cookie); void Unadvise(uint cookie);
            void SetOperationFlags(uint flags);
            void SetProgressMessage(IntPtr a); void SetProgressDialog(IntPtr a); void SetProperties(IntPtr a);
            void SetOwnerWindow(IntPtr a); void ApplyPropertiesToItem(IntPtr a); void ApplyPropertiesToItems(IntPtr a);
            void RenameItem(IntPtr a,IntPtr b,IntPtr c); void RenameItems(IntPtr a,IntPtr b);
            void MoveItem(IntPtr a,IntPtr b,IntPtr c,IntPtr d); void MoveItems(IntPtr a,IntPtr b);
            void CopyItem(IntPtr a,IntPtr b,IntPtr c,IntPtr d); void CopyItems(IntPtr a,IntPtr b);
            void DeleteItem(IShellItem item,ISink sink);
            void DeleteItems(IntPtr a); void NewItem(IntPtr a,uint b,IntPtr c,IntPtr d,IntPtr e);
            void PerformOperations();
            void GetAnyOperationsAborted([MarshalAs(UnmanagedType.Bool)]out bool aborted);
        }
        [ComVisible(true),Guid("04B0F1A7-9490-44BC-96E1-4296A31252E2"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        public interface ISink {
            void StartOperations(); void FinishOperations(int result);
            void PreRenameItem(uint f,IntPtr item,IntPtr name);
            void PostRenameItem(uint f,IntPtr item,IntPtr name,int result,IntPtr output);
            void PreMoveItem(uint f,IntPtr item,IntPtr folder,IntPtr name);
            void PostMoveItem(uint f,IntPtr item,IntPtr folder,IntPtr name,int result,IntPtr output);
            void PreCopyItem(uint f,IntPtr item,IntPtr folder,IntPtr name);
            void PostCopyItem(uint f,IntPtr item,IntPtr folder,IntPtr name,int result,IntPtr output);
            [PreserveSig] int PreDeleteItem(uint f,IntPtr item);
            void PostDeleteItem(uint f,IntPtr item,int result,IntPtr output);
            void PreNewItem(uint f,IntPtr folder,IntPtr name);
            void PostNewItem(uint f,IntPtr folder,IntPtr name,IntPtr template,uint attributes,int result,IntPtr output);
            void UpdateProgress(uint total,uint done);void ResetTimer();void PauseTimer();void ResumeTimer();
        }
        [ComVisible(true),ClassInterface(ClassInterfaceType.None)]
        public sealed class Guard : ISink {
            internal Action Validate;
            internal bool Success;
            public void StartOperations(){} public void FinishOperations(int result){}
            public void PreRenameItem(uint f,IntPtr item,IntPtr name){}
            public void PostRenameItem(uint f,IntPtr item,IntPtr name,int result,IntPtr output){}
            public void PreMoveItem(uint f,IntPtr item,IntPtr folder,IntPtr name){}
            public void PostMoveItem(uint f,IntPtr item,IntPtr folder,IntPtr name,int result,IntPtr output){}
            public void PreCopyItem(uint f,IntPtr item,IntPtr folder,IntPtr name){}
            public void PostCopyItem(uint f,IntPtr item,IntPtr folder,IntPtr name,int result,IntPtr output){}
            public int PreDeleteItem(uint f,IntPtr item){
                const int abort=unchecked((int)0x80004004);
                if((f&0x80)==0)return abort; // TSF_DELETE_RECYCLE_IF_POSSIBLE
                try{Validate();return 0;}catch{return abort;}
            }
            public void PostDeleteItem(uint f,IntPtr item,int result,IntPtr output){Success=result>=0&&output!=IntPtr.Zero;}
            public void PreNewItem(uint f,IntPtr folder,IntPtr name){}
            public void PostNewItem(uint f,IntPtr folder,IntPtr name,IntPtr template,uint attributes,int result,IntPtr output){}
            public void UpdateProgress(uint total,uint done){} public void ResetTimer(){} public void PauseTimer(){} public void ResumeTimer(){}
        }
        internal static void Send(string path,Action validate){
            Exception error=null;
            var thread=new Thread(()=>{
                IShellItem item=null;
                Operation operation=null;
                try{
                    var iid=new Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE");
                    SHCreateItemFromParsingName(path,IntPtr.Zero,ref iid,out item);
                    operation=(Operation)Activator.CreateInstance(Type.GetTypeFromCLSID(new Guid("3AD05575-8857-4850-9277-11B85BDB8E09")));
                    const uint recycle=0x80000,noConnected=0x2000,nukeWarning=0x4000,undo=0x40,silent=4,noError=0x400;
                    operation.SetOperationFlags(recycle|noConnected|nukeWarning|undo|silent|noError);
                    var guard=new Guard{Validate=validate};
                    operation.DeleteItem(item,guard);
                    operation.PerformOperations();
                    bool aborted;operation.GetAnyOperationsAborted(out aborted);
                    if(aborted||!guard.Success||File.Exists(path))throw new IOException("回收站未确认接收，请检查原位置和回收站。");
                }catch(Exception ex){error=ex;}
                finally{
                    if(operation!=null)Marshal.ReleaseComObject(operation);
                    if(item!=null)Marshal.ReleaseComObject(item);
                }
            });
            thread.SetApartmentState(ApartmentState.STA);thread.Start();thread.Join();
            if(error!=null)throw new IOException("未能确认移入回收站，已停止清理。请检查文件是否被占用或回收站不可用。",error);
        }
    }
}
