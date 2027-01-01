import AppKit
import ApplicationServices

/// A text field as far as dictation needs it: another program's, or a stand-in in a test.
@MainActor protocol TextField {
    /// All of its text, and what is marked in it, in UTF-16 units; nil where the program does not say.
    var text: String? { get }
    var marked: NSRange? { get }
    func mark(_ range: NSRange) -> Bool
    /// Puts text in the place of what is marked, or where the caret is; "" takes away what is marked.
    func paste(_ text: String) async -> Bool
}

/// Where a text that was put into the field stands now: right before the caret, or else wherever it is, if only once. nil
/// when it is no longer there as it was: the user has changed it, and it is theirs.
func place(of inserted: String, in text: String, caret: Int?) -> NSRange? {
    let all = text as NSString, length = (inserted as NSString).length
    guard length > 0 else { return nil }
    if let caret, caret >= length, caret <= all.length {
        let before = NSRange(location: caret - length, length: length)
        if all.substring(with: before) == inserted { return before }
    }
    let first = all.range(of: inserted)
    guard first.location != NSNotFound, all.range(of: inserted, options: .backwards) == first else { return nil }
    return first
}

/// Waits for the program: what is asked of it happens a moment later, in some (Chromium, Electron) after several.
@MainActor private func settled(_ field: TextField, _ done: (TextField) -> Bool) async -> Bool {
    for _ in 0..<24 {
        if done(field) { return true }
        try? await Task.sleep(nanoseconds: 50_000_000)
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
    /// Where it was before it was taken away, and the rest of the field then.
    private var gap: (at: Int, rest: String)?

    init(in field: TextField, marked: String) { self.field = field; text = marked }

    /// Puts more where the caret is. Says whether it could go in.
    func add(_ more: String) async -> Bool {
        let before = field.text as NSString?, marked = field.marked
        guard await field.paste(more) else { return false }
        guard let before, let marked, NSMaxRange(marked) <= before.length else { text += more; return true }
        _ = await settled(field) { $0.text != before as String }
        text += between(before, marked, now: field.text) ?? more
        return true
    }

    /// Exchanges all of it for another text ("": takes it away). Only what is certainly still that text is touched. Says
    /// whether it happened.
    func exchange(for new: String) async -> Bool {
        if let gap {
            let caret = NSRange(location: gap.at, length: 0)
            guard field.text == gap.rest, field.mark(caret), await settled(field, { $0.marked == caret }) else { return false }
            self.gap = nil
            return await add(new)
        }
        guard let whole = field.text, let marked = field.marked else { return false }
        let before = whole as NSString, already = marked.length > 0 && before.length >= NSMaxRange(marked) && before.substring(with: marked) == text
        guard let range = already ? marked : place(of: text, in: whole, caret: NSMaxRange(marked)) else { return false }
        var happened = false
        if field.mark(range), await settled(field, { $0.marked == range }), await field.paste(new) {
            happened = new == text
            if !happened { happened = await settled(field) { $0.text != whole } }
        }
        guard happened else {
            // Not left marked: the next key would take its place.
            if !already { _ = field.mark(marked) }
            return false
        }
        text = between(before, range, now: field.text) ?? new
        if text.isEmpty, let rest = field.text { gap = (range.location, rest) }
        return true
    }
}

/// The field with the keyboard in the program in front, through the system's accessibility interface. Nothing else of
/// that program is read.
@MainActor final class OtherField: TextField {
    let program: NSRunningApplication
    private let element: AXUIElement?

    /// nil where nothing may be written: no program in front, or a password field.
    static func current() async -> OtherField? {
        guard let program = NSWorkspace.shared.frontmostApplication, program != .current else { return nil }
        let application = AXUIElementCreateApplication(program.processIdentifier)
        AXUIElementSetMessagingTimeout(application, 1)
        // Electron says nothing of its page until it is asked to, and then takes a moment. Others do not know the word.
        let asked = AXUIElementSetAttributeValue(application, "AXManualAccessibility" as CFString, kCFBooleanTrue) == .success
        var focused = value(kAXFocusedUIElementAttribute, of: application).map { $0 as! AXUIElement }
        for _ in 0..<12 where asked && focused.flatMap({ value(kAXSelectedTextRangeAttribute, of: $0) }) == nil {
            try? await Task.sleep(nanoseconds: 50_000_000)
            focused = value(kAXFocusedUIElementAttribute, of: application).map { $0 as! AXUIElement }
        }
        if let focused, value(kAXSubroleAttribute, of: focused) as? String == kAXSecureTextFieldSubrole { return nil }
        return OtherField(program: program, element: focused)
    }

    private init(program: NSRunningApplication, element: AXUIElement?) { self.program = program; self.element = element }

    private static func value(_ name: String, of element: AXUIElement) -> CFTypeRef? {
        var result: CFTypeRef?
        return AXUIElementCopyAttributeValue(element, name as CFString, &result) == .success ? result : nil
    }

    /// Whether text can go in here. Programs that say nothing about their fields get the benefit of the doubt.
    var writable: Bool {
        guard let element, let role = Self.value(kAXRoleAttribute, of: element) as? String else { return true }
        if [kAXTextFieldRole, kAXTextAreaRole, kAXComboBoxRole].contains(role) { return true }
        var settable = DarwinBoolean(false)
        return AXUIElementIsAttributeSettable(element, kAXValueAttribute as CFString, &settable) == .success && settable.boolValue
    }
    var selection: String? {
        guard let element, let text = Self.value(kAXSelectedTextAttribute, of: element) as? String, !text.isEmpty else { return nil }
        return text
    }
    var text: String? { element.flatMap { Self.value(kAXValueAttribute, of: $0) as? String } }
    var marked: NSRange? {
        guard let element, let value = Self.value(kAXSelectedTextRangeAttribute, of: element) else { return nil }
        var range = CFRange()
        return AXValueGetValue(value as! AXValue, .cfRange, &range) ? NSRange(location: range.location, length: range.length) : nil
    }
    func mark(_ range: NSRange) -> Bool {
        var range = CFRange(location: range.location, length: range.length)
        guard let element, let value = AXValueCreate(.cfRange, &range) else { return false }
        return AXUIElementSetAttributeValue(element, kAXSelectedTextRangeAttribute as CFString, value) == .success
    }

    private func press(_ key: CGKeyCode, _ flags: CGEventFlags = []) {
        for down in [true, false] {
            let event = CGEvent(keyboardEventSource: CGEventSource(stateID: .privateState), virtualKey: key, keyDown: down)
            event?.flags = flags
            event?.post(tap: .cgSessionEventTap)
        }
    }

    /// As the user would paste it, which every program takes. What was on the clipboard comes back.
    func paste(_ text: String) async -> Bool {
        guard NSWorkspace.shared.frontmostApplication == program else { return false }
        if text.isEmpty { press(CGKeyCode(51)); return true }
        let board = NSPasteboard.general
        let kept = board.pasteboardItems?.map { item -> NSPasteboardItem in
            let copy = NSPasteboardItem()
            for type in item.types { if let data = item.data(forType: type) { copy.setData(data, forType: type) } }
            return copy
        } ?? []
        board.clearContents()
        let item = NSPasteboardItem()
        item.setString(text, forType: .string)
        // Clipboard histories leave it out.
        item.setString("", forType: NSPasteboard.PasteboardType("org.nspasteboard.TransientType"))
        board.writeObjects([item])
        let mine = board.changeCount
        press(CGKeyCode(9), .maskCommand)
        // The program reads the clipboard when it gets to the key. Whatever the user copied meanwhile stays.
        try? await Task.sleep(nanoseconds: 300_000_000)
        if board.changeCount == mine { board.clearContents(); if !kept.isEmpty { board.writeObjects(kept) } }
        return true
    }
}
