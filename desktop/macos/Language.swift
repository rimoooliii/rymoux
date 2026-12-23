import Foundation

/// The interface language of the menus, dialogs and notifications. The page says which (see src/web/language.tsx); it is
/// remembered for the next launch, when the menus are there before the page.
enum Language {
    private static let key = "interfaceLanguage"
    static var english: Bool { UserDefaults.standard.string(forKey: key) == "en" }
    /// Whether it changed.
    static func set(_ language: String) -> Bool {
        let before = english
        UserDefaults.standard.set(language, forKey: key)
        return english != before
    }
}

/// Both languages side by side; scripts/check-text.ts finds Chinese without its English.
func say(_ chinese: String, _ english: String) -> String { Language.english ? english : chinese }
