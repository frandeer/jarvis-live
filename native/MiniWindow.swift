import AppKit
import WebKit

final class DragSurface: NSView {
    var closeAction: (() -> Void)?
    let closeButton = NSButton()
    override var isOpaque: Bool { false }
    override init(frame: NSRect) {
        super.init(frame: frame)
        closeButton.frame = NSRect(x: frame.width - 34, y: frame.height - 34, width: 26, height: 26)
        closeButton.autoresizingMask = [.minXMargin, .minYMargin]
        closeButton.bezelStyle = .circular
        closeButton.image = NSImage(systemSymbolName: "xmark", accessibilityDescription: "미니 창 닫기")
        closeButton.contentTintColor = .white
        closeButton.target = self
        closeButton.action = #selector(closeMini)
        closeButton.alphaValue = 0
        addSubview(closeButton)
    }
    required init?(coder: NSCoder) { fatalError("init(coder:) is not supported") }
    override func updateTrackingAreas() {
        super.updateTrackingAreas()
        trackingAreas.forEach(removeTrackingArea)
        addTrackingArea(NSTrackingArea(rect: bounds, options: [.mouseEnteredAndExited, .activeAlways, .inVisibleRect], owner: self))
    }
    override func mouseEntered(with event: NSEvent) { closeButton.alphaValue = 0.9 }
    override func mouseExited(with event: NSEvent) { closeButton.alphaValue = 0 }
    override func mouseDown(with event: NSEvent) { window?.performDrag(with: event) }
    @objc func closeMini() { closeAction?() }
}

final class TransparentWebView: WKWebView {
    override var isOpaque: Bool { false }
}

final class MiniApp: NSObject, NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate {
    var panel: NSPanel!
    var web: WKWebView!
    var menuItem: NSStatusItem!
    func applicationDidFinishLaunching(_ notification: Notification) {
        let address = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "http://127.0.0.1:4317/mini.html"
        guard let url = URL(string: address),
              url.scheme == "http", url.host == "127.0.0.1", url.path == "/mini.html" else { NSApp.terminate(nil); return }
        NSApp.setActivationPolicy(.accessory)
        let frame = NSScreen.main?.visibleFrame ?? NSRect(x: 0, y: 0, width: 1200, height: 800)
        let size: CGFloat = 300
        panel = NSPanel(contentRect: NSRect(x: frame.maxX - size - 28, y: frame.minY + 35, width: size, height: size), styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        panel.title = "AION Mini"
        panel.level = .floating
        panel.isFloatingPanel = true
        panel.hidesOnDeactivate = false
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = false
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
        panel.delegate = self
        let root = NSView(frame: NSRect(x: 0, y: 0, width: size, height: size))
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        web = TransparentWebView(frame: root.bounds, configuration: config)
        web.underPageBackgroundColor = .clear
        // Local macOS overlay only: WebKit's background toggle is not a public distribution API.
        if web.responds(to: NSSelectorFromString("_setDrawsBackground:")) {
            web.setValue(false, forKey: "drawsBackground")
        }
        web.autoresizingMask = [.width, .height]
        web.navigationDelegate = self
        root.addSubview(web)
        let drag = DragSurface(frame: root.bounds)
        drag.autoresizingMask = [.width, .height]
        drag.closeAction = { NSApp.terminate(nil) }
        root.addSubview(drag)
        panel.contentView = root
        web.load(URLRequest(url: url))
        panel.orderFrontRegardless()
        menuItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        menuItem.button?.image = NSImage(systemSymbolName: "circle.dotted.circle", accessibilityDescription: "AION Mini")
        let menu = NSMenu()
        for (title, value) in [("작게", 220), ("보통", 300), ("크게", 400)] {
            let item = NSMenuItem(title: title, action: #selector(resizeMini(_:)), keyEquivalent: "")
            item.tag = value; item.target = self; menu.addItem(item)
        }
        menu.addItem(.separator())
        let close = NSMenuItem(title: "미니 창 닫기", action: #selector(closeMini), keyEquivalent: "")
        close.target = self; menu.addItem(close)
        menuItem.menu = menu
        if ProcessInfo.processInfo.environment["AION_MANAGED"] == "1" {
            DispatchQueue.global(qos: .utility).async {
                while let command = readLine() { if command == "stop" { break } }
                DispatchQueue.main.async { NSApp.terminate(nil) }
            }
        }
    }
    @objc func resizeMini(_ sender: NSMenuItem) {
        var frame = panel.frame
        let size = CGFloat(sender.tag)
        frame.origin.x += (frame.width - size) / 2
        frame.origin.y += (frame.height - size) / 2
        frame.size = NSSize(width: size, height: size)
        panel.setFrame(frame, display: true, animate: false)
    }
    @objc func closeMini() { NSApp.terminate(nil) }
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let url = action.request.url
        decisionHandler(url?.host == "127.0.0.1" && url?.scheme == "http" ? .allow : .cancel)
    }
}
let app = NSApplication.shared
let delegate = MiniApp()
app.delegate = delegate
app.run()
withExtendedLifetime(delegate) {}
