import Cocoa
import WebKit

/// Жизненный цикл программы: окно, меню, Dock, одна копия, аккуратный выход.
class AppDelegate: NSObject, NSApplicationDelegate {
    private static let quitTimeout: TimeInterval = 2

    private(set) var windowController: MainWindowController!
    private(set) var timerHost: TimerHost!
    var notifier: TimerNotifier = SystemNotifier()

    /// Папка с данными. Тесты подменяют её на временную.
    var dataDirectory: URL = FileManager.default
        .urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        .appendingPathComponent("FocusForge", isDirectory: true)

    func applicationWillFinishLaunching(_ notification: Notification) {
        activateOtherCopyAndQuit()
        NSApp.mainMenu = MainMenu.build()
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        timerHost = TimerHost()
        windowController = MainWindowController()
        notifier.onClick = { [weak self] in self?.showWindow() }

        let bridge = HostBridge(
            data: DataFolder(directory: dataDirectory),
            timer: timerHost,
            window: windowController,
            notifier: notifier
        )
        timerHost.onDeadline = { [weak self] in self?.windowController.tickPage() }
        windowController.loadPage(bridge: bridge, onReload: { [weak self] in self?.timerHost.stop() })
        showWindow()
    }

    func showWindow() {
        windowController.show()
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows: Bool) -> Bool {
        showWindow()
        return false
    }

    /// Cmd+Tab к программе, окно которой закрыли красной кнопкой, должен его вернуть.
    func applicationDidBecomeActive(_ notification: Notification) {
        guard let window = windowController?.window, !window.isVisible, !window.isMiniaturized else { return }
        showWindow()
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        false
    }

    /// Перед выходом дожидаемся очереди сохранений, но не дольше двух секунд.
    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        guard let controller = windowController else { return .terminateNow }
        var hasReplied = false
        let finish = {
            guard !hasReplied else { return }
            hasReplied = true
            sender.reply(toApplicationShouldTerminate: true)
        }
        controller.flushSaves(completion: finish)
        let timeout = Timer(timeInterval: Self.quitTimeout, repeats: false) { _ in finish() }
        RunLoop.main.add(timeout, forMode: .common)
        return .terminateLater
    }

    /// Две копии с одним data.json затирали бы изменения друг друга.
    private func activateOtherCopyAndQuit() {
        guard let identifier = Bundle.main.bundleIdentifier else { return }
        let other = NSRunningApplication.runningApplications(withBundleIdentifier: identifier)
            .first { $0.processIdentifier != ProcessInfo.processInfo.processIdentifier && !$0.isTerminated }
        guard let other = other else { return }
        other.activate(options: [.activateIgnoringOtherApps])
        exit(0)
    }
}
