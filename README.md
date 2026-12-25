# Rymoux for Windows

Windows 0.0.1 · x64 · Windows 10 1809 及以上

[下载 Windows 0.0.1](https://github.com/rimoooliii/rymoux/releases/tag/windows-v0.0.1) · [安装与使用](docs/windows.md) · [设计说明](docs/design.md)

这是 Windows 发布分支。原生窗口、安装脚本资源和图标位于 [desktop/windows](desktop/windows)，界面和本地服务位于 [src](src)。Mac 版本由 [mac 分支](https://github.com/rimoooliii/rymoux/tree/mac) 单独维护。

## 使用

安装程序未签名。请从对应的 Release 下载安装程序，核对 SHA-256 后再运行。客户端连接本机的 Agent，第三方命令行工具和登录凭据不随安装包分发。

- 通过会话标题菜单编辑当前要求。回复中按 Enter 可以排队发送一条消息。
- 按 Ctrl+/ 查看操作。Ctrl+J 打开代码栏，Ctrl+Shift+B 在新会话欣赏星云。
- 支持 Markdown 预览与源码切换、PDF 和图片缩放，以及按会话恢复阅读位置和标签。

## 构建

安装 Node.js、Rust MSVC 和 Visual Studio C++ 生成工具，按 [Windows 开发说明](docs/windows.md) 准备环境。在仓库根目录依次运行 npm ci、npm run check、npm run build:windows。安装包和校验文件输出到 dist/windows。
