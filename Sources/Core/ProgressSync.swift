import Foundation

/// Exchanges review progress with a shared folder (iCloud Drive), card by card.
/// Runs off the main thread: iCloud may have to download the file first.
enum ProgressSync {
    static let fileName = "progress.json"

    enum SyncError: Error, LocalizedError {
        case noAccess, notDownloaded, unreadable
        var errorDescription: String? {
            switch self {
            case .noAccess: "KarteiKarte can't open the progress folder any more. Choose it again."
            case .notDownloaded: "iCloud hasn't downloaded the shared progress yet. Check your internet connection and try again."
            case .unreadable: "The shared progress file couldn't be read, so nothing was changed in it."
            }
        }
    }

    /// Merges `mine` with the folder's file, writes the result back if it adds anything, and returns it.
    static func exchange(_ mine: ProgressFile, folder: URL) throws -> ProgressFile {
        let ok = folder.startAccessingSecurityScopedResource()
        defer { if ok { folder.stopAccessingSecurityScopedResource() } }
        let fm = FileManager.default
        guard fm.isReadableFile(atPath: folder.path) else { throw SyncError.noAccess }
        let url = folder.appendingPathComponent(fileName)
        let coordinator = NSFileCoordinator()
        var coordinationError: NSError?

        // A coordinated read makes iCloud download the newest version first.
        coordinator.coordinate(readingItemAt: url, options: [], error: &coordinationError) { _ in }
        if fm.fileExists(atPath: folder.appendingPathComponent(".\(fileName).icloud").path) { throw SyncError.notDownloaded }

        coordinationError = nil
        var result: Result<ProgressFile, Error> = .failure(SyncError.noAccess)
        coordinator.coordinate(writingItemAt: url, options: .forMerging, error: &coordinationError) { u in
            result = Result {
                var merged = mine
                var addsSomething = true
                if fm.fileExists(atPath: u.path) {
                    // Never overwrite a file that can't be read: it may hold the other device's reviews.
                    guard let remote = Store.load(ProgressFile.self, u) else { throw SyncError.unreadable }
                    addsSomething = mine.hasNews(for: remote)
                    merged.merge(remote)
                }
                // Both devices saved at once: iCloud keeps the loser as a conflict version. Merge those too.
                let conflicts = NSFileVersion.unresolvedConflictVersionsOfItem(at: u) ?? []
                for v in conflicts {
                    if let other = Store.load(ProgressFile.self, v.url) { merged.merge(other) }
                }
                if addsSomething || !conflicts.isEmpty { try Store.encode(merged).write(to: u, options: .atomic) }
                conflicts.forEach { $0.isResolved = true }
                return merged
            }
        }
        if let coordinationError { throw coordinationError }
        return try result.get()
    }
}
