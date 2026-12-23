import AppKit
import WebKit

@MainActor
final class SVGPrint: NSObject, NSApplicationDelegate, WKNavigationDelegate {
    private let source: URL
    private let destination: URL
    private let view = WKWebView(frame: NSRect(x: 0, y: 0, width: 800, height: 800), configuration: WKWebViewConfiguration())

    private init(source: String, destination: String) {
        self.source = URL(fileURLWithPath: source)
        self.destination = URL(fileURLWithPath: destination)
    }

    static func run(_ arguments: [String]) -> Never {
        guard arguments.count == 2 else {
            fail("用法: Rymoux --svg-to-pdf <input.svg> <output.pdf>")
        }
        let app = NSApplication.shared
        app.setActivationPolicy(.prohibited)
        let job = SVGPrint(source: arguments[0], destination: arguments[1])
        app.delegate = job
        withExtendedLifetime(job) { app.run() }
        exit(EXIT_FAILURE)
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        do {
            let svg = try Data(contentsOf: source).base64EncodedString()
            view.navigationDelegate = self
            // Render as an image. SVG scripts and external resources are inactive in this context.
            view.loadHTMLString("""
                <!doctype html><meta charset="utf-8">
                <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
                <style>html, body { margin: 0; overflow: hidden; } img { display: block; }</style>
                <img src="data:image/svg+xml;base64,\(svg)">
                """, baseURL: nil)
        } catch { Self.fail(error.localizedDescription) }
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        webView.callAsyncJavaScript(Self.sizeImage, arguments: [:], in: nil, in: .defaultClient) { result in
            do {
                guard let size = try result.get() as? [Double], size.count == 2 else {
                    Self.fail("无法读取 SVG 尺寸")
                }
                webView.setFrameSize(NSSize(width: size[0], height: size[1]))
                webView.evaluateJavaScript("document.body.getBoundingClientRect().width") { _, error in
                    if let error { Self.fail(error.localizedDescription) }
                    let pdf = WKPDFConfiguration()
                    pdf.rect = CGRect(x: 0, y: 0, width: size[0], height: size[1])
                    webView.createPDF(configuration: pdf) { output in
                        do {
                            try output.get().write(to: self.destination, options: .atomic)
                            exit(EXIT_SUCCESS)
                        } catch { Self.fail(error.localizedDescription) }
                    }
                }
            } catch { Self.fail(error.localizedDescription) }
        }
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        Self.fail(error.localizedDescription)
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        Self.fail(error.localizedDescription)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        Self.fail("WebKit 进程退出")
    }

    private static func fail(_ message: String) -> Never {
        FileHandle.standardError.write(Data((message + "\n").utf8))
        exit(EXIT_FAILURE)
    }

    private static let sizeImage = """
        const image = document.querySelector("img");
        await image.decode();
        const encoded = image.src.slice(image.src.indexOf(",") + 1);
        const bytes = Uint8Array.from(atob(encoded), char => char.charCodeAt(0));
        const svg = new DOMParser().parseFromString(new TextDecoder().decode(bytes), "image/svg+xml").documentElement;
        if (!(svg instanceof SVGSVGElement)) throw new Error("无效的 SVG");
        function declaredSize(axis) {
            const length = svg[axis].baseVal;
            if (!svg.hasAttribute(axis) || length.unitType === SVGLength.SVG_LENGTHTYPE_PERCENTAGE) return 0;
            return length.value;
        }
        const box = svg.viewBox.baseVal;
        const ratio = box.width > 0 && box.height > 0 ? box.width / box.height : 0;
        let width = declaredSize("width");
        let height = declaredSize("height");
        width ||= height && ratio ? height * ratio : box.width || image.naturalWidth;
        height ||= ratio ? width / ratio : image.naturalHeight;
        if (!(width > 0 && width <= 32768 && height > 0 && height <= 32768)) throw new Error("SVG 尺寸无效");
        image.style.width = width + "px";
        image.style.height = height + "px";
        const rect = image.getBoundingClientRect();
        return [rect.width, rect.height];
        """
}
