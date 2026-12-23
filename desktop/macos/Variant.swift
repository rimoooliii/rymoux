import Foundation

/// What sets one build of Rymoux apart from another, read from Info.plist. The keys are written only by
/// scripts/build-macos.sh for a variant (Rymoux Demo); without them these are the values of Rymoux itself.
enum Variant {
    static let name = value("CFBundleDisplayName") ?? "Rymoux"
    static let scheme = value("RymouxURLScheme") ?? "rymoux"
    static let port = value("RymouxPort") ?? "4317"
    /// The data folder's name in the home folder.
    static let dataFolder = value("RymouxDataFolder") ?? ".local-ai-client"
    static let keychainService = value("RymouxKeychainService") ?? "local.rymoux.desktop.deepseek"
    /// The tag and commit the build was made from; shown only in the exported diagnostics.
    static let base = value("RymouxBase") ?? ""
    static let readsLoginPath = value("RymouxLoginPath") == "true"
    /// Where users write to the author; a build without it shows no contact.
    static let contact = value("RymouxContact") ?? ""
    static let version = "\(name) \(value("CFBundleShortVersionString") ?? "?") (\(value("CFBundleVersion") ?? "?"))"

    private static func value(_ key: String) -> String? { Bundle.main.object(forInfoDictionaryKey: key) as? String }
}

/// PATH as the user's own terminal has it (npm's global folder, nvm…): apps opened from Finder do not get it. An
/// interactive login shell, since nvm is usually set up in .zshrc. Given 3 seconds; nil when that fails.
func loginShellPath() -> String? {
    let output = FileManager.default.temporaryDirectory.appendingPathComponent("rymoux-path-\(UUID().uuidString)")
    guard FileManager.default.createFile(atPath: output.path, contents: nil, attributes: [.posixPermissions: 0o600]),
          let handle = try? FileHandle(forWritingTo: output) else { return nil }
    defer { try? handle.close(); try? FileManager.default.removeItem(at: output) }
    let shell = Process()
    shell.executableURL = URL(fileURLWithPath: ProcessInfo.processInfo.environment["SHELL"] ?? "/bin/zsh")
    shell.arguments = ["-ilc", "/usr/bin/env"]
    shell.standardInput = FileHandle.nullDevice
    // A file rather than a pipe: something the shell leaves running cannot keep us waiting for the end of output.
    shell.standardOutput = handle
    shell.standardError = FileHandle.nullDevice
    let done = DispatchSemaphore(value: 0)
    shell.terminationHandler = { _ in done.signal() }
    guard (try? shell.run()) != nil else { return nil }
    if done.wait(timeout: .now() + 3) == .timedOut {
        kill(shell.processIdentifier, SIGKILL)   // an interactive shell ignores SIGTERM
        return nil
    }
    guard let text = try? String(contentsOf: output, encoding: .utf8) else { return nil }
    return text.split(separator: "\n").last { $0.hasPrefix("PATH=") }.map { String($0.dropFirst(5)) }
}
