import AppKit

/// The right ⌥, pressed and let go by itself: one key beside the space bar turns the microphone on and off. Watched here and
/// not in the page, which may see the keys of a shortcut in another order and never hears of the ones a menu takes.
@MainActor final class RightOption {
    private var pressed: (at: TimeInterval, keys: UInt32)?
    private var monitor: Any?

    /// `elsewhere`: while another program is in front, which takes the system's permission; otherwise in this one.
    init(elsewhere: Bool = false, _ act: @escaping () -> Void) {
        let others: NSEvent.EventTypeMask = [.keyDown, .leftMouseDown, .rightMouseDown, .otherMouseDown]
        let watched = others.union(.flagsChanged)
        let see: (NSEvent) -> Void = { [weak self] event in if self?.alone(event) == true { act() } }
        monitor = elsewhere ? NSEvent.addGlobalMonitorForEvents(matching: watched, handler: see)
            : NSEvent.addLocalMonitorForEvents(matching: watched) { see($0); return $0 }
    }
    func stop() {
        if let monitor { NSEvent.removeMonitor(monitor) }
        monitor = nil
    }

    /// Whether the key has just been let go, after a moment in which nothing else was pressed.
    private func alone(_ event: NSEvent) -> Bool {
        defer { if event.type != .flagsChanged || event.keyCode != 61 { pressed = nil } }
        guard event.type == .flagsChanged, event.keyCode == 61 else { return false }
        // Keys that the system keeps to itself (⌥ ⌘ Space) never come here, but they are counted.
        let keys = CGEventSource.counterForEventType(.hidSystemState, eventType: .keyDown)
        if event.modifierFlags.intersection([.command, .shift, .option, .control]) == .option {
            pressed = (event.timestamp, keys)
            return false
        }
        defer { pressed = nil }
        guard let pressed else { return false }
        return event.timestamp - pressed.at < 0.5 && pressed.keys == keys
    }
}
