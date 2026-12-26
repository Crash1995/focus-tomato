import Cocoa
import WebKit

/// Единственное окно с системными кнопками и страницей из Resources/web.
final class MainWindowController: NSObject, NSWindowDelegate, WKNavigationDelegate {
    static let titlebarHeight: CGFloat = 42
    private static let minimumSize = NSSize(width: 1100, height: 720)
    private static let background = NSColor(srgbRed: 10 / 255, green: 10 / 255, blue: 15 / 255, alpha: 1)

    let window: NSWindow
    private(set) var webView: WKWebView!
    private var onReload: () -> Void = {}
    private var hidesAfterFullScreen = false
    private let pageURL = Bundle.main.resourceURL!.appendingPathComponent("web/index.html")

    override init() {
        window = NSWindow(
            contentRect: NSRect(origin: .zero, size: Self.minimumSize),
            styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
            backing: .buffered,
            defer: false
        )
        super.init()
        window.title = "FocusForge"
        window.titleVisibility = .hidden
        window.titlebarAppearsTransparent = true
        window.isReleasedWhenClosed = false
        window.backgroundColor = Self.background
        window.appearance = NSAppearance(named: .darkAqua)
        window.contentMinSize = Self.minimumSize
        window.collectionBehavior = [.fullScreenPrimary]
        window.delegate = self
        window.center()
        window.setFrameAutosaveName("MainWindow")
    }

    func loadPage(bridge: HostBridge, onReload: @escaping () -> Void) {
        self.onReload = onReload
        webView = PageView(frame: window.contentLayoutRect, configuration: makeConfiguration(bridge: bridge))
        webView.navigationDelegate = self
        webView.setValue(false, forKey: "drawsBackground")
        webView.autoresizingMask = [.width, .height]

        let container = NSView(frame: NSRect(origin: .zero, size: window.frame.size))
        webView.frame = container.bounds
        container.addSubview(webView)
        container.addSubview(TitlebarDragView.make(in: container.bounds, height: Self.titlebarHeight))
        window.contentView = container
        window.initialFirstResponder = webView
        layoutWindowButtons()
        webView.loadFileURL(pageURL, allowingReadAccessTo: pageURL.deletingLastPathComponent())
    }

    private func makeConfiguration(bridge: HostBridge) -> WKWebViewConfiguration {
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .nonPersistent()
        // Сигнал об окончании звучит без клика по странице.
        configuration.mediaTypesRequiringUserActionForPlayback = []
        // macOS 14+: не замораживать страницу, когда окно спрятано. 2 — это .none, в SDK 13.3 имени ещё нет.
        if configuration.preferences.responds(to: NSSelectorFromString("setInactiveSchedulingPolicy:")) {
            configuration.preferences.setValue(2, forKey: "inactiveSchedulingPolicy")
        }
        let scriptURL = Bundle.main.url(forResource: "bridge", withExtension: "js")!
        guard let source = try? String(contentsOf: scriptURL, encoding: .utf8) else {
            fatalError("В сборке нет bridge.js — пересоберите программу через npm run build:native")
        }
        let controller = configuration.userContentController
        controller.addUserScript(WKUserScript(source: source, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        controller.addScriptMessageHandler(bridge, contentWorld: .page, name: "host")
        return configuration
    }

    func show() {
        if window.isMiniaturized {
            window.deminiaturize(nil)
        }
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }

    /// Видит ли пользователь окно прямо сейчас.
    var isInFront: Bool {
        NSApp.isActive && window.isVisible && !window.isMiniaturized
    }

    func tickPage() {
        webView.evaluateJavaScript("window.focusForgeHostTick()", completionHandler: nil)
    }

    func flushSaves(completion: @escaping () -> Void) {
        guard let webView = webView else { return completion() }
        webView.callAsyncJavaScript("await saveQueue", in: nil, in: .page) { _ in completion() }
    }

    // MARK: - Окно

    /// Красная кнопка прячет окно: таймер живёт на странице и должен идти дальше.
    func windowShouldClose(_ sender: NSWindow) -> Bool {
        if window.styleMask.contains(.fullScreen) {
            hidesAfterFullScreen = true
            window.toggleFullScreen(nil)
        } else {
            window.orderOut(nil)
        }
        return false
    }

    func windowDidExitFullScreen(_ notification: Notification) {
        layoutWindowButtons()
        if hidesAfterFullScreen {
            hidesAfterFullScreen = false
            window.orderOut(nil)
        }
    }

    func windowDidResize(_ notification: Notification) { layoutWindowButtons() }
    func windowDidBecomeKey(_ notification: Notification) { layoutWindowButtons() }

    /// Системные кнопки стоят по центру шапки страницы, а она выше стандартной.
    private func layoutWindowButtons() {
        guard !window.styleMask.contains(.fullScreen),
              let titlebar = window.standardWindowButton(.closeButton)?.superview?.superview else { return }
        titlebar.frame = NSRect(
            x: 0,
            y: window.frame.height - Self.titlebarHeight,
            width: window.frame.width,
            height: Self.titlebarHeight
        )
        let kinds: [NSWindow.ButtonType] = [.closeButton, .miniaturizeButton, .zoomButton]
        for (index, kind) in kinds.enumerated() {
            guard let button = window.standardWindowButton(kind) else { continue }
            button.setFrameOrigin(NSPoint(
                x: 16 + CGFloat(index) * 20,
                y: (Self.titlebarHeight - button.frame.height) / 2
            ))
        }
    }

    // MARK: - Страница

    /// Открывается только своя страница: ссылка или брошенный в окно файл её не заменят.
    func webView(
        _ webView: WKWebView,
        decidePolicyFor action: WKNavigationAction,
        decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
    ) {
        decisionHandler(action.request.url?.standardizedFileURL == pageURL.standardizedFileURL ? .allow : .cancel)
    }

    /// Если процесс страницы упал, показываем её заново: данные уже на диске.
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        onReload()
        webView.loadFileURL(pageURL, allowingReadAccessTo: pageURL.deletingLastPathComponent())
    }
}

/// Без пункта «Перезагрузить» в контекстном меню: он сбросил бы таймер.
private final class PageView: WKWebView {
    override func willOpenMenu(_ menu: NSMenu, with event: NSEvent) {
        super.willOpenMenu(menu, with: event)
        for item in menu.items where item.identifier?.rawValue == "WKMenuItemIdentifierReload" {
            menu.removeItem(item)
        }
    }
}

/// За эту полосу окно перетаскивают; двойной клик разворачивает его.
private final class TitlebarDragView: NSView {
    private static let leftInset: CGFloat = 84
    private static let rightInset: CGFloat = 110

    static func make(in bounds: NSRect, height: CGFloat) -> TitlebarDragView {
        let view = TitlebarDragView(frame: NSRect(
            x: leftInset,
            y: bounds.height - height,
            width: bounds.width - leftInset - rightInset,
            height: height
        ))
        view.autoresizingMask = [.width, .minYMargin]
        return view
    }

    override func mouseDown(with event: NSEvent) {
        if event.clickCount == 2 {
            window?.performZoom(nil)
        } else {
            window?.performDrag(with: event)
        }
    }
}
