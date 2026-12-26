# Rymoux for Windows

Windows 0.0.2 · Intel / AMD x64 · Windows 10 1809 及以上

[下载 Windows 0.0.2](https://github.com/rimoooliii/rymoux/releases/tag/windows-v0.0.2) · [安装与使用](docs/windows.md) · [设计说明](docs/design.md)

这是 Windows 发布分支。原生窗口、安装脚本资源和图标位于 [desktop/windows](desktop/windows)，界面和本地服务位于 [src](src)。Mac 版本由 [mac 分支](https://github.com/rimoooliii/rymoux/tree/mac) 单独维护。

## 使用

安装程序未签名。请从对应的 Release 下载安装程序，核对 SHA-256 后再运行。客户端连接本机的 Agent，第三方命令行工具和登录凭据不随安装包分发。

- 通过会话标题菜单编辑当前要求。回复中按 Enter 可以排队发送一条消息。只有本轮正常完成并保存后才会续发，其他情况下输入保留为草稿。
- 启动后只有主窗口。托盘保留打开窗口、新会话、设置、快捷键和退出。
- 更换目录和退出前会等候保存。遇到文件冲突可核对两个版本。撤回会跳过缺少原稿的文件，默认保留后来或其他会话的改动。
- 按 Ctrl+/ 查看操作。Ctrl+J 打开代码栏，Ctrl+Shift+B 在新会话欣赏星云。
- 支持 Markdown 预览与源码切换、PDF 和图片缩放，以及按会话恢复阅读位置和标签。

## 构建

安装 Node.js、Rust MSVC 和 Visual Studio C++ 生成工具，按 [Windows 开发说明](docs/windows.md) 准备环境。在仓库根目录依次运行 npm ci、npm run check、npm run build:windows。安装包和校验文件输出到 dist/windows。

## 许可与署名 / License and credits

Rymoux 的自有部分采用 [PolyForm Noncommercial 1.0.0](LICENSE)。商业用途须另获授权。第三方组件、字体和天文图片保留各自的许可。分发时请保留许可要求的声明。

Rymoux’s own work is licensed under [PolyForm Noncommercial 1.0.0](LICENSE). Commercial use requires separate permission. Third-party components, fonts and astronomical images retain their own licenses. Keep the required notices when distributing copies.

项目作者 / Project author · **rimoooliii**

<a href="https://github.com/codex"><img src="https://avatars.githubusercontent.com/u/267193182?s=48&amp;v=4" width="24" height="24" align="middle" alt="@codex"></a> Windows 开发与测试协助 / Windows development and testing assistance · **OpenAI Codex**
