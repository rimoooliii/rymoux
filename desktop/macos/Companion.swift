import AppKit
import WebKit

// The panel never becomes the keyboard target, even when Mya is dragged.
private final class MyaPanel: NSPanel {
    override var canBecomeKey: Bool { false }
    override var canBecomeMain: Bool { false }
}

@MainActor
final class Companion: NSObject, WKNavigationDelegate {
    private let defaults = UserDefaults.standard
    private let frameName = "MyaPanel"
    private var menu = NSMenu(title: "Mya")
    private var sizes: [(String, Double)] { [(say("小", "Small"), 286.0), (say("中", "Medium"), 396.0), (say("大", "Large"), 528.0)] }
    private var panel: NSPanel?
    private var page: WKWebView?
    private var activity = "idle"
    private var resultDate: Date?
    private var ready = false
    private var showItem: NSMenuItem?
    var visibilityChanged: ((Bool) -> Void)?

    var visible: Bool {
        get { defaults.bool(forKey: "MyaVisible") }
        set {
            defaults.set(newValue, forKey: "MyaVisible")
            apply()
            visibilityChanged?(newValue)
        }
    }

    /// Adds Mya's part of the View menu: at launch, and to the new menus when the language changes.
    func install(in view: NSMenu) {
        defaults.register(defaults: ["MyaVisible":true, "MyaFloating":true, "MyaPassThrough":false])
        // A new one each time: a menu can hang under one item only, and the menu bar being replaced still holds the last.
        menu = NSMenu(title: "Mya")
        view.addItem(.separator())
        let show = view.addItem(withTitle: say("显示 Mya", "Show Mya"), action: #selector(toggleVisible), keyEquivalent: "m")
        show.keyEquivalentModifierMask = [.command, .shift]
        show.target = self
        showItem = show
        view.addItem(withTitle: say("Mya 选项", "Mya options"), action: nil, keyEquivalent: "").submenu = menu
        for (title, key) in [(say("窗口置顶", "Keep in front"), "MyaFloating"), (say("鼠标穿透", "Let clicks through"), "MyaPassThrough")] {
            let item = menu.addItem(withTitle: title, action: #selector(toggle(_:)), keyEquivalent: "")
            item.target = self
            item.representedObject = key
        }
        menu.addItem(.separator())
        addSizes(to: menu)
        // Mya herself stays as she is while only the words change.
        if panel == nil { apply() } else { markMenu() }
    }

    private func addSizes(to target: NSMenu) {
        for (title, size) in sizes {
            let item = target.addItem(withTitle: title, action: #selector(resize(_:)), keyEquivalent: "")
            item.target = self
            item.tag = Int(size)
            item.state = abs((panel?.frame.height ?? 0) - size) < 1 ? .on : .off
        }
        for (title, factor) in [(say("放大", "Larger"), 1.15), (say("缩小", "Smaller"), 1/1.15)] as [(String, Double)] {
            let item = target.addItem(withTitle: title, action: #selector(step(_:)), keyEquivalent: "")
            item.target = self
            item.representedObject = factor
        }
        let reset = target.addItem(withTitle: say("移回右下角", "Back to the lower right"), action: #selector(recenter), keyEquivalent: "")
        reset.target = self
    }

    // Right-click on Mya. Pass-through is left to the menu bar: once on,
    // Mya no longer receives the click that would turn it off.
    func contextMenu() -> NSMenu {
        let context = NSMenu(title: "Mya")
        let open = context.addItem(withTitle: say("打开 \(Variant.name)", "Open \(Variant.name)"), action: #selector(openApp), keyEquivalent: "")
        open.target = self
        context.addItem(.separator())
        let size = NSMenu(title: say("大小", "Size"))
        addSizes(to: size)
        context.addItem(withTitle: say("大小", "Size"), action: nil, keyEquivalent: "").submenu = size
        let floating = context.addItem(withTitle: say("窗口置顶", "Keep in front"), action: #selector(toggle(_:)), keyEquivalent: "")
        floating.target = self
        floating.representedObject = "MyaFloating"
        floating.state = defaults.bool(forKey: "MyaFloating") ? .on : .off
        context.addItem(.separator())
        let hide = context.addItem(withTitle: say("隐藏 Mya", "Hide Mya"), action: #selector(toggleVisible), keyEquivalent: "")
        hide.target = self
        return context
    }

    func dockMenu() -> NSMenu {
        let dock = NSMenu()
        let item = dock.addItem(withTitle: say("显示 Mya", "Show Mya"), action: #selector(toggleVisible), keyEquivalent: "")
        item.target = self
        item.state = visible ? .on : .off
        return dock
    }

    @objc private func toggleVisible() { visible.toggle() }

    @objc private func openApp() {
        NSApp.activate(ignoringOtherApps: true)
        NSApp.windows.first { $0.canBecomeMain }?.makeKeyAndOrderFront(nil)
    }

    @objc private func toggle(_ sender: NSMenuItem) {
        guard let key = sender.representedObject as? String else { return }
        defaults.set(!defaults.bool(forKey: key), forKey: key)
        apply()
    }

    private func apply() {
        if visible {
            if panel == nil { create() }
            panel?.level = defaults.bool(forKey: "MyaFloating") ? .floating : .normal
            panel?.ignoresMouseEvents = defaults.bool(forKey: "MyaPassThrough")
            panel?.orderFrontRegardless()
        } else {
            close()
        }
        markMenu()
    }

    private func markMenu() {
        showItem?.state = visible ? .on : .off
        for item in menu.items {
            if let key = item.representedObject as? String { item.state = defaults.bool(forKey: key) ? .on : .off }
            if item.action == #selector(resize(_:)) { item.state = abs((panel?.frame.height ?? 0) - CGFloat(item.tag)) < 1 ? .on : .off }
            if item.action == #selector(resize(_:)) || item.action == #selector(step(_:)) || item.action == #selector(recenter) {
                item.isHidden = panel == nil
            }
        }
    }

    private func size(_ height: CGFloat) -> NSSize {
        NSSize(width: (height*1040/1760).rounded(), height: height)
    }

    // Keep the feet where they are: scale about the bottom centre.
    func scale(to height: CGFloat) {
        guard let panel else { return }
        let limit = min(900, (panel.screen ?? NSScreen.main)?.visibleFrame.height ?? 900)
        let new = size(min(max(height, 220), limit).rounded())
        let old = panel.frame
        guard new != old.size else { return }
        let rect = NSRect(x: old.midX-new.width/2, y: old.minY, width: new.width, height: new.height)
        panel.setFrame(panel.constrainFrameRect(rect, to: panel.screen), display: true)
        panel.saveFrame(usingName: frameName)
        apply()
    }

    func scale(by factor: CGFloat) { scale(to: (panel?.frame.height ?? 0)*factor) }

    @objc private func resize(_ sender: NSMenuItem) { scale(to: CGFloat(sender.tag)) }
    @objc private func step(_ sender: NSMenuItem) { scale(by: CGFloat(sender.representedObject as? Double ?? 1)) }

    @objc private func recenter() {
        guard let panel, let screen = NSScreen.main else { return }
        let bounds = screen.visibleFrame
        panel.setFrameOrigin(NSPoint(x: bounds.maxX-panel.frame.width-18, y: bounds.minY+12))
        panel.saveFrame(usingName: frameName)
    }

    private func create() {
        let panel = MyaPanel(contentRect: NSRect(origin: .zero, size: size(396)),
                             styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        self.panel = panel
        panel.title = "Mya"
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = false
        panel.hidesOnDeactivate = false
        panel.isReleasedWhenClosed = false
        panel.isExcludedFromWindowsMenu = true
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .ignoresCycle]
        panel.acceptsMouseMovedEvents = true
        if !panel.setFrameUsingName(frameName, force: true) || panel.screen == nil { recenter() }

        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        let content = NSView(frame: NSRect(origin: .zero, size: panel.frame.size))
        let web = WKWebView(frame: content.bounds, configuration: config)
        web.underPageBackgroundColor = .clear
        web.setValue(false, forKey: "drawsBackground")
        web.navigationDelegate = self
        page = web
        let input = MyaInput(frame: content.bounds)
        input.web = web
        input.owner = self
        for child in [web, input] {
            child.autoresizingMask = [.width, .height]
            content.addSubview(child)
        }
        panel.contentView = content
        let folder = Bundle.main.resourceURL!.appendingPathComponent("companion", isDirectory: true)
        web.loadFileURL(folder.appendingPathComponent("desktop.html"), allowingReadAccessTo: folder)
    }

    func close() {
        ready = false
        page?.navigationDelegate = nil
        panel?.close()
        panel = nil
        page = nil
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        ready = true
        showActivity()
    }

    func receive(_ value: String) {
        activity = value
        resultDate = ["done","failed"].contains(value) ? Date() : nil
        showActivity()
    }

    private func showActivity() {
        guard ready else { return }
        let value = (resultDate?.timeIntervalSinceNow ?? 0) < -4.4 ? "idle" : activity
        page?.callAsyncJavaScript("window.dispatchEvent(new CustomEvent('mage-status', {detail:value}))",
                                  arguments: ["value": value], in: nil, in: .page, completionHandler: nil)
    }
}

private final class MyaInput: NSView {
    weak var web: WKWebView?
    weak var owner: Companion?
    private var start = NSPoint.zero
    private var origin = NSPoint.zero
    private var dragging = false
    private var previousX: CGFloat = 0
    private var previousTime: TimeInterval = 0

    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
    override func updateTrackingAreas() {
        super.updateTrackingAreas()
        for area in trackingAreas { removeTrackingArea(area) }
        addTrackingArea(NSTrackingArea(rect: .zero, options: [.mouseMoved,.activeAlways,.inVisibleRect], owner: self))
    }

    private func input(_ kind: String, _ x: CGFloat, _ y: CGFloat) {
        web?.callAsyncJavaScript("mageInput(kind,x,y)", arguments: ["kind":kind,"x":x,"y":y],
                                 in: nil, in: .page, completionHandler: nil)
    }
    private func point(_ kind: String, _ event: NSEvent) {
        let p = convert(event.locationInWindow, from: nil)
        input(kind, p.x/bounds.width, 1-p.y/bounds.height)
    }
    override func mouseMoved(with event: NSEvent) { point("move", event) }
    override func rightMouseDown(with event: NSEvent) {
        guard let menu = owner?.contextMenu() else { return }
        NSMenu.popUpContextMenu(menu, with: event, for: self)
    }
    override func mouseDown(with event: NSEvent) {
        if event.modifierFlags.contains(.control) { return rightMouseDown(with: event) }
        guard let window else { return }
        start = window.convertPoint(toScreen: event.locationInWindow)
        origin = window.frame.origin
        previousX = start.x
        previousTime = event.timestamp
        dragging = false
    }
    override func mouseDragged(with event: NSEvent) {
        guard let window else { return }
        let now = window.convertPoint(toScreen: event.locationInWindow)
        let dx = now.x-start.x, dy = now.y-start.y
        guard dragging || hypot(dx,dy) > 3 else { return }
        dragging = true
        window.setFrameOrigin(NSPoint(x: origin.x+dx, y: origin.y+dy))
        if event.timestamp > previousTime { input("drag", (now.x-previousX)/(event.timestamp-previousTime), 0) }
        previousTime = event.timestamp
        previousX = now.x
    }
    // Pinch, or scroll forward to enlarge. Momentum after the fingers lift
    // would keep resizing, so only direct scrolling counts.
    override func magnify(with event: NSEvent) { owner?.scale(by: 1+event.magnification) }
    override func scrollWheel(with event: NSEvent) {
        guard event.momentumPhase.isEmpty else { return }
        let forward = event.isDirectionInvertedFromDevice ? -event.scrollingDeltaY : event.scrollingDeltaY
        owner?.scale(by: exp(forward*(event.hasPreciseScrollingDeltas ? 0.004 : 0.08)))
    }
    override func mouseUp(with event: NSEvent) {
        if dragging { window?.saveFrame(usingName: "MyaPanel") }
        else { point("tap", event) }
    }
}
