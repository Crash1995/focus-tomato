import Cocoa
import WebKit

struct HostError: Error {
    let message: String
    var code = ""
    var name = "Error"
}

/// Принимает вызовы страницы (native/bridge.js). Всё, чего нет в списке, отклоняется.
final class HostBridge: NSObject, WKScriptMessageHandlerWithReply {
    typealias Reply = (Result<Any?, Error>) -> Void

    private let data: DataFolder
    private let timer: TimerHost
    private let window: MainWindowController
    private let notifier: TimerNotifier
    private let ai = OpenRouterTransport()

    init(data: DataFolder, timer: TimerHost, window: MainWindowController, notifier: TimerNotifier) {
        self.data = data
        self.timer = timer
        self.window = window
        self.notifier = notifier
    }

    func userContentController(
        _ controller: WKUserContentController,
        didReceive message: WKScriptMessage,
        replyHandler: @escaping (Any?, String?) -> Void
    ) {
        guard message.frameInfo.isMainFrame,
              let body = message.body as? [String: Any],
              let name = body["name"] as? String else {
            return replyHandler(nil, "Неверный вызов")
        }
        let reply: Reply = { result in
            DispatchQueue.main.async { replyHandler(Self.encode(result), nil) }
        }
        if name.hasPrefix("data.") {
            data.handle(name, body: body, reply: reply)
        } else if name == "ai.request" {
            ai.send(authorization: body["authorization"] as? String ?? "", body: body["body"] as? String ?? "", reply: reply)
        } else {
            reply(handle(name, body: body))
        }
    }

    private func handle(_ name: String, body: [String: Any]) -> Result<Any?, Error> {
        switch name {
        case "timer.state":
            let endTime = body["endTime"] as? Double ?? 0
            if endTime > 0 {
                notifier.prepare()
                timer.start(until: Date(timeIntervalSince1970: endTime / 1000))
            } else {
                timer.stop()
            }
        case "timer.slept":
            return .success(TimerHost.sleptMilliseconds())
        case "timer.finished":
            if !window.isInFront {
                notifier.notify(isWork: body["mode"] as? String == "work")
            }
        case "clipboard.copy":
            NSPasteboard.general.clearContents()
            NSPasteboard.general.setString(body["text"] as? String ?? "", forType: .string)
        case "external.open":
            openExternal(body["url"] as? String ?? "")
        case "window.minimize":
            window.window.miniaturize(nil)
        case "window.close":
            window.window.performClose(nil)
        default:
            return .failure(HostError(message: "Неизвестный вызов: \(name)"))
        }
        return .success(nil)
    }

    /// Намеренно открывает только openrouter.ai, как и версия на Electron.
    private func openExternal(_ text: String) {
        guard let url = URL(string: text), url.scheme == "https", url.host == "openrouter.ai" else { return }
        NSWorkspace.shared.open(url)
    }

    private static func encode(_ result: Result<Any?, Error>) -> [String: Any] {
        switch result {
        case .success(let value):
            return value.map { ["value": $0] } ?? [:]
        case .failure(let error):
            let known = error as? HostError ?? HostError(message: error.localizedDescription)
            return ["error": ["message": known.message, "code": known.code, "name": known.name]]
        }
    }
}

/// Единственный сетевой запрос программы. Адрес задан здесь, страница его не выбирает.
final class OpenRouterTransport {
    private static let url = URL(string: "https://openrouter.ai/api/v1/chat/completions")!
    private static let timeout: TimeInterval = 30

    private let session: URLSession = {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.timeoutIntervalForRequest = timeout
        configuration.timeoutIntervalForResource = timeout
        return URLSession(configuration: configuration)
    }()

    func send(authorization: String, body: String, reply: @escaping HostBridge.Reply) {
        var request = URLRequest(url: Self.url)
        request.httpMethod = "POST"
        request.setValue(authorization, forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = Data(body.utf8)
        session.dataTask(with: request) { data, response, error in
            if let error = error {
                return reply(.failure(Self.describe(error)))
            }
            let status = (response as? HTTPURLResponse)?.statusCode ?? 0
            let answer: [String: Any] = ["status": status, "text": String(decoding: data ?? Data(), as: UTF8.self)]
            reply(.success(answer))
        }.resume()
    }

    /// Имена и коды те же, что у Node: по ним openRouterClient.js выбирает текст ошибки.
    private static func describe(_ error: Error) -> HostError {
        let message = error.localizedDescription
        switch (error as? URLError)?.code ?? .unknown {
        case .timedOut:
            return HostError(message: message, name: "TimeoutError")
        case .notConnectedToInternet, .cannotFindHost, .cannotConnectToHost, .networkConnectionLost, .dnsLookupFailed:
            return HostError(message: message, code: "ENOTFOUND")
        default:
            return HostError(message: message)
        }
    }
}
