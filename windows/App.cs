using System;
using System.IO;
using System.Drawing;
using System.Linq;
using System.Reflection;
using System.Collections.Generic;
using System.Windows.Forms;
using System.Threading;
using System.Threading.Tasks;
using System.Diagnostics;
using System.Web.Script.Serialization;
using System.Security.Cryptography;
using System.Text.RegularExpressions;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
[assembly:AssemblyTitle("PackLens")]
[assembly:AssemblyProduct("PackLens")]
[assembly:AssemblyVersion("0.13.0.0")]
[assembly:AssemblyFileVersion("0.13.0.0")]

namespace PackLens {
    static class Boot {
        #if QA
        public static readonly string Home=Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"qa-profile");
#else
        public static readonly string Home=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"PackLens");
#endif
        public static byte[] Resource(string name){
            using(Stream s=typeof(Boot).Assembly.GetManifestResourceStream(name))
            using(var mem=new MemoryStream()){s.CopyTo(mem);return mem.ToArray();}
        }
        static Assembly Resolve(object sender,ResolveEventArgs e){
            var name=new AssemblyName(e.Name).Name;
            if(name!="Microsoft.Web.WebView2.Core" && name!="Microsoft.Web.WebView2.WinForms")return null;
            return Assembly.Load(Resource(name+".dll"));
        }
        [System.Runtime.InteropServices.DllImport("user32.dll")]
        static extern bool SetProcessDPIAware();
        [STAThread] static void Main(string[] args){
            AppDomain.CurrentDomain.AssemblyResolve+=Resolve;
            try{
                SetProcessDPIAware();
                Application.EnableVisualStyles();Application.SetCompatibleTextRenderingDefault(false);
                Start(args);
            } catch(Exception ex){
#if QA
                File.WriteAllText("qa-error.txt",ex.ToString());
#else
                MessageBox.Show("请检查 Edge WebView2 运行时。\n"+ex.Message,"PackLens");
#endif
            }
        }
        [System.Runtime.CompilerServices.MethodImpl(System.Runtime.CompilerServices.MethodImplOptions.NoInlining)]
        static void Start(string[] args){
            var bin=Resource("WebView2Loader.dll");
            string path=Path.Combine(Home,"loader-1.0.3405.78-x64");
            Directory.CreateDirectory(path);
            string dll=Path.Combine(path,"WebView2Loader.dll");
            if(!File.Exists(dll)){
                using(var f=new FileStream(dll,FileMode.CreateNew,FileAccess.Write,FileShare.None))f.Write(bin,0,bin.Length);
            }
            using(var handle=new FileStream(dll,FileMode.Open,FileAccess.Read,FileShare.Read)){
                using(var sha=SHA256.Create()){
                    if(!sha.ComputeHash(bin).SequenceEqual(sha.ComputeHash(handle)))throw new IOException("WebView2Loader 校验失败。");
                }
                CoreWebView2Environment.SetLoaderDllFolderPath(path);
                Application.Run(new Window(args));
            }
        }
    }

    public class Request {
        public int id {get;set;}
        public string op {get;set;}
        public string name {get;set;}
        public int rate {get;set;}
        public int edge {get;set;}
        public long size {get;set;}
        public long start {get;set;}
        public long[] sizes {get;set;}
        public int[] links {get;set;}
        public int[] inputIds {get;set;}
        public long[] times {get;set;}
        public string data {get;set;}
        public bool sub {get;set;}
        public string format {get;set;}
        public string password {get;set;}
        public string[] volumes {get;set;}
        public int reserve {get;set;}
        public int? systemReserve {get;set;}
        public int? otherReserve {get;set;}
        public bool nested {get;set;}
        public bool compare {get;set;}
        public bool quick {get;set;}
        public string[] names {get;set;}
        public string[] covers {get;set;}
        public bool inPlace {get;set;}
        public string[] members {get;set;}
    }
    sealed class Window : Form {
        const string Page="https://packlens.invalid/index.html";
        readonly WebView2 view=new WebView2{Dock=DockStyle.Fill};
        // At most five 1.5 MiB media covers in base64, plus the bounded member list.
        readonly JavaScriptSerializer json=new JavaScriptSerializer{MaxJsonLength=12*1024*1024};
        CoreWebView2 core;
        CoreWebView2Environment env;
        string destination,subdir;
        string[] inputs=new string[0];
        readonly Organizer organizer=new Organizer();
        readonly string[] launch;
        static void Collect(string path,string relative,int depth,List<string> files,List<string> paths,ref int seen){
            if(depth>48 || ++seen>10000)throw new IOException("目录层级过深或项目过多，请分批导入。");
            var attr=File.GetAttributes(path);
            if((attr&FileAttributes.ReparsePoint)!=0)return;
            if((attr&FileAttributes.Directory)!=0){
                foreach(var next in Directory.EnumerateFileSystemEntries(path)){
                    Collect(next,relative+"/"+Path.GetFileName(next),depth+1,files,paths,ref seen);
                }
            }else{
                if(files.Count>=1000)throw new IOException("一次最多导入 1,000 个文件。");
                files.Add(path);paths.Add(relative);
            }
        }
        readonly Lazy<byte[]> sevenDll=new Lazy<byte[]>(()=>Boot.Resource("7z.dll"));
        Work direct;
        MemoryStream tail,picture;
        CancellationTokenSource pictureCancel;
        Output output;
        CancellationTokenSource cancel;
        bool closing;
#if QA
        long hostPeak,peakSum;
#endif
        readonly byte[] html=Boot.Resource("index.html");
        public Window(string[] files){
            launch=files.Where(p=>Path.IsPathRooted(p)&&(File.Exists(p)||Directory.Exists(p))).ToArray();
            Text="PackLens 0.13.0  ·  文件工作台"; Icon=Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            var area=Screen.PrimaryScreen.WorkingArea;
            Width=Math.Min(1420,area.Width-32);Height=Math.Min(900,area.Height-32);
            MinimumSize=new Size(830,590);StartPosition=FormStartPosition.CenterScreen;
            BackColor=view.DefaultBackgroundColor=Color.FromArgb(20,24,32);
            Controls.Add(view);Shown+=Init;
            FormClosing+=(s,e)=>{
                if(pictureCancel!=null){closing=true;pictureCancel.Cancel();e.Cancel=true;return;}
                if(cancel!=null){closing=true;cancel.Cancel();e.Cancel=true;return;}
                if(output!=null){output.Dispose();output=null;}
            };
        }
        async void Init(object sender,EventArgs args){
            try{
                env=await CoreWebView2Environment.CreateAsync(null,Path.Combine(Boot.Home,"WebView"));
                await view.EnsureCoreWebView2Async(env);
                core=view.CoreWebView2;
                core.Settings.AreHostObjectsAllowed=false;
                core.Settings.AreDevToolsEnabled=false;
                core.Settings.AreDefaultContextMenusEnabled=false;
                core.Settings.IsStatusBarEnabled=false;
                core.Settings.IsPasswordAutosaveEnabled=false;
                core.Settings.IsGeneralAutofillEnabled=false;
                bool initial=true;
                core.NavigationStarting+=(s,e)=>{
                    if(e.Uri!=Page || !initial){e.Cancel=true;return;}
                    initial=false;
                };
                core.NewWindowRequested+=(s,e)=>e.Handled=true;
                core.AddWebResourceRequestedFilter("https://*/*",CoreWebView2WebResourceContext.All);
                core.WebResourceRequested+=(s,e)=>{
                    if(e.Request.Uri==Page)e.Response=env.CreateWebResourceResponse(new MemoryStream(html,false),200,"OK","Content-Type: text/html; charset=utf-8\r\nCache-Control: no-store");
                    else e.Response=env.CreateWebResourceResponse(null,403,"Forbidden","");
                };
                core.WebMessageReceived+=Message;
                #if QA
                var samples=new System.Windows.Forms.Timer{Interval=150};
                samples.Tick+=(s,e)=>{
                    try{
                        long total;
                        using(var proc=Process.GetCurrentProcess()){
                            hostPeak=Math.Max(hostPeak,proc.PeakWorkingSet64);total=proc.WorkingSet64;
                        }
                        foreach(var child in env.GetProcessInfos()){
                            using(var proc=Process.GetProcessById(child.ProcessId)) total+=proc.WorkingSet64;
                        }
                        peakSum=Math.Max(peakSum,total);
                    }catch{}
                };
                samples.Start();
                var timer=new System.Windows.Forms.Timer{Interval=300000};
                timer.Tick+=(s,e)=>Close();timer.Start();
#endif
                core.Navigate(Page);
            }catch(Exception ex){
#if QA
                File.WriteAllText("qa-error.txt",ex.ToString());
#else
                MessageBox.Show("启动失败，请检查 Edge WebView2。\n"+ex.Message,"PackLens");
#endif
                Close();
            }
        }
        void Send(object reply){
            if(!IsDisposed && !closing)core.PostWebMessageAsJson(json.Serialize(reply));
        }
        string Choose(){
#if QA
            var d=Path.Combine(Environment.CurrentDirectory,"qa-output");
            Directory.CreateDirectory(d);return d;
#else
            using(var picker=new FolderBrowserDialog{Description="选择 PackLens 输出目录",SelectedPath=destination??"",ShowNewFolderButton=true}){
                return picker.ShowDialog(this)==DialogResult.OK?picker.SelectedPath:null;
            }
#endif
        }
        string OutputRoot(Request q){
            var dir=q.sub?subdir:destination;
            if(String.IsNullOrEmpty(dir))throw new IOException("请先选择输出目录。");
            Output.CheckDirectory(dir);return dir;
        }
        static void CheckOutput(string path,Request q){
            if(q.size<0)throw new IOException("输出长度无效。");
            var disk=new DriveInfo(Path.GetPathRoot(path));
            var reserve=Storage.SystemDisk(disk)?(q.systemReserve??120):(q.otherReserve??20);
            Storage.Check(path,q.size,q.size,reserve);
        }
        string Archive(Request q){
            var n=Output.Leaf(q.name);
            if(!Regex.IsMatch(n,@"\.(zip|rar|7z|r\d{2,})$",RegexOptions.IgnoreCase))
                throw new IOException("只允许保存压缩包。");
            return n;
        }
        async void Message(object sender,CoreWebView2WebMessageReceivedEventArgs e){
            if(e.Source!=Page || closing || IsDisposed)return;
            int id=0;
            try{
                var q=json.Deserialize<Request>(e.WebMessageAsJson);id=q.id;
                string result="";
                if(q.op=="pictureStop"){if(pictureCancel!=null)pictureCancel.Cancel();return;}
                if(q.op=="cancel"){if(cancel!=null)cancel.Cancel();return;}
                if(q.op=="pause" || q.op=="resume"){
                    if(direct!=null)direct.Pause(q.op=="pause");
                    return;
                }
                if(cancel!=null)throw new IOException("正在写入，请等待当前任务结束。");
                switch(q.op){
                    case "ready":
                        if(launch.Length>0){
                            var files=new List<string>();var names=new List<string>();
                            await Task.Run(()=>{
                                int seen=0;
                                foreach(var path in launch)
                                    Collect(path,Path.GetFileName(path.TrimEnd('\\')),0,files,names,ref seen);
                            });
                            if(files.Count==0)throw new IOException("没有可读取的常规文件。");
                            inputs=files.ToArray();
                            var handles=new List<object>();
                            foreach(var p in inputs)handles.Add(env.CreateWebFileSystemFileHandle(p,CoreWebView2FileSystemHandlePermission.ReadOnly));
                            core.PostWebMessageAsJson(json.Serialize(new{op="import",names}),handles);
                            // Keep an immutable allowlist for files supplied on the command line.
                        }
#if QA
                        if(File.Exists(Path.Combine(Environment.CurrentDirectory,"compression.mp4")))
                            await core.ExecuteScriptAsync("window.testVideo=true;");
                        if(File.Exists(Path.Combine(Environment.CurrentDirectory,"recycle.test")))
                            await core.ExecuteScriptAsync("window.testRecycle=true;");
                        await core.ExecuteScriptAsync(System.Text.Encoding.UTF8.GetString(Boot.Resource("qa.js")));
#endif
                        break;
#if QA
                    case "qa-file":
                        var sample=q.name=="video"?Path.Combine(Environment.CurrentDirectory,"qa-output","动图.mp4"):
                            q.name=="compress"?Path.Combine(Environment.CurrentDirectory,"compression.mp4"):
                            q.name=="bulk"?Path.Combine(Environment.CurrentDirectory,"bulk.txt"):
                            Path.Combine(Environment.CurrentDirectory,"trial.v1.zip");
                        string[] qaFiles=q.name=="names"?new[]{"核对 A.txt","核对 B.txt","核对 C.txt"}.Select(n=>Path.Combine(Environment.CurrentDirectory,n)).ToArray():
                            q.name=="one"?new[]{Path.Combine(Environment.CurrentDirectory,"核对 A.txt")}:
                            q.name=="parts"?Directory.GetFiles(Path.Combine(Environment.CurrentDirectory,"qa-output","核对 A.txt-分片")).OrderByDescending(f=>f).ToArray():
                            q.name=="bad"?Directory.GetFiles(Environment.CurrentDirectory,"损坏.txt.*"):new[]{sample};
                        var eval=json.Deserialize<Dictionary<string,object>>(await core.CallDevToolsProtocolMethodAsync(
                            "Runtime.evaluate",json.Serialize(new{expression="document.getElementById('qaPick')"})));
                        var refId=((Dictionary<string,object>)eval["result"])["objectId"];
                        await core.CallDevToolsProtocolMethodAsync("DOM.setFileInputFiles",json.Serialize(new{objectId=refId,files=qaFiles}));
                        return;
                    case "qa":
                        File.WriteAllText("qa-result.json",q.data);
                        File.WriteAllText("qa-memory.json",json.Serialize(new{hostPeak,peakSum}));Close();return;
#endif
                    case "disks":
                        Send(new{id,result=Storage.Inventory()});return;
                    case "clean":
                        Send(new{id,result=Stage.Clean()});return;
                    case "defaultFolder":
                        destination=Storage.DefaultFolder(q.name,q.format=="pictures",q.format=="compressed");subdir=null;result=destination;
                        break;
                    case "pictureChunk":
                        if(pictureCancel!=null)throw new IOException("请等待当前图片处理结束。");
                        Pictures.Add(ref picture,q);break;
                    case "pictureReset":
                        if(picture!=null){picture.Dispose();picture=null;}break;
                    case "pictureProbe":
                    case "picture":
                        if(pictureCancel!=null||output!=null||q.sub)throw new IOException("请等待当前任务完成。");
                        string imageDir=q.op=="picture"&&!String.IsNullOrEmpty(q.name)?OutputRoot(q):null;
                        var sourceBytes=picture;picture=null;
                        pictureCancel=new CancellationTokenSource();
                        try{
                            var image=await Task.Run(()=>Pictures.ProcessImage(q,sourceBytes,imageDir,pictureCancel.Token));
                            Send(new{id,result=image});return;
                        }finally{
                            if(sourceBytes!=null)sourceBytes.Dispose();
                            pictureCancel.Dispose();pictureCancel=null;
                            if(closing)Close();
                        }
                    case "clearPatch":
                        if(tail!=null){tail.Dispose();tail=null;}break;
                    case "patch":
                        var patch=Convert.FromBase64String(q.data);
                        if(patch.Length>524288 || (tail==null?0:tail.Length)+patch.Length>34L*1024*1024)
                            throw new IOException("修正目录或内存包过大。");
                        if(tail==null)tail=new MemoryStream();
                        tail.Write(patch,0,patch.Length);break;
                    case "organizeInfo":
                    case "batchNames":
                    case "undoBatch":
                    case "recycleCopies":
                    case "splitFile":
                    case "joinFile":
                    case "videoSample":
                    case "compressVideo":
                    case "compressZip":
                    case "packageFiles":
                    case "changeSuffix":
                        if(output!=null || q.sub)throw new IOException("写入状态错误。");
                        // Non-negative IDs refer to host-issued handles. Negative slots consume ordinary drops in order.
                        if(q.inputIds==null||q.inputIds.Length>1000)throw new IOException("输入标记无效。");
                        var dropped=e.AdditionalObjects==null?new Queue<string>():new Queue<string>(e.AdditionalObjects.Cast<CoreWebView2File>().Select(f=>f.Path));
                        var selected=q.inputIds.Select(i=>i==-1?dropped.Dequeue():inputs[i]).ToArray();
                        if(dropped.Count!=0)throw new IOException("文件列表不匹配。");
                        bool organize=q.op=="organizeInfo"||q.op=="batchNames"||q.op=="undoBatch"||q.op=="recycleCopies";
                        bool rename=q.op=="changeSuffix",original=organize||(rename&&q.inPlace)||q.op=="videoSample";
                        var root=original?null:OutputRoot(q);
                        int floor=original?0:Storage.SystemDisk(new DriveInfo(Path.GetPathRoot(root)))?(q.systemReserve??120):(q.otherReserve??20);
                        var bytesDone=new Progress<long>(value=>Send(new{id,progress=value}));
                        Action<long> report=((IProgress<long>)bytesDone).Report;
                        cancel=new CancellationTokenSource();
                        try{
                            if(organize){
                                var reportFiles=await Task.Run(()=>organizer.Run(selected,q,cancel.Token,report));
                                Send(new{id,result=reportFiles});return;
                            }
                            if(q.op=="splitFile"||q.op=="joinFile"){
                                var parts=await Task.Run(()=>FileParts.Run(selected,q,root,floor,cancel.Token,report));
                                Send(new{id,result=parts});return;
                            }
                            if(q.op=="compressVideo"||q.op=="videoSample"){
                                var movie=await Task.Run(()=>VideoCompression.Run(selected,q,root,floor,cancel.Token,report));
                                Send(new{id,result=movie});return;
                            }
                            if(q.op=="compressZip"){
                                if(q.size<0||!Output.Leaf(q.name).EndsWith(".zip",StringComparison.OrdinalIgnoreCase))
                                    throw new IOException("压缩设置不正确。");
                                string archiveName=(await Task.Run(()=>FileTools.CreateMany(root,new[]{q.name},selected,q.sizes,q.times,
                                    q.members,new byte[][]{null},null,floor,cancel.Token,report,0,null,q.size)))[0];
                                Send(new{id,result=new{name=archiveName,size=new FileInfo(Path.Combine(root,archiveName)).Length}});return;
                            }
                            if(!rename){
                                if(q.covers==null||q.covers.Length>6)throw new IOException("输出列表无效。");
                                var hashes=q.compare?new string[selected.Length+1]:null;
                                var made=await Task.Run(()=>FileTools.CreateMany(root,q.names,selected,q.sizes,q.times,q.members,
                                    q.covers.Select(s=>s==null?null:Convert.FromBase64String(s)).ToArray(),q.format,floor,cancel.Token,report,q.start,hashes));
                                try{
                                    var files=made.Select(n=>Path.Combine(root,n)).ToArray();
                                    var handles=files.Select(p=>(object)env.CreateWebFileSystemFileHandle(p,CoreWebView2FileSystemHandlePermission.ReadOnly)).ToList();
                                    int firstId=inputs.Length;
                                    inputs=inputs.Concat(files).ToArray();
                                    core.PostWebMessageAsJson(json.Serialize(new{id,made,firstId,hashes}),handles);
                                }catch{Send(new{id,made});}
                                return;
                            }
                            result=await Task.Run(()=>FileTools.Rename(selected,q.sizes,q.times,q.name,root,floor,cancel.Token,report));
                            // Give the UI a read-only reference to the committed result. Never accept an arbitrary path from JS.
                            var published=Path.Combine(original?Path.GetDirectoryName(selected[0]):root,result);
                            try{
                                var handle=env.CreateWebFileSystemFileHandle(published,CoreWebView2FileSystemHandlePermission.ReadOnly);
                                int fileId=inputs.Length;
                                inputs=inputs.Concat(new[]{published}).ToArray();
                                core.PostWebMessageAsJson(json.Serialize(new{id,result,fileId}),new List<object>{handle});
                                return;
                            }catch{ /* Saving succeeded even if the result cannot be re-imported. */ }
                        }finally{
                            cancel.Dispose();cancel=null;
                            if(closing)Close();
                        }
                        break;
                    case "fingerprint":
                    case "verify":
                    case "inspect":
                    case "unpack":
                        if(output!=null || q.sub)throw new IOException("写入状态错误。");
                        var sources=q.inputIds==null?e.AdditionalObjects.Cast<CoreWebView2File>().Select(f=>f.Path).ToArray():
                            q.inputIds.Select(i=>inputs[i]).ToArray();
                        string directory=q.op=="unpack"?OutputRoot(q):null;
                        var updates=new Progress<object>(value=>Send(new{id,progress=value}));
                        var fix=tail==null?null:tail.ToArray();
                        if(tail!=null){tail.Dispose();tail=null;}
                        if(q.password!=null && (q.password.Length>512 || q.password.Contains("\0")))throw new IOException("密码长度或格式无效。");
                        cancel=new CancellationTokenSource();
                        direct=new Work(cancel.Token){Notify=((IProgress<object>)updates).Report};
                        try{
                            var completed=await Task.Run(()=>{
                                if(q.op!="fingerprint")Seven.Load(Boot.Home,sevenDll.Value);
                                using(var input=new PackageSource{Name=Archive(q),Format=q.format,Start=q.start,Length=q.size,
                                    Volumes=q.volumes,Password=q.password,Tail=fix}){
                                    input.Open(sources,q.sizes,q.times);
                                    if(q.op=="fingerprint")return new UnpackResult{sha256=Extractor.HashRange(input,direct)};
                                    if(q.op=="verify")return Extractor.Verify(input,direct,q.compare,q.quick);
                                    return Extractor.Run(input,direct,directory,q.reserve,q.nested);
                                }
                            });
                            Send(new{id,result=completed});
                        }finally{
                            q.password=null;direct.Dispose();direct=null;
                            cancel.Dispose();cancel=null;
                            if(closing)Close();
                        }
                        return;
                    case "choose":
                        var folder=Choose();
                        if(folder!=null){
                            Output.CheckDirectory(folder);destination=folder;subdir=null;result=folder;
                        }
                        break;
                    case "open":
                        Process.Start(new ProcessStartInfo(OutputRoot(q)){UseShellExecute=true});break;
                    case "dir":
                        subdir=Output.FreshDirectory(OutputRoot(q),q.name);
                        result=Path.GetFileName(subdir);break;
                    case "copy":
                    case "prefix":
                        if((q.op=="prefix")!=(output!=null))throw new IOException("写入状态错误。");
                        var paths=q.inputIds==null?
                            e.AdditionalObjects.Cast<CoreWebView2File>().Select(f=>f.Path).ToArray():
                            q.inputIds.Select(i=>inputs[i]).ToArray();
                        if(paths.Length==0 || paths.Any(String.IsNullOrWhiteSpace))throw new IOException("无法获取源文件，请重新导入。");
                        var target=OutputRoot(q);var name=Archive(q);
                        if(q.op=="copy")CheckOutput(target,q);
                        var progress=new Progress<long>(value=>Send(new{id,progress=value}));
                        cancel=new CancellationTokenSource();
                        try {
                            result=await Task.Run(()=>Output.Copy(target,name,paths,q.sizes,q.times,q.start,q.size,
                                cancel.Token,((IProgress<long>)progress).Report,output));
                        } finally {
                            cancel.Dispose();cancel=null;
                            if(closing)Close();
                        }
                        break;
                    case "begin":
                    case "asset":
                        if(output!=null)throw new IOException("上个文件未关闭。");
                        var dest=OutputRoot(q);
                        CheckOutput(dest,q);
                        string leaf;
                        if(q.sub){
                            if(q.size<0 || q.size>128L*1024*1024)throw new IOException("超出单项限制。");
                            var pieces=q.name.Split('/');
                            if(pieces.Length>128)throw new IOException("目录层级过深。");
                            foreach(var p in pieces.Take(pieces.Length-1)){
                                dest=Path.Combine(dest,Output.Leaf(p));Directory.CreateDirectory(dest);Output.CheckDirectory(dest);
                            }
                            leaf=Output.Leaf(pieces.Last());
                        }else if(q.op=="asset"){
                            leaf=Output.Leaf(q.name);
                            if(q.size<0 || q.size>300L*1024*1024 || !Regex.IsMatch(leaf,@"\.(zip|json|txt|bin|png|jpg|gif|webp|bmp|ico|mp4|wav|mp3|ogg)$",RegexOptions.IgnoreCase))
                                throw new IOException("不支持此输出格式或大小。");
                        }else leaf=Archive(q);
                        output=new Output(dest,leaf,q.size);break;
                    case "write":
                        var data=Convert.FromBase64String(q.data);
                        if(data.Length>2097152)throw new IOException("传输块过大。");
                        output.Write(data,data.Length);break;
                    case "end":
                        try{result=output.Commit();}finally{output.Dispose();output=null;}
                        break;
                    case "abort":
                        if(output!=null){output.Dispose();output=null;}
                        break;
                    default:throw new IOException("未知请求。");
                }
                Send(new{id,result});
            }catch(Exception ex){
#if QA
                File.AppendAllText("qa-log.txt",ex.ToString()+"\n");
#endif
                Send(new{id,error=ex.Message,aborted=ex is OperationCanceledException});
            }
        }
    }
}
