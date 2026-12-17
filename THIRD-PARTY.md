# 第三方组件

## 7z-wasm 1.2.0 与 7-Zip 24.09

本项目用独立 Web Worker 调用 [7z-wasm](https://github.com/use-strict/7z-wasm/tree/v1.2.0) 的浏览器构建，使用 [7-Zip](https://github.com/ip7z/7zip/tree/24.09) 解压。7-Zip © Igor Pavlov。WASM 封装由 Alexandru Ciuca 等贡献者提供。引擎的上游许可为 GNU LGPL 2.1 或更新版本并带 unRAR 限制。unRAR 相关代码版权归 Alexander Roshal。相关代码不得用于开发兼容 RAR（WinRAR）的压缩编码器。

- [引擎声明](vendor/7z/License.txt)
- [GNU LGPL 2.1](vendor/7z/LGPL-2.1.txt)
- [unRAR 限制](vendor/7z/unRarLicense.txt)

vendor/source/ 内含 7-Zip 24.09 源码和 7z-wasm v1.2.0 的源代码、补丁与构建脚本。运行时使用 vendor/7z 下未改动的 7zz.umd.js 和 7zz.wasm。可以用兼容版本替换这两个文件，运行 npm run build 即可重新组合页面。独立 HTML 的“使用说明”里也保留许可原文。上游库无担保。

## Microsoft Edge WebView2

桌面版随附 [Microsoft.Web.WebView2 1.0.3405.78](https://www.nuget.org/packages/Microsoft.Web.WebView2/1.0.3405.78) 的 Core、WinForms 程序集及 win-x64 WebView2Loader.dll。对应的 [许可](vendor/webview2/LICENSE.txt) 与 [声明](vendor/webview2/NOTICE.txt) 随包分发，也可在应用内查看。WebView2 Runtime 由 Windows 环境提供。

## 测试数据与工具

- tests/fixtures/ 中的 rar3-solid、rar5-solid、rar5-subdirs、rar3-old、rar3-vols 和 rar5-vols 系列使用 [rarfile 4.5](https://pypi.org/project/rarfile/4.5/) 的测试数据，版权归 Marko Kreen，见 [许可副本](tests/fixtures/rarfile-license.txt)。其中旧式卷名用于检验 .rar / .r00 / .r01 的分组。
- 海风港素材为项目生成的示例。signal 系列与短视频用于本地媒体解码及容器测试。game.z01、game.z02、game.zip 为 [Zip4j 2.11.5](https://github.com/srikanth-lingala/zip4j) 生成的测试分卷，可用 scripts/SpanFixture.java 复现。
- 项目未分发 Zip4j JAR、FFmpeg、Playwright、Chrome、Python、Java 或 Node.js 的可执行程序。
