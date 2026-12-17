# PackLens 0.4.1 开发交接

先读 [使用说明](README.md)、[架构与格式边界](docs/architecture.md) 和 [实测报告](docs/TEST_REPORT.md)。当前发布包含同一套页面的离线 HTML 与 Windows x64 桌面版。发行附件里的完整源码包带有 dist，使用 Git 克隆时需要自行构建。

## 构建

在项目根目录使用 Node.js 22.15 或更高版本。核心测试与网页构建无需安装 npm 依赖。Windows 构建另需 .NET Framework 4.8 的 Framework64 C# 编译器，运行桌面测试需要 WebView2 Runtime。

~~~sh
npm test
npm run build
npm run windows
~~~

- src/restore 处理候选定位、结构校验与还原队列。src/volumes 负责卷名分组及多盘 ZIP 的转换。
- src/core、src/formats、src/engine 提供受限的资源读取会话，src/export 负责提取，src/viewers 与 src/ui 负责预览和操作。
- windows/App.cs 提供宿主与文件权限边界，windows/Output.cs 负责范围复制、临时文件与无覆盖提交。只有测试构建会编译 QA 分支。
- 新增容器先补损坏、错卷、超额和取消用例，再分别开放识别、解析与提取能力。整包复制与解压资源采用独立限制。

## 复测

请用专门的非系统盘空目录存放临时输出，示例使用已有的 F 盘目录。按顺序执行，每次只运行一种测试。Windows 测试与网页测试分别在这个目录内创建独立子目录，保留运行结果供检查。核对完成后只清理本次产生的目录。

~~~powershell
$env:TEMP = 'F:\PackLens-test'
$env:TMP = $env:TEMP
npm run smoke -- $env:TEMP
npm run test:windows -- $env:TEMP
node scripts/benchmark.mjs $env:TEMP 1 5 10 20 21
node scripts/benchmark-windows.mjs $env:TEMP 1 5 10 20 21
~~~

网页测试需要可用的 Playwright 模块与 Chromium 浏览器，可分别用 PLAYWRIGHT_PATH、CHROME_PATH 指定路径。Windows 测试首先编译独立的输出测试，再启动测试版完成交互。桌面性能脚本需 Python 3.11 或更新版本，根据 docs/performance.ndjson 中的参考 SHA-256 核对每次结果。变更样本生成逻辑后需重新独立校验参考值。不要混用不同版本的性能结果。

大文件脚本按体积串行处理，默认拒绝系统盘。每轮预检至少两倍样本容量和 5 GiB 余量。样本与还原文件在每轮结束时清理。异常中断后检查本轮专属测试目录与临时配置文件。请不要在用户资料目录直接运行样本生成器。

## 打包

1. 同步 package.json、windows/App.cs 的程序集版本和窗口标题，以及各版本文档。运行测试，最后执行 npm run windows 生成正式 EXE 与网页。
2. 检查 Git 跟踪文件。脚本从 git ls-files 获取路径并读取工作区内容，打包前应确认文件内容与发布提交一致。解压完整源码包后若没有 Git 仓库，脚本使用 SOURCES.txt 清单。
3. 执行 npm run package。需要 Python 3.11 或更高版本。默认输出到 release 目录，或执行 npm run package -- 目标目录。不同内容的同名文件会阻止写入。
4. 校验 SHA256SUMS.txt、两份 ZIP 的成员和 CRC。用干净目录测试解压后的完整包能否重建离线页面。正式 EXE 不应带有 QA 资源。旧版编译器每次构建 EXE 时可能生成不同的程序集标识，请以当次发布的校验文件为准。

## 下一阶段建议

1. 优先增加「完整性测试」入口，按限额逐项校验 CRC 并分类报告缺卷、密码错误和数据损坏，避免把结构检查误解成全量测试。
2. 增加输出目录空间估算、失败卷定位与可选的任务清单恢复。恢复前再次核对输入状态，密码不落盘，禁止覆盖已有文件。
3. 按真实样本补充跨盘 ZIP64 边界与加密分卷。为 UnityFS、PCK 增加受限目录读取器，验证路径、解压预算和取消能力后再开放提取。
4. 用不同机器、浏览器版本和文件系统扩展验证，加入低内存场景、真实 FAT32 和离线安装验收。正式发行渠道可另行安排签名。
