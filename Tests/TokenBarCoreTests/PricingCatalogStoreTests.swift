import XCTest
@testable import TokenBarCore

final class PricingCatalogStoreTests: XCTestCase {
    private func makeCacheDirectory() -> URL {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        addTeardownBlock { try? FileManager.default.removeItem(at: directory) }
        return directory
    }

    private let upstream = Data("""
        {"test-provider":{"models":{
            "model":{"cost":{"input":2,"output":8,"cache_read":0.2},"experimental":{"modes":{
                "fast":{"cost":{"output":16}}, "explicit":{"cost":{"output":32}}
            }}},
            "model-explicit":{"cost":{"input":5,"output":10}},
            "unpriced":{"experimental":{"modes":{
                "partial":{"cost":{"output":1}}, "full":{"cost":{"input":1,"output":2}}
            }}}
        }}}
        """.utf8)

    func testDownloadNormalizesPricesAndPersistsTheCatalog() throws {
        let directory = makeCacheDirectory()
        let store = PricingCatalogStore(cacheDirectory: directory)
        XCTAssertNil(store.cachedSnapshot())

        let snapshot = try store.saveDownload(upstream)
        let updatedAt = try XCTUnwrap(snapshot.updatedAt)
        XCTAssertEqual(updatedAt.timeIntervalSinceNow, 0, accuracy: 5)
        let result = snapshot.catalog
        let fast = try XCTUnwrap(result.model(provider: "test-provider", id: "model-fast"))
        XCTAssertEqual(fast.input, 2)
        XCTAssertEqual(fast.output, 16)
        XCTAssertEqual(fast.cacheRead, 0.2)
        XCTAssertEqual(result.model(provider: "test-provider", id: "model-explicit")?.output, 10)
        XCTAssertEqual(result.model(provider: "test-provider", id: "unpriced-full")?.output, 2)
        XCTAssertNil(result.model(provider: "test-provider", id: "unpriced-partial"))
        XCTAssertNil(result.model(provider: "test-provider", id: "unpriced"))

        let reopened = try XCTUnwrap(PricingCatalogStore(cacheDirectory: directory).cachedSnapshot())
        XCTAssertEqual(reopened.updatedAt, updatedAt)
        XCTAssertEqual(reopened.catalog.model(provider: "test-provider", id: "model-fast")?.output, 16)
    }

    func testInvalidDownloadsDoNotReplaceLastGoodCatalog() throws {
        let store = PricingCatalogStore(cacheDirectory: makeCacheDirectory())
        let saved = try store.saveDownload(upstream)

        for invalid in ["not JSON", "{}", #"{"empty":{"models":{}}}"#,
                        #"{"broken":{"models":{"model":{"cost":{"input":1}}}}}"#] {
            XCTAssertThrowsError(try store.saveDownload(Data(invalid.utf8)))
            let cached = try XCTUnwrap(store.cachedSnapshot())
            XCTAssertEqual(cached.updatedAt, saved.updatedAt)
            XCTAssertEqual(cached.catalog.model(provider: "test-provider", id: "model")?.input, 2)
        }
    }

    func testCorruptCacheIsIgnored() throws {
        let directory = makeCacheDirectory()
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        try Data("invalid cache".utf8).write(to: directory.appendingPathComponent("model-pricing.json"))

        XCTAssertNil(PricingCatalogStore(cacheDirectory: directory).cachedSnapshot())
        XCTAssertNotNil(PricingCatalog.bundled)
    }
}
