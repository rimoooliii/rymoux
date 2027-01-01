import AppKit
import Carbon.HIToolbox
import WebKit

/// Dictation in other programs: the right ⌥ while Rymoux is in the background. The words go where the caret is; a small
/// window only shows that the microphone is on and, for a moment afterwards, what can be done with them. Its page
/// (float.tsx) listens and has them written down; here they are put into the other program.
@MainActor final class DictationFloat: NSObject, WKScriptMessageHandlerWithReply {
    private final class Panel: NSPanel {
        // The keyboard stays with the program that is written in.
        override var canBecomeKey: Bool { false }
        override var canBecomeMain: Bool { false }
    }
    private let key = "DictationElsewhere"
    private var panel: NSPanel?
    private var page: WKWebView?
    /// The place that is written in, what this recording has put there, and the place where the key was pressed last.
    private var field: OtherField?
    private var written: Written?
    private var next: OtherField?
    /// Listens for the key only while this is switched on and allowed.
    private var watching: RightOption?
    private var asking: Timer?
    private var escape: EventHotKeyRef?
    private var escapeHandler: EventHandlerRef?
    private var clicks: [Any] = []
    private var awake: NSObjectProtocol?
    private weak var delegate: WKUIDelegate?
    private var origin: URL?

    /// The user's choice, off until made. It works once the system allows it, too.
    var on: Bool {
        get { UserDefaults.standard.bool(forKey: key) }
        set {
            UserDefaults.standard.set(newValue, forKey: key)
            // The system shows its own window, with the way to its settings, if it is not allowed yet.
            if newValue { AXIsProcessTrustedWithOptions([kAXTrustedCheckOptionPrompt.takeUnretainedValue(): true] as CFDictionary) }
            prepare()
        }
    }
    var allowed: Bool { AXIsProcessTrusted() }

    func start(at origin: URL, delegate: WKUIDelegate) {
        self.origin = origin
        self.delegate = delegate
        prepare()
    }

    private func prepare() {
        guard on, let origin else { return close() }
        // Allowed in the system's settings, sooner or later: nothing tells when.
        asking?.invalidate()
        if allowed { if watching == nil { watching = RightOption(elsewhere: true) { [weak self] in self?.toggle() } } }
        else { asking = Timer.scheduledTimer(withTimeInterval: 2, repeats: false) { [weak self] _ in MainActor.assumeIsolated { self?.prepare() } } }
        guard panel == nil else { return }
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .default()
        configuration.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "float")
        // Put away, it must still answer the key at once: the system would otherwise send the page to sleep, and all of
        // Rymoux, which is in the background then.
        if #available(macOS 14.0, *) { configuration.preferences.inactiveSchedulingPolicy = .none }
        awake = ProcessInfo.processInfo.beginActivity(options: .userInitiatedAllowingIdleSystemSleep, reason: "Dictation in other programs")
        let web = WKWebView(frame: NSRect(x: 0, y: 0, width: 120, height: 60), configuration: configuration)
        web.uiDelegate = delegate
        web.underPageBackgroundColor = .clear
        web.setValue(false, forKey: "drawsBackground")
        let panel = Panel(contentRect: web.frame, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = false
        panel.hidesOnDeactivate = false
        panel.isReleasedWhenClosed = false
        panel.isExcludedFromWindowsMenu = true
        panel.level = .statusBar
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .ignoresCycle]
        panel.contentView = web
        self.panel = panel
        page = web
        web.load(URLRequest(url: origin.appendingPathComponent("float")))
    }

    func close() {
        listenForEscape(false)
        watchClicks(false)
        asking?.invalidate(); watching?.stop(); watching = nil
        if let awake { ProcessInfo.processInfo.endActivity(awake) }
        awake = nil
        page?.setMicrophoneCaptureState(.none)
        page?.configuration.userContentController.removeAllScriptMessageHandlers(from: .page)
        panel?.close()
        panel = nil; page = nil; field = nil; written = nil; next = nil
    }

    /// The key, pressed while another program is in front: starts, or ends what is being said.
    func toggle() {
        guard let panel else { return }
        if !panel.isVisible { open() }
        // The microphone does not wait for the other program to answer.
        tell(["do": "key"])
    }

    private func open() {
        guard let panel else { return }
        let screen = NSScreen.screens.first { $0.frame.contains(NSEvent.mouseLocation) } ?? NSScreen.main
        if let area = screen?.visibleFrame { panel.setFrameOrigin(NSPoint(x: area.midX - panel.frame.width / 2, y: area.minY + 28)) }
        panel.orderFrontRegardless()
        watchClicks(true)
    }

    /// A click anywhere but in the small window, in this program or another: the page decides whether it is done with.
    private func watchClicks(_ watch: Bool) {
        clicks.forEach(NSEvent.removeMonitor)
        clicks = []
        guard watch else { return }
        let any: NSEvent.EventTypeMask = [.leftMouseDown, .rightMouseDown, .otherMouseDown]
        let see: (NSEvent) -> Void = { [weak self] event in if let self, event.window !== self.panel { self.tell(["do": "outside"]) } }
        clicks = [NSEvent.addGlobalMonitorForEvents(matching: any, handler: see), NSEvent.addLocalMonitorForEvents(matching: any) { see($0); return $0 }].compactMap { $0 }
    }

    private func tell(_ detail: [String: Any]) {
        page?.callAsyncJavaScript("window.dispatchEvent(new CustomEvent('rymoux:float', { detail }))", arguments: ["detail": detail], in: nil, in: .page, completionHandler: nil)
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage, replyHandler: @escaping (Any?, String?) -> Void) {
        let sender = message.frameInfo.securityOrigin
        guard message.frameInfo.isMainFrame, message.webView === page, sender.host == origin?.host, sender.port == origin?.port,
              let body = message.body as? [String: Any], let action = body["do"] as? String else { return replyHandler(nil, "") }
        let text = body["text"] as? String ?? ""
        switch action {
        // A recording begins: where the caret is now is where all its words will go, once what was said before is done with.
        case "look":
            listenForEscape(true)
            Task {
                next = await OtherField.current()
                replyHandler(next.map { ["selection": $0.selection ?? NSNull(), "writable": $0.writable] as [String: Any] } ?? ["secret": true], nil)
            }
        case "begin":
            field = next
            written = next.map { Written(in: $0, marked: $0.selection ?? "", start: $0.at?.location) }
            replyHandler(nil, nil)
        case "end": listenForEscape(false); replyHandler(nil, nil)
        case "insert": Task { replyHandler(await written?.add(text) ?? false, nil) }
        case "exchange": Task {
            guard let written, NSWorkspace.shared.frontmostApplication == field?.program else { return replyHandler(false, nil) }
            replyHandler(await written.exchange(for: text), nil)
        }
        case "copy":
            NSPasteboard.general.clearContents()
            replyHandler(NSPasteboard.general.setString(text, forType: .string), nil)
        case "size":
            if let panel, let width = body["width"] as? Double, let height = body["height"] as? Double {
                let old = panel.frame
                panel.setFrame(NSRect(x: old.midX - width / 2, y: old.minY, width: width, height: height), display: true)
            }
            replyHandler(nil, nil)
        // Where the pointer is over the small window. Its page is not told when it leaves: this program is in the background.
        case "pointer":
            let at = NSEvent.mouseLocation
            replyHandler(panel?.frame.contains(at) == true ? [at.x, at.y] : nil, nil)
        case "hide": listenForEscape(false); watchClicks(false); panel?.orderOut(nil); replyHandler(nil, nil)
        default: replyHandler(nil, "")
        }
    }

    /// Esc calls it off, and only that: the program in front does not get the key meanwhile.
    private func listenForEscape(_ listen: Bool) {
        if let escape { UnregisterEventHotKey(escape); self.escape = nil }
        guard listen else { return }
        if escapeHandler == nil {
            var kind = EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
            InstallEventHandler(GetApplicationEventTarget(), { _, _, owner in
                let float = Unmanaged<DictationFloat>.fromOpaque(owner!).takeUnretainedValue()
                MainActor.assumeIsolated { float.tell(["do": "cancel"]) }
                return noErr
            }, 1, &kind, Unmanaged.passUnretained(self).toOpaque(), &escapeHandler)
        }
        RegisterEventHotKey(UInt32(kVK_Escape), 0, EventHotKeyID(signature: 0x52594D58, id: 1), GetApplicationEventTarget(), 0, &escape)
    }
}
