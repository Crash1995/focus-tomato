import Cocoa
import WebKit

// Проверка нативной оболочки: настоящая страница, настоящие файлы, временная папка с данными.
// Запуск: tests/native-smoke/run.sh. Уведомления подменены, окно почти прозрачное и не забирает фокус.

let environment = ProcessInfo.processInfo.environment
let hiddenSeconds = Int(environment["SMOKE_HIDDEN_SECONDS"] ?? "") ?? 8

final class FakeNotifier: TimerNotifier {
    var onClick: () -> Void = {}
    var isPrepared = false
    var finished: [Bool] = []
    func prepare() { isPrepared = true }
    func notify(isWork: Bool) { finished.append(isWork) }
}

final class SmokeDelegate: AppDelegate {
    override func showWindow() {
        windowController.window.alphaValue = 0.02
        windowController.window.orderFrontRegardless()
    }
}

struct SmokeFailure: Error { let message: String }

@MainActor
final class Smoke {
    let delegate: SmokeDelegate
    let notifier: FakeNotifier
    let directory: URL
    var web: WKWebView { delegate.windowController.webView }
    var window: NSWindow { delegate.windowController.window }

    init(delegate: SmokeDelegate, notifier: FakeNotifier, directory: URL) {
        self.delegate = delegate
        self.notifier = notifier
        self.directory = directory
    }

    func js(_ body: String) async throws -> Any? {
        try await web.callAsyncJavaScript(body, arguments: [:], in: nil, contentWorld: .page)
    }

    func check(_ condition: Bool, _ message: String) throws {
        guard condition else { throw SmokeFailure(message: message) }
        print("ok   \(message)")
    }

    func checkJS(_ expression: String, _ message: String) async throws {
        let value = try await js("return (\(expression))")
        guard value as? Bool == true else {
            throw SmokeFailure(message: "\(message) — получено \(String(describing: value))")
        }
        print("ok   \(message)")
    }

    func pause(_ seconds: Double) async throws {
        try await Task.sleep(nanoseconds: UInt64(seconds * 1_000_000_000))
    }

    func waitForPage() async throws {
        for _ in 0..<100 {
            let isReady = try? await js("return typeof data !== 'undefined' && data !== null && !!document.querySelector('.tasks-day-button')")
            if isReady as? Bool == true { return }
            try await pause(0.1)
        }
        throw SmokeFailure(message: "Страница не загрузилась за 10 секунд")
    }

    func stored(_ name: String) throws -> [String: Any] {
        let raw = try Data(contentsOf: directory.appendingPathComponent(name))
        return try JSONSerialization.jsonObject(with: raw) as? [String: Any] ?? [:]
    }

    /// Событие получает тот элемент окна, который под курсором, поэтому перекрытия видны.
    /// Через window.sendEvent нельзя: у неактивного окна macOS забирает первый клик себе.
    func mouse(_ type: NSEvent.EventType, at point: NSPoint, target: NSView) {
        let event = NSEvent.mouseEvent(
            with: type, location: point, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
            windowNumber: window.windowNumber, context: nil, eventNumber: 0, clickCount: 1, pressure: 1
        )!
        switch type {
        case .leftMouseDown: target.mouseDown(with: event)
        case .leftMouseDragged: target.mouseDragged(with: event)
        default: target.mouseUp(with: event)
        }
    }

    func view(at point: NSPoint) throws -> NSView {
        guard let view = window.contentView?.superview?.hitTest(point) else { throw SmokeFailure(message: "Под курсором пусто") }
        return view
    }

    func center(of selector: String) async throws -> NSPoint {
        let value = try await js("const r = document.querySelector('\(selector)').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]")
        guard let pair = value as? [Double] else { throw SmokeFailure(message: "Нет элемента \(selector)") }
        return NSPoint(x: pair[0], y: window.contentView!.bounds.height - pair[1])
    }

    func click(_ selector: String) async throws {
        let point = try await center(of: selector)
        let target = try view(at: point)
        mouse(.leftMouseDown, at: point, target: target)
        mouse(.leftMouseUp, at: point, target: target)
        try await pause(0.3)
    }

    func dragStarts(_ selector: String) async throws -> Bool {
        _ = try await js("window.dragStarts = 0; document.addEventListener('dragstart', () => { window.dragStarts += 1; }, { once: true, capture: true })")
        let point = try await center(of: selector)
        let target = try view(at: point)
        mouse(.leftMouseDown, at: point, target: target)
        for step in 1...6 {
            mouse(.leftMouseDragged, at: NSPoint(x: point.x + CGFloat(step * 4), y: point.y - CGFloat(step * 4)), target: target)
            try await pause(0.05)
        }
        mouse(.leftMouseUp, at: NSPoint(x: point.x + 24, y: point.y - 24), target: target)
        try await pause(0.5)
        return (try await js("return window.dragStarts") as? Int ?? 0) == 1
    }

    // MARK: - Сценарии

    func mainScenario() async throws {
        try await waitForPage()
        _ = try await js("window.smokeErrors = []; window.addEventListener('error', e => smokeErrors.push(e.message)); window.addEventListener('unhandledrejection', e => smokeErrors.push(String(e.reason)))")
        try await windowChecks()
        try await taskChecks()
        try await bridgeChecks()
        try await dragChecks()
        try await timerChecks()
        if environment["SMOKE_NETWORK"] == "1" { try await networkCheck() }
        try await checkJS("smokeErrors.length === 0", "ошибок на странице нет")
    }

    func windowChecks() async throws {
        try await checkJS("getComputedStyle(document.querySelector('.window-controls')).visibility === 'hidden'", "нарисованные кнопки окна скрыты")
        let titlebarMiddle = window.frame.height - MainWindowController.titlebarHeight / 2
        let button = window.standardWindowButton(.closeButton)!
        let frame = button.convert(button.bounds, to: nil)
        try check(abs(frame.midY - titlebarMiddle) < 1, "системные кнопки по центру шапки")
        try await click("#settingsButton")
        try await checkJS("!elements.settingsModal.classList.contains('hidden')", "кнопка в шапке нажимается мышью")
        _ = try await js("elements.cancelSettingsButton.click()")
        let titles = NSApp.mainMenu!.items.flatMap { $0.submenu?.items ?? [] }
        try check(!titles.contains { $0.keyEquivalent == "r" }, "Cmd+R в меню нет")
        try check(Set(["c", "v", "x", "a", "q", "w"]).isSubset(of: Set(titles.map(\.keyEquivalent))), "Cmd+C/V/X/A/Q/W в меню есть")
    }

    func taskChecks() async throws {
        _ = try await js("""
        elements.tasksInlineInput.value = 'Задача из теста';
        elements.tasksInlineInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
        await new Promise(r => setTimeout(r, 300)); await saveQueue;
        """)
        let tasks = try stored("data.json")["tasks"] as? [[String: Any]] ?? []
        try check(tasks.contains { $0["title"] as? String == "Задача из теста" }, "новая задача записана на диск")
        _ = try await js("document.querySelector('#tasksList .checkbox').click(); await new Promise(r => setTimeout(r, 500)); await saveQueue;")
        try await checkJS("elements.totalXPText.textContent === 'Всего XP: 25'", "выполнение задачи даёт XP")
        try await checkJS("(openHistory(), document.querySelector('.history-header h2').getBoundingClientRect().x > 76)", "заголовок истории не под кнопками окна")
        try await checkJS("(document.querySelector('.history-meta').textContent.includes('25 XP'))", "история показывает XP за сегодня")
        _ = try await js("closeHistory()")
        try check(try FileManager.default.contentsOfDirectory(atPath: directory.path).contains { $0.hasPrefix("data.backup-") }, "резервная копия создана")
    }

    func bridgeChecks() async throws {
        for name in ["../../secret.json", "settings.json", "data.json/../x"] {
            let result = try await js("return await window.webkit.messageHandlers.host.postMessage({ name: 'data.read', file: '\(name)' })") as? [String: Any]
            try check(result?["error"] != nil, "чтение \(name) запрещено")
        }
        let removal = try await js("return await window.webkit.messageHandlers.host.postMessage({ name: 'data.removeBackup', file: 'data.json' })") as? [String: Any]
        try check(removal?["error"] != nil, "удалить data.json через мост нельзя")
        _ = try await js("location.href = 'https://example.invalid/'; await new Promise(r => setTimeout(r, 300));")
        try await checkJS("location.protocol === 'file:' && data !== null", "страницу нельзя увести на другой адрес")
        try await checkJS("typeof await window.api.getSleptMs() === 'number'", "оболочка отдаёт время сна")
    }

    func dragChecks() async throws {
        _ = try await js("""
        for (const title of ['Первая', 'Вторая']) {
          elements.tasksInlineInput.value = title;
          elements.tasksInlineInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
          await new Promise(r => setTimeout(r, 200));
        }
        """)
        try check(try await dragStarts("#tasksList .task-row .title"), "перетаскивание задачи начинается")
        _ = try await js("elements.layoutToggle.click()")
        try check(try await dragStarts("[data-panel=\\\"quote\\\"] .panel-handle"), "перетаскивание модуля начинается")
        _ = try await js("elements.layoutToggle.click()")
        // Сам бросок настоящей мышью здесь не воспроизвести: его ведёт macOS. Проверяем обработчики.
        _ = try await js("""
        const rows = document.querySelectorAll('#tasksList .task-row');
        const dataTransfer = new DataTransfer();
        rows[1].dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer }));
        rows[0].dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer }));
        await new Promise(r => setTimeout(r, 300));
        """)
        try await checkJS("document.querySelector('#tasksList .title').textContent === 'Вторая'", "порядок задач меняется броском")
    }

    func timerChecks() async throws {
        // Звук отключён от динамиков, но проигрывается: проверяем, что аудио живёт в скрытом окне.
        _ = try await js("prepareAudio(); audioCompressor.disconnect(); remainingSeconds = \(hiddenSeconds); startTimer();")
        try await pause(0.3)
        try check(NSApp.dockTile.badgeLabel?.hasPrefix("00:") == true, "остаток времени виден в Dock")
        try check(notifier.isPrepared, "разрешение на уведомления спрашивается при старте")
        window.performClose(nil)
        try check(!window.isVisible, "красная кнопка прячет окно")
        let audioBefore = try await js("return audioContext.currentTime") as? Double ?? 0
        try await pause(Double(hiddenSeconds) + 1.5)
        try check(notifier.finished == [true], "о конце помидора приходит уведомление, окно скрыто")
        try check(NSApp.dockTile.badgeLabel == nil, "значок в Dock убран")
        try await checkJS("data.sessions.length === 1 && data.sessions[0].date === getToday()", "помидор засчитан сегодняшним днём")
        let audioAfter = try await js("return audioContext.state === 'running' ? audioContext.currentTime : -1") as? Double ?? -1
        try check(audioAfter > audioBefore + 1, "звук играет при скрытом окне")
        try await pause(5)
        try await checkJS("audioContext.state === 'suspended'", "после сигнала звук выключен и не мешает Mac засыпать")
        notifier.onClick()
        try check(window.isVisible, "клик по уведомлению возвращает окно")
        try await checkJS("!elements.pomodoroDoneModal.classList.contains('hidden')", "окно «Помидор готов» ждёт пользователя")
        _ = try await js("elements.pomodoroFinishButton.click()")
        try await checkJS("elements.timerTime.textContent === '25:00' && !isRunning", "«Закончить» возвращает к началу")
    }

    func networkCheck() async throws {
        let message = try await js("try { await window.api.sendAIRequest([], 0, 'smoke-invalid-key'); return 'нет ошибки' } catch (e) { return e.message }") as? String
        try check(message == "Неверный API ключ. Проверь на openrouter.ai/keys", "неверный ключ OpenRouter объясняется по-русски")
    }

    func recoveryScenario() async throws {
        try await waitForPage()
        try await pause(0.3)
        try await checkJS("elements.notice.textContent.includes('восстановлена копия data.backup-')", "о восстановлении сообщается")
        try await checkJS("data.stats.totalXP === 25", "данные вернулись из копии")
        // Изменение прямо перед выходом: программа обязана дождаться записи.
        _ = try await js("data.stats.totalXP = 777; saveData(); return null")
    }

    func saveScreenshot() async throws {
        guard let path = environment["SMOKE_SCREENSHOT"] else { return }
        window.orderBack(nil)
        window.alphaValue = 1
        try await pause(0.6)
        let image = CGWindowListCreateImage(.null, .optionIncludingWindow, CGWindowID(window.windowNumber), [.boundsIgnoreFraming])
        window.alphaValue = 0.02
        guard let image = image else { throw SmokeFailure(message: "Снимок окна не получился") }
        try NSBitmapImageRep(cgImage: image).representation(using: .png, properties: [:])?.write(to: URL(fileURLWithPath: path))
    }
}

guard let path = environment["SMOKE_DIR"] else {
    print("Нужна переменная SMOKE_DIR с временной папкой")
    exit(2)
}
setvbuf(stdout, nil, _IOLBF, 0)
let directory = URL(fileURLWithPath: path, isDirectory: true)
let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let notifier = FakeNotifier()
let delegate = SmokeDelegate()
delegate.dataDirectory = directory
delegate.notifier = notifier
app.delegate = delegate

Task { @MainActor in
    let smoke = Smoke(delegate: delegate, notifier: notifier, directory: directory)
    do {
        while delegate.windowController?.webView == nil { try await smoke.pause(0.05) }
        if environment["SMOKE_SCENARIO"] == "recovery" {
            try await smoke.recoveryScenario()
        } else {
            try await smoke.mainScenario()
            try await smoke.saveScreenshot()
        }
        // Не прямо из Task: он занимает главную очередь, и ответы страницы не дошли бы до выхода.
        app.perform(#selector(NSApplication.terminate(_:)), with: nil, afterDelay: 0)
    } catch let failure as SmokeFailure {
        print("FAIL \(failure.message)")
        exit(1)
    } catch {
        print("FAIL \(error)")
        exit(1)
    }
}
app.run()
