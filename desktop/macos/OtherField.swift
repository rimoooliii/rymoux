import AppKit
import ApplicationServices

/// A text field as far as dictation needs it: another program's, or a stand-in in a test. Each question costs that
/// program some time, and a busy one a lot: none is asked while the user is speaking.
@MainActor protocol TextField {
    /// All of its text, and what is marked in it, in UTF-16 units; nil where the program does not say.
    func read() async -> (text: String?, marked: NSRange?)
    func mark(_ range: NSRange) async -> Bool
    /// Puts text in the place of what is marked, or where the caret is; "" takes away what is marked. Does not wait for it.
    func paste(_ text: String) async -> Bool
}

/// Where a text that was put into the field stands now: right before the caret, or else wherever it is, if only once. nil
/// when it is no longer there as it was: the user has changed it, and it is theirs. `start`: where it began; what stands
/// from there to the caret is it too if only signs and spaces differ, which programs may set in their own way.
func place(of inserted: String, in text: String, caret: Int?, start: Int? = nil) -> NSRange? {
    let all = text as NSString, length = (inserted as NSString).length
    guard length > 0 else { return nil }
    if let caret, caret >= length, caret <= all.length {
        let before = NSRange(location: caret - length, length: length)
        if all.substring(with: before) == inserted { return before }
    }
    let first = all.range(of: inserted)
    if first.location != NSNotFound { return all.range(of: inserted, options: .backwards) == first ? first : nil }
    guard let start, let caret, start < caret, caret <= all.length else { return nil }
    let since = NSRange(location: start, length: caret - start), words: (String) -> String = { String($0.filter { $0.isLetter || $0.isNumber }) }
    return !words(inserted).isEmpty && words(all.substring(with: since)) == words(inserted) ? since : nil
}

/// Waits for the program: what is asked of it happens a moment later, in some (Chromium, Electron) after several.
@MainActor private func settled(_ field: TextField, _ done: (String?, NSRange?) -> Bool) async -> Bool {
    for pause in [0, 30, 50, 80, 120, 180, 250, 300, 300] as [UInt64] {
        if pause > 0 { try? await Task.sleep(nanoseconds: pause * 1_000_000) }
        let now = await field.read()
        if done(now.text, now.marked) { return true }
    }
    return false
}

/// What stands between the same beginning and end as before. Programs may put a text in their own way: a list of lines
/// becomes a list, a quotation mark a curly one.
private func between(_ before: NSString, _ range: NSRange, now: String?) -> String? {
    guard let now else { return nil }
    let head = before.substring(to: range.location), tail = before.substring(from: NSMaxRange(range))
    let length = (now as NSString).length - (head as NSString).length - (tail as NSString).length
    guard length >= 0, now.hasPrefix(head), now.hasSuffix(tail) else { return nil }
    return (now as NSString).substring(with: NSRange(location: range.location, length: length))
}

/// What dictation has put into a field, or found marked there, as it stands there now.
@MainActor final class Written {
    private let field: TextField
    private(set) var text: String
    private var start: Int?
    /// Where it was before it was taken away, and the rest of the field then.
    private var gap: (at: Int, rest: String)?

    /// `start`: where the caret is as it begins.
    init(in field: TextField, marked: String, start: Int?) { self.field = field; text = marked; self.start = start }

    /// Puts more where the caret is. Says whether it could go in.
    func add(_ more: String) async -> Bool {
        guard await field.paste(more) else { return false }
        text += more
        return true
    }

    /// Exchanges all of it for another text ("": takes it away). Only what is certainly still that text is touched. Says
    /// whether it happened.
    func exchange(for new: String) async -> Bool {
        let now = await field.read()
        guard let whole = now.text, let marked = now.marked else { return false }
        if let gap {
            let caret = NSRange(location: gap.at, length: 0)
            guard whole == gap.rest, await field.mark(caret), await settled(field, { $1 == caret }), await field.paste(new) else { return false }
            self.gap = nil
            text = new; start = gap.at
            return await settled(field) { text, _ in text != whole }
        }
        let before = whole as NSString, already = marked.length > 0 && before.length >= NSMaxRange(marked) && before.substring(with: marked) == text
        guard let range = already ? marked : place(of: text, in: whole, caret: NSMaxRange(marked), start: start) else { return false }
        var ready = already, after: String?
        if !ready, await field.mark(range) { ready = await settled(field) { $1 == range } }
        if ready, await field.paste(new) {
            if new == before.substring(with: range) { after = whole }
            else if !(await settled(field) { text, _ in after = text; return text != whole }) { after = nil }
        }
        guard let after else {
            // Not left marked: the next key would take its place.
            if !already { _ = await field.mark(marked) }
            return false
        }
        text = between(before, range, now: after) ?? new
        start = range.location
        if text.isEmpty { gap = (range.location, after) }
        return true
    }
}

/// The field with the keyboard in the program in front, through the system's accessibility interface. Nothing else of
/// that program is read.
@MainActor final class OtherField: TextField {
    let program: NSRunningApplication
    /// Whether text can go in here, what is marked, and where the caret is, as it was when the key was pressed.
    let writable: Bool, selection: String?, at: NSRange?
    private let element: AXUIElement?

    /// Questions to another program wait for its answer: beside Rymoux's own work, and not for long.
    private nonisolated static let line = DispatchQueue(label: "local.rymoux.field", qos: .userInteractive)
    private nonisolated static func aside<Answer>(_ ask: @escaping () -> Answer) async -> Answer {
        await withCheckedContinuation { done in line.async { done.resume(returning: ask()) } }
    }
    private nonisolated static func value(_ name: String, of element: AXUIElement) -> CFTypeRef? {
        var result: CFTypeRef?
        return AXUIElementCopyAttributeValue(element, name as CFString, &result) == .success ? result : nil
    }
    private nonisolated static func range(of element: AXUIElement) -> NSRange? {
        guard let value = value(kAXSelectedTextRangeAttribute, of: element) else { return nil }
        var range = CFRange()
        return AXValueGetValue(value as! AXValue, .cfRange, &range) ? NSRange(location: range.location, length: range.length) : nil
    }
    private nonisolated static func focus(of application: AXUIElement) -> AXUIElement? {
        let element = value(kAXFocusedUIElementAttribute, of: application).map { $0 as! AXUIElement }
        if let element { AXUIElementSetMessagingTimeout(element, 0.5) }
        return element
    }
    /// The Electron programs that were asked to speak of their pages: once is enough, and it costs them a lot.
    private static var asked = Set<pid_t>()

    /// nil where nothing may be written: no program in front, or a password field.
    static func current() async -> OtherField? {
        guard let program = NSWorkspace.shared.frontmostApplication, program != .current else { return nil }
        let application = AXUIElementCreateApplication(program.processIdentifier)
        AXUIElementSetMessagingTimeout(application, 0.5)
        var focused = await aside { focus(of: application) }
        // Electron says nothing of its page until it is asked to, and then takes a moment. Others do not know the word.
        if focused == nil, asked.insert(program.processIdentifier).inserted,
           await aside({ AXUIElementSetAttributeValue(application, "AXManualAccessibility" as CFString, kCFBooleanTrue) == .success }) {
            for _ in 0..<8 where focused == nil {
                try? await Task.sleep(nanoseconds: 60_000_000)
                focused = await aside { focus(of: application) }
            }
        }
        guard let element = focused else { return OtherField(program: program, element: nil, writable: true, selection: nil, at: nil) }
        let found = await aside { () -> (secret: Bool, writable: Bool, selection: String?, at: NSRange?) in
            if value(kAXSubroleAttribute, of: element) as? String == kAXSecureTextFieldSubrole { return (true, false, nil, nil) }
            let at = range(of: element), marked = at?.length == 0 ? nil : value(kAXSelectedTextAttribute, of: element) as? String
            var writable = true
            // Programs that say nothing about their fields get the benefit of the doubt.
            if let role = value(kAXRoleAttribute, of: element) as? String, ![kAXTextFieldRole, kAXTextAreaRole, kAXComboBoxRole].contains(role) {
                var settable = DarwinBoolean(false)
                writable = AXUIElementIsAttributeSettable(element, kAXValueAttribute as CFString, &settable) == .success && settable.boolValue
            }
            return (false, writable, marked?.isEmpty == false ? marked : nil, at)
        }
        return found.secret ? nil : OtherField(program: program, element: element, writable: found.writable, selection: found.selection, at: found.at)
    }

    private init(program: NSRunningApplication, element: AXUIElement?, writable: Bool, selection: String?, at: NSRange?) {
        self.program = program; self.element = element; self.writable = writable; self.selection = selection; self.at = at
    }

    func read() async -> (text: String?, marked: NSRange?) {
        guard let element else { return (nil, nil) }
        return await Self.aside { (Self.value(kAXValueAttribute, of: element) as? String, Self.range(of: element)) }
    }
    func mark(_ range: NSRange) async -> Bool {
        var range = CFRange(location: range.location, length: range.length)
        guard let element, let value = AXValueCreate(.cfRange, &range) else { return false }
        return await Self.aside { AXUIElementSetAttributeValue(element, kAXSelectedTextRangeAttribute as CFString, value) == .success }
    }

    private func press(_ key: CGKeyCode, _ flags: CGEventFlags = []) {
        for down in [true, false] {
            let event = CGEvent(keyboardEventSource: CGEventSource(stateID: .privateState), virtualKey: key, keyDown: down)
            event?.flags = flags
            event?.post(tap: .cgSessionEventTap)
        }
    }

    /// As the user would paste it, which every program takes.
    func paste(_ text: String) async -> Bool {
        guard NSWorkspace.shared.frontmostApplication == program else { return false }
        if text.isEmpty { press(CGKeyCode(51)); return true }
        await Borrowed.clipboard.put(text)
        press(CGKeyCode(9), .maskCommand)
        return true
    }
}

/// The clipboard, borrowed to paste with. What the user had on it comes back a little later: a busy program reads it only
/// when it gets to the key.
@MainActor private final class Borrowed {
    static let clipboard = Borrowed()
    private let board = NSPasteboard.general
    private var kept: [NSPasteboardItem]?
    private var mine = -1, last = Date.distantPast
    private var back: Task<Void, Never>?

    func put(_ text: String) async {
        // The one before must have been read.
        let wait = 0.2 + last.timeIntervalSinceNow
        if wait > 0 { try? await Task.sleep(nanoseconds: UInt64(wait * 1_000_000_000)) }
        back?.cancel()
        if kept == nil || board.changeCount != mine {
            kept = board.pasteboardItems?.map { item -> NSPasteboardItem in
                let copy = NSPasteboardItem()
                for type in item.types { if let data = item.data(forType: type) { copy.setData(data, forType: type) } }
                return copy
            } ?? []
        }
        let item = NSPasteboardItem()
        item.setString(text, forType: .string)
        // Clipboard histories leave it out.
        item.setString("", forType: NSPasteboard.PasteboardType("org.nspasteboard.TransientType"))
        board.clearContents()
        board.writeObjects([item])
        mine = board.changeCount; last = Date()
        back = Task { [self] in
            try? await Task.sleep(nanoseconds: 1_200_000_000)
            guard !Task.isCancelled else { return }
            // Whatever the user copied meanwhile stays.
            if board.changeCount == mine { board.clearContents(); if let kept, !kept.isEmpty { board.writeObjects(kept) } }
            kept = nil
        }
    }
}
