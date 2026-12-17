# PackLens 0.13.0 开发交接

先读 [使用说明](README.md)、[架构与格式边界](docs/architecture.md) 和 [实测报告](docs/TEST_REPORT-v0.13.0.md)。离线 HTML 与 Windows x64 桌面版共用同一套页面。发行附件里的完整源码包带有 dist，使用 Git 克隆时需要自行构建。

## 文件工具测试

运行 node --test tests/organize.test.mjs 检查改名、查重、分片与校验逻辑。构建后运行 node scripts/smoke-organize.mjs 加临时目录参数，使用隔离的离线浏览器存储检查交互。node scripts/windows.mjs --tools 加临时目录参数会编译桌面测试程序，使用单独生成的文件测试 Windows 操作。默认查重测试在确认框取消。显式设置 PACKLENS_QA_RECYCLE=1 才会把专用样本中的一个副本移入系统回收站，测试后按测试目录和名称检查并还原该样本。正式版无测试入口。

## 智能压缩测试

构建后运行 node scripts/smoke-compress.mjs 加临时目录参数。脚本使用离线 Chrome 生成并验证透明 PNG、有限循环 GIF、目录 ZIP 和跳过提示。Windows 的 --tools 会测试混合导入及原生大文件 ZIP。若本机有 FFmpeg，可将环境变量 PACKLENS_QA_VIDEO 设置为独立的可播放测试 MP4 路径，建议使用超过 1 MB 的 8 秒 H.264 加 AAC 素材。测试会复制到隔离目录，验证试看、取消、1 MB 目标和重名另存。发行构建不读取测试变量。

## 动图转换测试

MP4 转 GIF 使用原生视频播放接口与本地 JavaScript 编码器。tests/gif.test.mjs 检查采样、时间、尺寸、循环与输出结构。scripts/smoke-pictures.mjs 测试助手跳转、起止时间、逐项设置以及附带压缩包的输入。Windows 的 --tools 会从测试目录回读刚导出的 MP4，截取为 GIF 并检查重名保护。生产版本不包含测试文件选择入口。

运行 Node.js 测试可检查 GIF 延迟、MP4 样本表和视频尺寸处理。scripts/smoke-pictures.mjs 检查从助手进入、离线播放和下载。Windows 的 --tools 还检查原生写入及重名保护。动图转视频依赖浏览器内核的 WebCodecs 和 H.264 编码能力，独立于静态图片扩展组件。

## 可选的图片组件

无需安装组件即可使用浏览器和桌面版的基础图片转换。此版可使用系统 Program Files 中的 64 位 Python 3.13 和本机的 Pillow 13。启用 HEIC 还需要兼容的 pillow-heif 1.9.0 及 HEVC 编码器。组件单独安装，不包含在 EXE、源码包或便携 ZIP 中。可将 pillow-heif 安装到用户本地应用数据目录下的 PackLens/codecs/heif-1.9.0-cp313，加载过程不执行 .pth 文件。编辑器及命令行工具的虚拟环境不会自动成为桌面版的运行环境。组件不可用时自动使用基础版。

运行 python -B tests/pictures.py 可验证可用编码器、旋转和隐私设置。运行 node scripts/smoke-pictures.mjs 加上临时目录可检查离线浏览器界面。Windows 的 --tools 测试含批量转换、动图确认和同名副本检查。

## 构建

在项目根目录使用 Node.js 22.15 或更高版本。核心测试与网页构建无需安装 npm 依赖。Windows 构建另需 .NET Framework 4.8 的 Framework64 C# 编译器，运行桌面测试需要 WebView2 Runtime。

~~~sh
npm test
npm run build
npm run windows
~~~

- src/ui/modules.js 负责注册模块与转交文件或一批制作结果。添加模块的接口见 [架构说明](docs/architecture.md)。src/ui/checks.js 提供助手和校验页，src/core/diagnose.js、verify.js 处理识别和内容校验。src/ui/make.js、rename.js 分别处理打包和改名。src/export/create.js 处理文件名、路径和原包识别。src/export/covers.js 定义封面格式和完整边界检查。内置封面使用 scripts/fixtures.mjs 的宝箱图和 src/ui/covers 下预先转换的四份媒体文件。
- windows/FileTools.cs 使用 System.IO.Compression 写入带独立偏移的 ZIP，并限制改名目标。真实磁盘文件与已登记文件可混合传入。测试版的 windows/tools-qa.js 仅在独立目录里操作脚本创建的样本。
- src/restore 处理候选定位、结构校验与还原队列。src/volumes 负责卷名分组及多盘 ZIP 的转换。
- src/core、src/formats、src/engine 提供受限的资源读取会话，src/export 负责提取，src/viewers 与 src/ui 负责预览和操作。
- windows/App.cs 提供宿主与文件权限边界，windows/Output.cs 负责范围复制、临时文件与无覆盖提交。只有测试构建会编译 QA 分支。
- src/restore/direct.js 和 src/ui/direct.js 处理一键解包、选择与容量预估。windows/Seven.cs、Unpack.cs、Storage.cs 负责原生引擎、受限写入及临时目录。对应版本的引擎、许可、上游源码都在 vendor 内。
- 新增容器先补损坏、错卷、超额和取消用例，再分别开放识别、解析与提取能力。整包复制与解压资源采用独立限制。

## 复测

请用专门的非系统盘空目录存放临时输出，请将以下示例路径换成已创建的目录。按顺序执行，每次只运行一种测试。Windows 测试与网页测试分别在这个目录内创建独立子目录，保留运行结果供检查。核对完成后只清理本次产生的目录。

~~~powershell
$env:TEMP = 'F:\PackLens-test'
$env:TMP = $env:TEMP
npm run test:direct -- $env:TEMP
npm run smoke -- $env:TEMP
npm run smoke:tools -- $env:TEMP
npm run test:tools -- $env:TEMP
npm run test:windows -- $env:TEMP
npm run test:windows -- $env:TEMP tests/fixtures/locked.7z
~~~

网页测试需要可用的 Playwright 模块与 Chromium 浏览器，可分别用 PLAYWRIGHT_PATH、CHROME_PATH 指定路径。Windows 测试首先编译独立的输出测试，再启动测试版完成交互。桌面性能脚本需 Python 3.11 或更新版本，根据 docs/performance.ndjson 中的参考 SHA-256 核对每次结果。变更样本生成逻辑后需重新独立校验参考值。不要混用不同版本的性能结果。

日常测试无需大文件。只有确有需要时，才手动调用性能脚本，并显式指定非系统盘临时目录和整数 GiB。scripts/benchmark-direct.mjs 测量原生直接解包，至少预留两倍样本容量加 24 GiB，校验输出前就释放生成的输入。scripts/benchmark.mjs 与 scripts/benchmark-windows.mjs 测量整包还原。每轮结束检查临时目录，清理后再执行下一轮。不要在用户资料目录运行样本生成器。

## 打包

1. 同步 package.json、windows/App.cs 的程序集版本和窗口标题，以及各版本文档。运行测试，最后执行 npm run windows 生成正式 EXE 与网页。
2. 检查 Git 跟踪文件。脚本从 git ls-files 和 scripts/package.py 的 MODULE_FILES 显式清单获取路径并读取工作区内容，打包前应确认文件内容与发布提交一致。解压完整源码包后若没有 Git 仓库，脚本使用 SOURCES.txt 清单。
3. 执行 npm run package。需要 Python 3.11 或更高版本。默认输出到 release 目录，或执行 npm run package -- 目标目录。不同内容的同名文件会阻止写入。
4. 校验 SHA256SUMS.txt、两份 ZIP 的成员和 CRC。用干净目录测试解压后的完整包能否重建离线页面。正式 EXE 不应带有 QA 资源。旧版编译器每次构建 EXE 时可能生成不同的程序集标识，请以当次发布的校验文件为准。

## 模块扩展

在 src/ui 中增加独立工厂与面板，使用 modules.js 的 register 入口。新模块仅通过共享回调转交文件，导入时不要触发其他模块的扫描。新增原生操作时明确可接受的文件类型与目标位置、权限、取消路径和容量保护。对每个入口分别测试原生拖放与程序产生的只读引用。

## 下一阶段建议

1. 优先增加「完整性测试」入口，按限额逐项校验 CRC 并分类报告缺卷、密码错误和数据损坏，避免把结构检查误解成全量测试。
2. 原生引擎迁到受 Windows Job Object 限制的独立进程，增加可选的任务清单恢复与失败卷定位。恢复前核对输入状态，密码不落盘，禁止覆盖已有文件。
3. 按真实样本补充跨盘 ZIP64 边界与加密分卷。为 UnityFS、PCK 增加受限目录读取器，验证路径、解压预算和取消能力后再开放提取。
4. 用不同机器、浏览器版本和文件系统扩展验证，加入低内存场景、真实 FAT32 和离线安装验收。正式发行渠道可另行安排签名。
