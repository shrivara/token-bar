import Foundation

/// Downloads only the public pricing catalog; no usage data is sent.
public struct PricingCatalogStore {
    public struct Snapshot {
        public let catalog: PricingCatalog
        public let updatedAt: Date?
    }

    private static let source = URL(string: "https://models.dev/api.json")!
    private let cacheFile: URL

    public init(cacheDirectory: URL? = nil) {
        let directory = cacheDirectory ?? FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("Token Bar", isDirectory: true)
        cacheFile = directory.appendingPathComponent("model-pricing.json")
    }

    public func cachedSnapshot() -> Snapshot? {
        guard let data = try? Data(contentsOf: cacheFile),
              let catalog = try? Self.decodeCatalog(data) else { return nil }
        return Snapshot(catalog: catalog, updatedAt: cacheModificationDate())
    }

    public func refresh(using session: URLSession = .shared) async throws -> Snapshot {
        let request = URLRequest(url: Self.source, cachePolicy: .reloadIgnoringLocalCacheData,
                                 timeoutInterval: 30)
        let (data, response) = try await session.data(for: request)
        guard let http = response as? HTTPURLResponse, http.statusCode == 200 else {
            throw URLError(.badServerResponse)
        }
        return try saveDownload(data)
    }

    func saveDownload(_ data: Data) throws -> Snapshot {
        let normalized = try Self.normalize(data)
        let catalog = try Self.decodeCatalog(normalized)
        try FileManager.default.createDirectory(at: cacheFile.deletingLastPathComponent(),
                                                withIntermediateDirectories: true)
        // A failed refresh must not overwrite the last usable snapshot.
        try normalized.write(to: cacheFile, options: .atomic)
        return Snapshot(catalog: catalog, updatedAt: cacheModificationDate() ?? Date())
    }

    private func cacheModificationDate() -> Date? {
        let attributes = try? FileManager.default.attributesOfItem(atPath: cacheFile.path)
        return attributes?[.modificationDate] as? Date
    }

    private static func decodeCatalog(_ data: Data) throws -> PricingCatalog {
        let catalog = try JSONDecoder().decode(PricingCatalog.self, from: data)
        guard catalog.providers.values.contains(where: { !$0.models.isEmpty }) else {
            throw URLError(.cannotParseResponse)
        }
        return catalog
    }

    // Match the bundled snapshot generator, including OpenCode's model-mode IDs.
    private static func normalize(_ data: Data) throws -> Data {
        typealias Object = [String: Any]
        guard let upstream = try JSONSerialization.jsonObject(with: data) as? [String: Object] else {
            throw URLError(.cannotParseResponse)
        }
        var providers: [String: Object] = [:]
        for (provider, value) in upstream {
            guard let models = value["models"] as? [String: Object] else {
                throw URLError(.cannotParseResponse)
            }
            var base: [String: Object] = [:]
            var modes: [String: Object] = [:]
            for (id, model) in models {
                let cost = model["cost"] as? Object
                base[id] = cost
                let experimental = model["experimental"] as? Object
                for (mode, variant) in experimental?["modes"] as? [String: Object] ?? [:] {
                    let merged = (cost ?? [:]).merging(variant["cost"] as? Object ?? [:]) { _, override in override }
                    if merged["input"] is NSNumber, merged["output"] is NSNumber {
                        modes["\(id)-\(mode)"] = merged
                    }
                }
            }
            providers[provider] = ["models": modes.merging(base) { _, explicit in explicit }]
        }
        return try JSONSerialization.data(withJSONObject: [
            "source": source.absoluteString, "license": "MIT (c) models.dev", "providers": providers,
        ])
    }
}
