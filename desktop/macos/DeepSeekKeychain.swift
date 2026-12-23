import Foundation
import Security

enum DeepSeekKeychain {
    private static let item: [String: Any] = [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: Variant.keychainService,
        kSecAttrAccount as String: "api-key",
    ]

    static func hasEntry() throws -> Bool {
        var query = item
        query[kSecReturnAttributes as String] = true
        var result: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        if status == errSecItemNotFound { return false }
        guard status == errSecSuccess else { throw Failure(status: status) }
        return true
    }

    static func load() throws -> String? {
        var query = item
        query[kSecReturnData as String] = true
        var result: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess else { throw Failure(status: status) }
        return (result as? Data).flatMap { String(data: $0, encoding: .utf8) }
    }

    static func save(_ key: String?) throws {
        guard let key else {
            let status = SecItemDelete(item as CFDictionary)
            guard status == errSecSuccess || status == errSecItemNotFound else { throw Failure(status: status) }
            return
        }
        let data = Data(key.utf8)
        let updated = SecItemUpdate(item as CFDictionary, [kSecValueData as String: data] as CFDictionary)
        if updated == errSecItemNotFound {
            var query = item
            query[kSecValueData as String] = data
            let created = SecItemAdd(query as CFDictionary, nil)
            guard created == errSecSuccess else { throw Failure(status: created) }
        } else if updated != errSecSuccess {
            throw Failure(status: updated)
        }
    }

    private struct Failure: LocalizedError {
        let status: OSStatus
        var errorDescription: String? { "无法访问 macOS 钥匙串（\(status)）。" }
    }
}
