import Cocoa
import UserNotifications

/// Помогает таймеру страницы: остаток в Dock, запрет засыпания от бездействия, сигнал в срок.
final class TimerHost {
    var onDeadline: () -> Void = {}
    private var ticker: Timer?
    private var activity: NSObjectProtocol?

    func start(until endTime: Date) {
        stop()
        activity = ProcessInfo.processInfo.beginActivity(options: .userInitiated, reason: "Идёт таймер FocusForge")
        let ticker = Timer(timeInterval: 1, repeats: true) { [weak self] _ in self?.tick(until: endTime) }
        RunLoop.main.add(ticker, forMode: .common)
        self.ticker = ticker
        tick(until: endTime)
    }

    func stop() {
        ticker?.invalidate()
        ticker = nil
        if let activity = activity {
            ProcessInfo.processInfo.endActivity(activity)
        }
        activity = nil
        NSApp.dockTile.badgeLabel = nil
    }

    /// Скрытая страница может пропустить срок. Напоминаем каждую секунду, пока она не остановит таймер.
    private func tick(until endTime: Date) {
        let seconds = max(0, Int(endTime.timeIntervalSinceNow.rounded(.up)))
        NSApp.dockTile.badgeLabel = String(format: "%02d:%02d", seconds / 60, seconds % 60)
        if seconds == 0 {
            onDeadline()
        }
    }

    /// Сколько Mac проспал с момента загрузки: первые часы идут и во сне, вторые нет.
    static func sleptMilliseconds() -> Double {
        let total = clock_gettime_nsec_np(CLOCK_MONOTONIC_RAW)
        let awake = clock_gettime_nsec_np(CLOCK_UPTIME_RAW)
        return total > awake ? Double(total - awake) / 1_000_000 : 0
    }
}

protocol TimerNotifier: AnyObject {
    var onClick: () -> Void { get set }
    func prepare()
    func notify(isWork: Bool)
}

/// Уведомление macOS и прыжок иконки в Dock. Звук играет страница.
final class SystemNotifier: NSObject, TimerNotifier, UNUserNotificationCenterDelegate {
    var onClick: () -> Void = {}
    private lazy var center: UNUserNotificationCenter = {
        let center = UNUserNotificationCenter.current()
        center.delegate = self
        return center
    }()

    /// Разрешение спрашиваем на первом старте таймера, когда понятно, зачем оно.
    func prepare() {
        center.requestAuthorization(options: [.alert, .badge]) { _, error in
            if let error = error {
                NSLog("Уведомления недоступны: %@", error.localizedDescription)
            }
        }
    }

    func notify(isWork: Bool) {
        let content = UNMutableNotificationContent()
        content.title = isWork ? "🍅 Помидор готов" : "Перерыв закончился"
        content.body = isWork ? "Время отдохнуть." : "Можно начинать следующий помидор."
        center.add(UNNotificationRequest(identifier: "timer", content: content, trigger: nil))
        NSApp.requestUserAttention(.criticalRequest)
    }

    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        didReceive response: UNNotificationResponse,
        withCompletionHandler completionHandler: @escaping () -> Void
    ) {
        onClick()
        completionHandler()
    }

    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        willPresent notification: UNNotification,
        withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
    ) {
        completionHandler([.banner])
    }
}
