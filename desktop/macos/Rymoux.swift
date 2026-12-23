import AppKit
import WebKit
import UserNotifications

private final class ChatWindow: NSWindow {
    // WebKit decides whether the press hit empty chrome. AppKit needs the original mouse event.
    private var press: NSEvent?
    override func sendEvent(_ event: NSEvent) {
        if event.type == .leftMouseDown { press = event }
        if event.type == .leftMouseUp { press = nil }
        super.sendEvent(event)
    }

    // The page asks for the drag asynchronously. If the button is already up by then (a quick click, or a click that
    // brought the app back from another app while the page was catching up), performDrag would wait for a release that
    // has passed and swallow the next clicks: drag only while the press is recent and the button is still down.
    func dragHeader() {
        guard let event = press, !styleMask.contains(.fullScreen), attachedSheet == nil else { return }
        press = nil
        if event.clickCount == 2 { zoom(nil); return }
        guard NSEvent.pressedMouseButtons & 1 != 0, ProcessInfo.processInfo.systemUptime - event.timestamp < 1 else { return }
        performDrag(with: event)
    }
    override func resignKey() { press = nil; super.resignKey() }
}

/// The page only gets the contents of files dropped on it; the paths come from here (see "droppedFiles").
final class PageView: WKWebView {
    private(set) var dropped: [String] = []
    override func performDragOperation(_ sender: NSDraggingInfo) -> Bool {
        let urls = sender.draggingPasteboard.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL]
        dropped = urls?.map(\.path) ?? []
        return super.performDragOperation(sender)
    }
}

@main
@MainActor
final class Rymoux: NSObject, NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate,
                    WKScriptMessageHandlerWithReply, UNUserNotificationCenterDelegate {
    // Keep in step with --header (48px) in src/web/styles.css: the window buttons sit on the header's centre line.
    private let titlebarHeight: CGFloat = 48
    private let trafficLightLeading: CGFloat = 18
    private let origin = URL(string: "http://127.0.0.1:\(Variant.port)/")!
    private let workspaceMessage = "chooseWorkspace"
    private let credentialMessage = "deepseekKey"
    private let companionMessage = "companion"
    private let backend = Process()
    private let companion = Companion()
    private let lifetime = Pipe()
    private var window: ChatWindow!
    private var webView: PageView?
    private var quitting = false
    private var requestedNotifications = false
    private var deepSeekUnlocked = false
    private var credentialAcknowledgement: (() -> Void)?

    static func main() {
        if CommandLine.arguments.dropFirst().first == "--svg-to-pdf" {
            SVGPrint.run(Array(CommandLine.arguments.dropFirst(2)))
        }
        if CommandLine.arguments.dropFirst().first == "--trash-project-folder" {
            guard CommandLine.arguments.count == 3 else { exit(64) }
            let url = URL(fileURLWithPath: CommandLine.arguments[2], isDirectory: true)
            do {
                let info = try url.resourceValues(forKeys: [.isDirectoryKey, .isSymbolicLinkKey, .isVolumeKey])
                guard info.isDirectory == true, info.isSymbolicLink != true, info.isVolume != true else { exit(64) }
                try FileManager.default.trashItem(at: url, resultingItemURL: nil)
                exit(0)
            } catch {
                FileHandle.standardError.write(Data(error.localizedDescription.utf8))
                exit(1)
            }
        }
        if CommandLine.arguments.dropFirst().first == "--apps-for" {
            guard CommandLine.arguments.count == 3 else { exit(64) }
            let file = URL(fileURLWithPath: CommandLine.arguments[2])
            let usual = NSWorkspace.shared.urlForApplication(toOpen: file)
            var seen = Set<String>()
            let apps = ([usual].compactMap { $0 } + NSWorkspace.shared.urlsForApplications(toOpen: file)).filter { app in
                Bundle(url: app)?.bundleIdentifier.map { seen.insert($0).inserted } ?? false
            }.prefix(8).map { ["name": FileManager.default.displayName(atPath: $0.path).replacingOccurrences(of: ".app", with: ""), "path": $0.path] }
            FileHandle.standardOutput.write(try! JSONSerialization.data(withJSONObject: Array(apps)))
            exit(0)
        }
        if CommandLine.arguments.dropFirst().first == "--trash-files" {
            do {
                for path in CommandLine.arguments.dropFirst(2) {
                    let url = URL(fileURLWithPath: path, isDirectory: false)
                    guard try url.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile == true else { exit(64) }
                    try FileManager.default.trashItem(at: url, resultingItemURL: nil)
                }
                exit(0)
            } catch {
                FileHandle.standardError.write(Data(error.localizedDescription.utf8))
                exit(1)
            }
        }
        let application = NSApplication.shared
        let delegate = Rymoux()
        application.delegate = delegate
        application.setActivationPolicy(.regular)
        application.run()
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        UNUserNotificationCenter.current().delegate = self
        companion.visibilityChanged = { [weak self] visible in
            self?.webView?.evaluateJavaScript("window.dispatchEvent(new CustomEvent('rymoux:companion', {detail: \(visible)}))")
        }
        buildMenus()

        window = ChatWindow(contentRect: NSRect(x: 0, y: 0, width: 1160, height: 780),
                          styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView], backing: .buffered, defer: false)
        window.title = Variant.name
        window.titleVisibility = .hidden
        window.titlebarAppearsTransparent = true
        window.isReleasedWhenClosed = false
        window.contentMinSize = NSSize(width: 600, height: 420)
        window.delegate = self
        showStatus(say("正在启动 \(Variant.name)…", "Waking \(Variant.name)…"))
        if !window.setFrameUsingName("RymouxWindow") { window.center() }
        window.setFrameAutosaveName("RymouxWindow")
        window.makeKeyAndOrderFront(nil)
        positionTrafficLights()
        NSApp.activate(ignoringOtherApps: true)
        guard Variant.readsLoginPath else { return launchBackend(loginPath: nil) }
        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            let path = loginShellPath()
            Task { @MainActor in self?.launchBackend(loginPath: path) }
        }
    }

    /// In the interface language; made again when it changes.
    private func buildMenus() {
        let menu = NSMenu()
        let application = NSMenuItem()
        application.submenu = NSMenu()
        application.submenu?.addItem(withTitle: say("设置…", "Settings…"), action: #selector(showSettings), keyEquivalent: ",")
        application.submenu?.addItem(.separator())
        application.submenu?.addItem(withTitle: say("隐藏 \(Variant.name)", "Hide \(Variant.name)"), action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        application.submenu?.addItem(.separator())
        application.submenu?.addItem(withTitle: say("退出 \(Variant.name)", "Quit \(Variant.name)"), action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        menu.addItem(application)
        let fileMenu = NSMenu(title: say("文件", "File"))
        fileMenu.addItem(withTitle: say("新会话", "New conversation"), action: #selector(newConversation), keyEquivalent: "n")
        fileMenu.addItem(withTitle: say("关闭窗口", "Close window"), action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        let file = NSMenuItem(); file.submenu = fileMenu; menu.addItem(file)
        let edit = NSMenuItem()
        edit.submenu = NSMenu(title: say("编辑", "Edit"))
        for (title, action, key) in [
            (say("撤销", "Undo"), "undo:", "z"), (say("重做", "Redo"), "redo:", "Z"), (say("剪切", "Cut"), "cut:", "x"), (say("复制", "Copy"), "copy:", "c"),
            (say("粘贴", "Paste"), "paste:", "v"), (say("全选", "Select all"), "selectAll:", "a"),
        ] {
            edit.submenu?.addItem(withTitle: title, action: NSSelectorFromString(action), keyEquivalent: key)
        }
        edit.submenu?.addItem(.separator())
        edit.submenu?.addItem(withTitle: say("在对话中查找…", "Find in conversation…"), action: #selector(findInConversation), keyEquivalent: "f")
        menu.addItem(edit)
        let viewMenu = NSMenu(title: say("显示", "View"))
        let toggle = viewMenu.addItem(withTitle: say("显示或隐藏会话列表", "Show or hide conversations"), action: #selector(toggleSidebar), keyEquivalent: "b")
        toggle.keyEquivalentModifierMask = .command
        // The shortcut before UX19 still works, without a second row in the menu.
        let earlier = viewMenu.addItem(withTitle: say("显示或隐藏会话列表", "Show or hide conversations"), action: #selector(toggleSidebar), keyEquivalent: "s")
        earlier.keyEquivalentModifierMask = [.command, .shift]
        earlier.isHidden = true
        earlier.allowsKeyEquivalentWhenHidden = true
        let collaboration = viewMenu.addItem(withTitle: say("协作侧栏", "Asides"), action: #selector(toggleCollaboration), keyEquivalent: ".")
        collaboration.keyEquivalentModifierMask = .command
        viewMenu.addItem(withTitle: say("放大", "Zoom in"), action: #selector(zoomIn), keyEquivalent: "+")
        viewMenu.addItem(withTitle: say("缩小", "Zoom out"), action: #selector(zoomOut), keyEquivalent: "-")
        viewMenu.addItem(withTitle: say("实际大小", "Actual size"), action: #selector(resetZoom), keyEquivalent: "0")
        let fullScreen = viewMenu.addItem(withTitle: say("进入全屏", "Enter full screen"), action: #selector(NSWindow.toggleFullScreen(_:)), keyEquivalent: "f")
        fullScreen.keyEquivalentModifierMask = [.command, .control]
        companion.install(in: viewMenu)
        let view = NSMenuItem(); view.submenu = viewMenu; menu.addItem(view)
        let windowMenu = NSMenu(title: say("窗口", "Window"))
        windowMenu.addItem(withTitle: say("最小化", "Minimise"), action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        windowMenu.addItem(withTitle: say("缩放", "Zoom"), action: #selector(NSWindow.performZoom(_:)), keyEquivalent: "")
        let windows = NSMenuItem(); windows.submenu = windowMenu; menu.addItem(windows)
        NSApp.windowsMenu = windowMenu
        let helpMenu = NSMenu(title: say("帮助", "Help"))
        helpMenu.addItem(withTitle: say("\(Variant.name) 快捷键", "\(Variant.name) shortcuts"), action: #selector(showHelp), keyEquivalent: "/")
        if !Variant.contact.isEmpty {
            helpMenu.addItem(withTitle: say("联系作者 / 提交 bug…", "Write to the author / report a bug…"), action: #selector(showContact), keyEquivalent: "")
        }
        let help = NSMenuItem(); help.submenu = helpMenu; menu.addItem(help)
        NSApp.helpMenu = helpMenu
        NSApp.mainMenu = menu
    }

    private func launchBackend(loginPath: String?) {
        do { try startBackend(loginPath: loginPath) }
        catch { showStatus(say("无法启动本地服务。\n\(error.localizedDescription)", "The local service could not start.\n\(error.localizedDescription)")) }
    }

    /// Centre the close / minimise / zoom buttons vertically in a 48 pt header. AppKit lays the title bar out
    /// again after resizes and full-screen changes, so the delegate callbacks below re-apply this.
    private func positionTrafficLights() {
        guard let window, !window.styleMask.contains(.fullScreen),
              let close = window.standardWindowButton(.closeButton),
              let miniaturize = window.standardWindowButton(.miniaturizeButton),
              let zoom = window.standardWindowButton(.zoomButton),
              let titlebar = close.superview, let container = titlebar.superview else { return }
        var frame = container.frame
        frame.size.height = titlebarHeight
        frame.origin.y = window.frame.height - titlebarHeight
        container.frame = frame
        titlebar.frame = container.bounds
        let spacing = miniaturize.frame.minX - close.frame.minX
        for (index, button) in [close, miniaturize, zoom].enumerated() {
            button.setFrameOrigin(NSPoint(x: trafficLightLeading + CGFloat(index) * spacing,
                                          y: ((titlebarHeight - button.frame.height) / 2).rounded()))
        }
    }
    func windowDidResize(_ notification: Notification) { positionTrafficLights() }
    func windowDidEndLiveResize(_ notification: Notification) { positionTrafficLights() }
    func windowDidExitFullScreen(_ notification: Notification) { positionTrafficLights() }
    func windowDidBecomeKey(_ notification: Notification) { positionTrafficLights() }
    func windowDidResignKey(_ notification: Notification) { positionTrafficLights() }
    func windowWillClose(_ notification: Notification) { companion.close() }

    private func sendMenuAction(_ action: String) {
        webView?.evaluateJavaScript("window.dispatchEvent(new Event('rymoux:\(action)'))")
    }
    @objc private func newConversation() { sendMenuAction("new-conversation") }
    @objc private func showSettings() { sendMenuAction("settings") }
    @objc private func showContact() { sendMenuAction("contact") }
    @objc private func toggleSidebar() { sendMenuAction("sidebar") }
    @objc private func toggleCollaboration() { sendMenuAction("collaboration") }
    @objc private func findInConversation() { sendMenuAction("find") }
    @objc private func zoomIn() { zoom((webView?.pageZoom ?? 1) + 0.1) }
    @objc private func zoomOut() { zoom((webView?.pageZoom ?? 1) - 0.1) }
    @objc private func resetZoom() { zoom(1) }
    private func zoom(_ amount: Double) {
        let value = min(1.6, max(0.7, amount))
        webView?.pageZoom = value
        UserDefaults.standard.set(value, forKey: "pageZoom")
    }
    @objc private func showHelp() {
        let alert = NSAlert()
        alert.messageText = say("\(Variant.name) 快捷键", "\(Variant.name) shortcuts")
        alert.informativeText = say("""
        ⌘N 新会话 · ⌘K 搜索 · ⌘, 设置 · ⌘/ 快捷键
        ⌘B 左侧会话列表 · ⌘. 右侧协作侧栏 · ⌘; 新的侧栏对话
        ⌘⇧] 下一个会话 · ⌘⇧[ 上一个会话（也可用 ⌃Tab、⌃⇧Tab）
        Esc 停止回复 · ⌘⇧I 模型与推理强度 · ⌘⇧D 文件改动
        ⌘J 代码栏 · ⌘⇧J 收起或展开主会话（代码栏打开时）· ⌃` 终端
        ⌘F 在对话中查找 · ⌘G 下一个 · ⌘⇧G 上一个
        ⌘+ 放大 · ⌘− 缩小 · ⌘0 实际大小
        """, """
        ⌘N New conversation · ⌘K Search · ⌘, Settings · ⌘/ Shortcuts
        ⌘B Conversations on the left · ⌘. Asides on the right · ⌘; New aside
        ⌘⇧] Next conversation · ⌘⇧[ Previous conversation (also ⌃Tab, ⌃⇧Tab)
        Esc Stop the reply · ⌘⇧I Model and reasoning effort · ⌘⇧D Changed files
        ⌘J Code column · ⌘⇧J Hide or show the conversation (while the code column is open) · ⌃` Terminal
        ⌘F Find in conversation · ⌘G Next · ⌘⇧G Previous
        ⌘+ Zoom in · ⌘− Zoom out · ⌘0 Actual size
        """)
        alert.beginSheetModal(for: window)
    }

    private func startBackend(loginPath: String?) throws {
        let resources = Bundle.main.resourceURL!
        let bin = resources.appendingPathComponent("bin", isDirectory: true)
        let home = FileManager.default.homeDirectoryForCurrentUser.path
        #if arch(arm64)
        let pandocArch = "aarch64"
        #else
        let pandocArch = "x86_64"
        #endif
        var environment = ProcessInfo.processInfo.environment
        environment["RYMOUX_EXECUTABLE"] = Bundle.main.executableURL?.path
        // Always set, so that a value inherited from another Rymoux never decides where this one keeps its data.
        environment["RYMOUX_DATA_DIR"] = "\(home)/\(Variant.dataFolder)"
        environment["RYMOUX_SERVER_PORT"] = Variant.port
        environment["RYMOUX_URL_SCHEME"] = Variant.scheme
        environment["RYMOUX_VERSION"] = Variant.version
        environment["RYMOUX_BASE"] = Variant.base
        environment["RYMOUX_CONTACT"] = Variant.contact
        environment["PATH"] = [
            bin.path, "\(home)/.local/bin", "\(home)/.antigravity/antigravity/bin",
            "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin",
            "/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS",
            "\(home)/.local/share/rymoux-t1/bin/tools/\(pandocArch)",
            "\(home)/.local/share/rymoux-t1/bin", "\(home)/Library/TinyTeX/bin/universal-darwin",
            environment["PATH"] ?? "", loginPath ?? "",
        ].filter { !$0.isEmpty }.joined(separator: ":")
        backend.executableURL = bin.appendingPathComponent("node")
        backend.arguments = ["--import", resources.appendingPathComponent("parent-lifetime.mjs").path,
                             resources.appendingPathComponent("src/server/index.mjs").path]
        backend.currentDirectoryURL = resources
        backend.environment = environment
        backend.standardInput = lifetime
        let output = Pipe()
        backend.standardOutput = output
        backend.standardError = FileHandle.nullDevice
        backend.terminationHandler = { [weak self] process in
            let result = process.terminationStatus
            Task { @MainActor in
                guard let self else { return }
                if self.quitting { NSApp.reply(toApplicationShouldTerminate: true) }
                else {
                    self.companion.receive("failed")
                    self.showStatus(say("本地服务已退出（\(result)）。请退出之前启动的 \(Variant.name)，再重新打开应用。", "The local service has ended (\(result)). Quit any \(Variant.name) started earlier, then open the app again."))
                }
            }
        }
        try backend.run()
        let handle = output.fileHandleForReading
        DispatchQueue.global().async { [weak self] in
            defer { try? handle.close() }
            var line = Data()
            while true {
                let bytes = handle.availableData
                guard !bytes.isEmpty else { return }
                line.append(bytes)
                while let end = line.firstIndex(of: 10) {
                    let message = String(decoding: line[..<end], as: UTF8.self)
                    line.removeSubrange(...end)
                    Task { @MainActor in self?.receiveBackendMessage(message) }
                }
            }
        }
    }

    private func sendBackendKey(_ key: String?) throws {
        var data = try JSONEncoder().encode(key)
        data.append(10)
        try lifetime.fileHandleForWriting.write(contentsOf: data)
    }

    private func receiveBackendMessage(_ message: String) {
        if message.hasPrefix("companion ") {
            companion.receive(String(message.dropFirst("companion ".count)))
        } else if message.hasPrefix("notice ") {
            guard let notice = try? JSONDecoder().decode([String: String].self, from: Data(message.dropFirst(7).utf8)),
                  let id = notice["id"], UUID(uuidString: id) != nil, let state = notice["state"] else { return }
            handleNotice(id: id, state: state, title: notice["title"] ?? "")
        } else if message == "deepseek-key-updated" {
            credentialAcknowledgement?()
            credentialAcknowledgement = nil
        } else if webView == nil {
            loadInterface(message)
        }
    }

    private func handleNotice(id: String, state: String, title: String) {
        let center = UNUserNotificationCenter.current()
        if state == "start" && !requestedNotifications {
            requestedNotifications = true
            center.requestAuthorization(options: [.alert]) { _, _ in }
        }
        center.removeDeliveredNotifications(withIdentifiers: [id])
        center.removePendingNotificationRequests(withIdentifiers: [id])
        let messages = ["permission": say("正在等待权限确认", "Waiting for your approval"), "complete": say("已完成回复", "The reply is ready"), "failed": say("回复出错", "The reply ran into an error"),
                        "delegations": say("已连续自动续到上限，下派结果在等你处理", "Results are waiting for you; they are no longer passed on automatically")]
        guard !quitting, let message = messages[state],
              !NSApp.isActive || !window.isKeyWindow || window.isMiniaturized else { return }
        let content = UNMutableNotificationContent()
        content.title = ["新会话": say("新会话", "New conversation"), "会话": say("会话", "Conversation"), "下派": say("下派", "Delegate")][title] ?? title
        content.body = message
        center.add(UNNotificationRequest(identifier: id, content: content, trigger: nil)) { error in
            if let error { NSLog(say("\(Variant.name) 通知未送达：%@", "\(Variant.name) notification not delivered: %@"), error.localizedDescription) }
        }
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification,
                                             withCompletionHandler completion: @escaping (UNNotificationPresentationOptions) -> Void) {
        Task { @MainActor in
            completion(NSApp.isActive && self.window.isKeyWindow ? [] : [.banner, .list])
        }
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
                                             withCompletionHandler completion: @escaping () -> Void) {
        let id = response.notification.request.identifier
        guard response.actionIdentifier == UNNotificationDefaultActionIdentifier, UUID(uuidString: id) != nil else { completion(); return }
        Task { @MainActor in
            NSApp.activate(ignoringOtherApps: true)
            self.window.makeKeyAndOrderFront(nil)
            self.webView?.callAsyncJavaScript("window.dispatchEvent(new CustomEvent('rymoux:notice', {detail: id}))",
                arguments: ["id": id], in: nil, in: .page, completionHandler: nil)
            completion()
        }
    }

    private var pendingMessage: [String]?
    func application(_ application: NSApplication, open urls: [URL]) {
        guard let url = urls.last, url.scheme == Variant.scheme, url.host == "message",
              url.pathComponents.count == 3, url.query == nil, url.fragment == nil,
              let session = UUID(uuidString: url.pathComponents[1]),
              let message = UUID(uuidString: url.pathComponents[2]) else { return }
        pendingMessage = [session.uuidString.lowercased(), message.uuidString.lowercased()]
        application.activate(ignoringOtherApps: true)
        window?.makeKeyAndOrderFront(nil)
        if webView?.isLoading == false { openPendingMessage() }
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { openPendingMessage() }

    private func openPendingMessage() {
        guard let ids = pendingMessage, let view = webView, view.url?.host == origin.host,
              view.url?.port == origin.port else { return }
        pendingMessage = nil
        view.callAsyncJavaScript("window.rymouxSource = ids; window.dispatchEvent(new Event('rymoux:source'))",
            arguments: ["ids": ids], in: nil, in: .page, completionHandler: nil)
    }

    private func loadInterface(_ line: String) {
        let prefix = "rymoux \(origin.absoluteString)?token="
        guard backend.isRunning, line.hasPrefix(prefix),
              line.dropFirst(prefix.count).wholeMatch(of: /[0-9a-f]{64}/) != nil,
              let url = URL(string: String(line.dropFirst("rymoux ".count))) else {
            showStatus(say("未能验证 rymoux 本地服务的启动地址。", "The address of Rymoux’s local service could not be verified."))
            return
        }
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .default()
        configuration.userContentController.addUserScript(WKUserScript(source: "document.documentElement.dataset.desktop = 'macos'",
            injectionTime: .atDocumentEnd, forMainFrameOnly: true))
        configuration.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: workspaceMessage)
        configuration.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: credentialMessage)
        configuration.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: companionMessage)
        configuration.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "dragHeader")
        configuration.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "droppedFiles")
        configuration.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "language")
        configuration.userContentController.addUserScript(WKUserScript(source: """
            document.addEventListener("mousedown", event => {
                if (!event.isTrusted || event.button !== 0 || event.ctrlKey) return;
                const node = event.target;
                if (!node.closest(".sidebar-top, .pane-header") ||
                    node.closest("button, a, input, select, textarea, [role=tab], [role=button], [contenteditable]")) return;
                event.preventDefault();
                window.webkit.messageHandlers.dragHeader.postMessage(null);
            }, true);
            """, injectionTime: .atDocumentEnd, forMainFrameOnly: true))
        let view = PageView(frame: .zero, configuration: configuration)
        view.navigationDelegate = self
        view.uiDelegate = self
        view.pageZoom = UserDefaults.standard.object(forKey: "pageZoom") as? Double ?? 1
        webView = view
        window.contentView = view
        view.load(URLRequest(url: url))
    }

    private func showStatus(_ message: String) {
        let container = NSView()
        let label = NSTextField(wrappingLabelWithString: message)
        label.alignment = .center
        label.translatesAutoresizingMaskIntoConstraints = false
        container.addSubview(label)
        NSLayoutConstraint.activate([
            label.centerXAnchor.constraint(equalTo: container.centerXAnchor),
            label.centerYAnchor.constraint(equalTo: container.centerYAnchor),
            label.widthAnchor.constraint(lessThanOrEqualTo: container.widthAnchor, constant: -48),
        ])
        window.contentView = container
        webView?.configuration.userContentController.removeAllScriptMessageHandlers(from: .page)
        webView = nil
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
    func applicationDockMenu(_ sender: NSApplication) -> NSMenu? { companion.dockMenu() }

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        companion.close()
        guard backend.isRunning else { return .terminateNow }
        quitting = true
        window.contentView = nil
        webView?.configuration.userContentController.removeAllScriptMessageHandlers(from: .page)
        webView = nil
        try? lifetime.fileHandleForWriting.close()
        return .terminateLater
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url else { return decisionHandler(.cancel) }
        let local = url.scheme == origin.scheme && url.host == origin.host && url.port == origin.port
        if action.shouldPerformDownload && (local || url.absoluteString.hasPrefix("blob:\(origin.absoluteString)")) {
            return decisionHandler(.download)
        }
        if local { return decisionHandler(.allow) }
        if action.navigationType == .linkActivated, ["http", "https", "mailto"].contains(url.scheme ?? "") {
            NSWorkspace.shared.open(url)
        }
        decisionHandler(.cancel)
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = self
    }

    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String,
                  completionHandler: @escaping (URL?) -> Void) {
        let panel = NSSavePanel()
        let suffix = URL(fileURLWithPath: suggestedFilename).pathExtension.lowercased()
        if response.mimeType == "application/zip", ["md", "tex"].contains(suffix) {
            panel.nameFieldStringValue = String(suggestedFilename.dropLast(suffix.count)) + "zip"
        } else {
            panel.nameFieldStringValue = suggestedFilename
        }
        panel.beginSheetModal(for: window) { completionHandler($0 == .OK ? panel.url : nil) }
    }

    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.canChooseDirectories = parameters.allowsDirectories
        panel.beginSheetModal(for: window) { completionHandler($0 == .OK ? panel.urls : nil) }
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping (Any?, String?) -> Void) {
        let sender = message.frameInfo.securityOrigin
        guard message.frameInfo.isMainFrame, message.webView === webView,
              sender.protocol == origin.scheme, sender.host == origin.host, sender.port == origin.port else {
            return replyHandler(nil, "此页面无法访问 rymoux 本地设置。")
        }
        if message.name == "dragHeader" {
            replyHandler(nil, nil)
            window.dragHeader()
            return
        }
        if message.name == "language" {
            if let language = message.body as? String, Language.set(language) { buildMenus() }
            return replyHandler(nil, nil)
        }
        if message.name == "droppedFiles" { return replyHandler(webView?.dropped ?? [], nil) }
        if message.name == credentialMessage {
            return handleDeepSeekKey(message.body, reply: replyHandler)
        }
        if message.name == companionMessage {
            if let visible = message.body as? Bool { companion.visible = visible }
            return replyHandler(companion.visible, nil)
        }
        guard let current = message.body as? String, current.isEmpty || current.hasPrefix("/") else {
            return replyHandler(nil, "无效的工作目录。")
        }
        guard window.attachedSheet == nil else { return replyHandler(NSNull(), nil) }
        let panel = NSOpenPanel()
        panel.message = say("选择或新建工作文件夹", "Choose or create a working folder")
        panel.prompt = say("选择文件夹", "Choose folder")
        panel.canChooseDirectories = true
        panel.canChooseFiles = false
        panel.canCreateDirectories = true
        if !current.isEmpty { panel.directoryURL = URL(fileURLWithPath: current, isDirectory: true) }
        panel.beginSheetModal(for: window) { result in
            if result == .OK, let url = panel.url { replyHandler(url.path, nil) }
            else { replyHandler(NSNull(), nil) }
        }
    }

    private func handleDeepSeekKey(_ message: Any, reply: @escaping (Any?, String?) -> Void) {
        do {
            if message as? String == "status" { return reply(try DeepSeekKeychain.hasEntry(), nil) }
            guard backend.isRunning, credentialAcknowledgement == nil else {
                return reply(nil, "本地服务无法接收密钥更新。")
            }
            if message as? String == "unlock" {
                if deepSeekUnlocked { return reply(true, nil) }
                do { try sendBackendKey(try DeepSeekKeychain.load()) }
                catch { return reply(nil, "无法读取钥匙串。请授权后重试 DeepSeek。") }
                credentialAcknowledgement = { [weak self] in self?.deepSeekUnlocked = true; reply(true, nil) }
                return
            }
            let value = (message as? [String: Any])?["key"]
            let key = value as? String
            guard value is NSNull || (key.map { !$0.isEmpty && $0.utf8.count <= 4096 && $0.utf8.allSatisfy { (33...126).contains($0) } } ?? false) else {
                return reply(nil, "密钥不能包含空格或换行。")
            }
            try DeepSeekKeychain.save(key)
            try sendBackendKey(key)
            credentialAcknowledgement = { [weak self] in self?.deepSeekUnlocked = true; reply(key != nil, nil) }
        } catch { reply(nil, error.localizedDescription) }
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let alert = NSAlert()
        alert.messageText = message
        alert.addButton(withTitle: say("确认", "Confirm"))
        alert.addButton(withTitle: say("取消", "Cancel"))
        alert.beginSheetModal(for: window) { completionHandler($0 == .alertFirstButtonReturn) }
    }

    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (String?) -> Void) {
        let alert = NSAlert()
        let input = NSTextField(string: defaultText ?? "")
        input.frame = NSRect(x: 0, y: 0, width: 280, height: 24)
        alert.messageText = prompt
        alert.accessoryView = input
        alert.window.initialFirstResponder = input
        alert.addButton(withTitle: say("确定", "OK"))
        alert.addButton(withTitle: say("取消", "Cancel"))
        alert.beginSheetModal(for: window) { completionHandler($0 == .alertFirstButtonReturn ? input.stringValue : nil) }
    }
}
