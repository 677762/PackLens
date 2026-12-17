# 第三方组件

## 7z-wasm 1.2.0 与 7-Zip 24.09

本项目用独立 Web Worker 调用 [7z-wasm](https://github.com/use-strict/7z-wasm/tree/v1.2.0) 的浏览器构建，使用 [7-Zip](https://github.com/ip7z/7zip/tree/24.09) 解压。7-Zip © Igor Pavlov。WASM 封装由 Alexandru Ciuca 等贡献者提供。引擎的上游许可为 GNU LGPL 2.1 或更新版本并带 unRAR 限制。unRAR 相关代码版权归 Alexander Roshal。相关代码不得用于开发兼容 RAR（WinRAR）的压缩编码器。

- [引擎声明](vendor/7z/License.txt)
- [GNU LGPL 2.1](vendor/7z/LGPL-2.1.txt)
- [unRAR 限制](vendor/7z/unRarLicense.txt)

vendor/source/ 内含 7-Zip 24.09 源码和 7z-wasm v1.2.0 的源代码、补丁与构建脚本。运行时使用 vendor/7z 下未改动的 7zz.umd.js 和 7zz.wasm。可以用兼容版本替换这两个文件，运行 npm run build 即可重新组合页面。独立 HTML 的“使用说明”里也保留许可原文。上游库无担保。

## Windows 原生解压引擎

Windows 版直接解包使用 [7-Zip 26.06 x64](https://github.com/ip7z/7zip/releases/tag/26.06) 的原版 7z.dll。© 1999–2026 Igor Pavlov。DLL 的 LGPL、unRAR 限制及 BSD 条款见 [官方分发许可](vendor/native7z/License.txt) 与 [LGPL 2.1](vendor/7z/LGPL-2.1.txt)。相关 unRAR 代码不得用于开发兼容 RAR 的压缩编码器。

- [对应的完整上游源码](vendor/source/7z2606-src.tar.xz) 与构建文件随源码包、便携包提供。
- 官方 7z2606-x64.exe 的 SHA-256 为 9b697f65ecc2d9b0152f5ee96d72dde522a7827690349d9307935dacf40f42ec。原生 DLL 的 SHA-256 为 500db9eb17f3c21b729ba41dd02ecfe1823da05028c7e4ba129084cc74cc364e。上游源码包的 SHA-256 为 a4e374c8f864f51df48c2cfd0e1413ec3b2ea030deae852d6a655402ebb61ac4。
- 可用兼容的自编译版本替换 vendor/native7z/7z.dll，更新 windows/Seven.cs 的 Digest 与展开目录版本名，运行 npm run windows 重新构建。离线网页继续使用 WebAssembly 引擎。

## Microsoft Edge WebView2

桌面版随附 [Microsoft.Web.WebView2 1.0.3405.78](https://www.nuget.org/packages/Microsoft.Web.WebView2/1.0.3405.78) 的 Core、WinForms 程序集及 win-x64 WebView2Loader.dll。对应的 [许可](vendor/webview2/LICENSE.txt) 与 [声明](vendor/webview2/NOTICE.txt) 随包分发，也可在应用内查看。WebView2 Runtime 由 Windows 环境提供。

## 测试数据与工具

- tests/fixtures/ 中的 rar3-solid、rar5-solid、rar5-subdirs、rar3-old、rar3-vols 和 rar5-vols 系列使用 [rarfile 4.5](https://pypi.org/project/rarfile/4.5/) 的测试数据，版权归 Marko Kreen，见 [许可副本](tests/fixtures/rarfile-license.txt)。其中旧式卷名用于检验 .rar / .r00 / .r01 的分组。
- 海风港素材为项目生成的示例。signal 系列与短视频用于本地媒体解码及容器测试。game.z01、game.z02、game.zip 为 [Zip4j 2.11.5](https://github.com/srikanth-lingala/zip4j) 生成的测试分卷，可用 scripts/SpanFixture.java 复现。
- 项目未分发 Zip4j JAR、FFmpeg、Playwright、Chrome、Python、Java 或 Node.js 的可执行程序。

## 可选的 FFmpeg 和 FFprobe

Windows 桌面版的 MP4 压缩会调用本机单独安装的 FFmpeg 和 FFprobe。PackLens 不捆绑它们，也不会自动下载。该功能依赖支持 libx264 和 AAC 的构建。具体组件和许可请查阅本机安装版本附带的说明。
