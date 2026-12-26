import Foundation

/// Файлы данных. Что и когда писать, решает src/main/dataStore.js, здесь только операции с диском.
final class DataFolder {
    private static let allowedName = try! NSRegularExpression(
        pattern: #"^data(\.backup-\d{4}-\d{2}-\d{2}|\.(corrupt|conflict)-\d+)?\.json(\.tmp)?$"#
    )
    private static let backupPrefix = "data.backup-"

    private let directory: URL
    private let queue = DispatchQueue(label: "com.focusforge.data")

    init(directory: URL) {
        self.directory = directory
    }

    func handle(_ name: String, body: [String: Any], reply: @escaping HostBridge.Reply) {
        queue.async {
            reply(Result { try self.perform(name, body: body) })
        }
    }

    private func perform(_ name: String, body: [String: Any]) throws -> Any? {
        switch name {
        case "data.prepare":
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
            return nil
        case "data.read":
            return try read(try url(body["file"]))
        case "data.write":
            guard let text = body["text"] as? String else {
                throw HostError(message: "Нет текста для записи", code: "EINVAL")
            }
            try write(text, to: try url(body["file"]))
            return nil
        case "data.rename":
            let (from, to) = (try url(body["from"]), try url(body["to"]))
            guard rename(from.path, to.path) == 0 else {
                throw HostError(message: String(cString: strerror(errno)), code: "EIO")
            }
            return nil
        case "data.list":
            return try FileManager.default.contentsOfDirectory(atPath: directory.path)
        case "data.removeBackup":
            // Удалять можно только старые резервные копии.
            let file = try url(body["file"])
            guard file.lastPathComponent.hasPrefix(Self.backupPrefix) else {
                throw HostError(message: "Удаление запрещено", code: "EPERM")
            }
            try FileManager.default.removeItem(at: file)
            return nil
        default:
            throw HostError(message: "Неизвестный вызов: \(name)")
        }
    }

    /// Страница называет только файл, и только из известного набора: выйти из папки нельзя.
    private func url(_ value: Any?) throws -> URL {
        let name = (value as? String ?? "").components(separatedBy: "/").last ?? ""
        let range = NSRange(name.startIndex..., in: name)
        guard Self.allowedName.firstMatch(in: name, range: range) != nil else {
            throw HostError(message: "Недопустимое имя файла", code: "EINVAL")
        }
        return directory.appendingPathComponent(name)
    }

    private func read(_ url: URL) throws -> String {
        do {
            return String(decoding: try Data(contentsOf: url), as: UTF8.self)
        } catch CocoaError.fileReadNoSuchFile {
            throw HostError(message: "Файл не найден", code: "ENOENT")
        }
    }

    /// Возвращается, когда данные уже на диске: следом dataStore.js делает rename.
    private func write(_ text: String, to url: URL) throws {
        try Data(text.utf8).write(to: url)
        let handle = try FileHandle(forWritingTo: url)
        defer { handle.closeFile() }
        // Обычный fsync на macOS оставляет данные в кэше диска.
        guard fcntl(handle.fileDescriptor, F_FULLFSYNC) == 0 else {
            throw HostError(message: String(cString: strerror(errno)), code: "EIO")
        }
    }
}
