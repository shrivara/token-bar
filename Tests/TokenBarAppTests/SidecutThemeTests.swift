import AppKit
import XCTest
import TokenBarCore
@testable import token_bar

final class SidecutThemeTests: XCTestCase {
    func testThemeSelectionRoundTripsAndKeepsSystemAsDefault() async throws {
        try await MainActor.run {
            let suiteName = "TokenBar.SidecutThemeTests.\(UUID())"
            let defaults = try XCTUnwrap(UserDefaults(suiteName: suiteName))
            defer { defaults.removePersistentDomain(forName: suiteName) }

            XCTAssertEqual(PanelTheme.load(from: defaults), .system)
            for (theme, appearance) in [(PanelTheme.sidecutLight, NSAppearance.Name.aqua),
                                        (.sidecutDark, .darkAqua)] {
                defaults.set(theme.rawValue, forKey: "theme")
                XCTAssertEqual(PanelTheme.load(from: defaults), theme)
                XCTAssertEqual(theme.chromeAppearance?.name, appearance)
            }
        }
    }

    func testBannerIsOnlyAddedForSidecutAndRendersInTheSnapshot() async throws {
        try await MainActor.run {
            NSApplication.shared.setActivationPolicy(.accessory)
            let app = AppDelegate()
            for theme in [PanelTheme.system, .sidecutLight, .sidecutDark, .githubLight] {
                app.panelTheme = theme
                app.ensurePanelSkeleton()
                app.buildPanelContent(total: Agg(), active: [])
                let panel = try XCTUnwrap(app.panelView)
                if theme == .sidecutLight || theme == .sidecutDark {
                    let banner = try XCTUnwrap(panel.arrangedSubviews.first as? SidecutBannerView)
                    let snapshot = try XCTUnwrap(app.panelSnapshot())
                    XCTAssertEqual(banner.frame.height, 42, accuracy: 0.5)
                    // Sample the flat violet fill, away from the title and the chart mark.
                    let x = Int(banner.frame.midX * CGFloat(snapshot.pixelsWide) / panel.bounds.width)
                    let y = Int((panel.bounds.maxY - banner.frame.midY) * CGFloat(snapshot.pixelsHigh)
                                / panel.bounds.height)
                    let pixel = try XCTUnwrap(snapshot.colorAt(x: x, y: y)?.usingColorSpace(.sRGB))
                    XCTAssertGreaterThan(pixel.blueComponent, pixel.redComponent + 0.25)
                    XCTAssertGreaterThan(pixel.redComponent, pixel.greenComponent + 0.1)
                } else {
                    XCTAssertFalse(panel.arrangedSubviews.contains { $0 is SidecutBannerView })
                }
            }
        }
    }
}
