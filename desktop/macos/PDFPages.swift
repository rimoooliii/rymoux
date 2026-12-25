import AppKit
import PDFKit

/// Draws PDF pages for the viewer in the code column (src/web/PdfView.tsx), and tells where their text is. The page sends
/// the file itself, never a path: what may be read stays the server's decision.
final class PDFPages: @unchecked Sendable {
    /// One thing after the other: a PDFDocument is not made for several threads at once.
    private let queue = DispatchQueue(label: "rymoux.pdf", qos: .userInitiated)
    private var documents: [String: PDFDocument] = [:]

    func answer(_ message: Any, reply: @escaping (Any?, String?) -> Void) {
        queue.async { [self] in
            let (value, problem) = result(message as? [String: Any] ?? [:])
            DispatchQueue.main.async { reply(value, problem) }
        }
    }

    private func result(_ message: [String: Any]) -> (Any?, String?) {
        if let text = message["open"] as? String {
            guard let data = Data(base64Encoded: text), let document = PDFDocument(data: data), !document.isLocked, document.pageCount > 0 else { return (nil, "PDF") }
            let id = UUID().uuidString
            documents[id] = document
            let pages = (0..<document.pageCount).map { index in document.page(at: index).map { size($0) } ?? .zero }
            return (["id": id, "pages": pages.map { [$0.width, $0.height] }] as [String: Any], nil)
        }
        if let id = message["close"] as? String { documents[id] = nil; return (NSNull(), nil) }
        guard let document = (message["id"] as? String).flatMap({ documents[$0] }) else { return (nil, "PDF") }
        if let index = message["text"] as? Int, let page = document.page(at: index) { return (lines(page), nil) }
        if let index = message["page"] as? Int, let width = message["width"] as? Int, let page = document.page(at: index),
           let image = draw(page, width: width) { return ("data:image/png;base64," + image.base64EncodedString(), nil) }
        return (nil, "PDF")
    }

    /// As it is shown: cropped, and turned when the page says so.
    private func size(_ page: PDFPage) -> CGSize {
        let box = page.bounds(for: .cropBox).size
        return page.rotation % 180 == 0 ? box : CGSize(width: box.height, height: box.width)
    }

    private func draw(_ page: PDFPage, width: Int) -> Data? {
        let shown = size(page), scale = CGFloat(width) / shown.width
        guard width > 0, let context = CGContext(data: nil, width: width, height: Int((shown.height * scale).rounded()), bitsPerComponent: 8, bytesPerRow: 0,
                                                 space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { return nil }
        context.setFillColor(.white)
        context.fill(CGRect(x: 0, y: 0, width: context.width, height: context.height))
        context.scaleBy(x: scale, y: scale)
        page.draw(with: .cropBox, to: context)
        return context.makeImage().flatMap { NSBitmapImageRep(cgImage: $0).representation(using: .png, properties: [:]) }
    }

    /// Each line with its place, from the top left corner, and how far its page is turned.
    private func lines(_ page: PDFPage) -> [[Any]] {
        let height = size(page).height, place = page.transform(for: .cropBox)
        return (page.selection(for: page.bounds(for: .cropBox))?.selectionsByLine() ?? []).compactMap { line in
            guard let text = line.string?.trimmingCharacters(in: .whitespacesAndNewlines), !text.isEmpty else { return nil }
            let box = line.bounds(for: page).applying(place)
            return [text, box.minX, height - box.maxY, box.width, box.height, page.rotation]
        }
    }
}
