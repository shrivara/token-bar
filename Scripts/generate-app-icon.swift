#!/usr/bin/env swift

import AppKit
import Foundation

private let canvas: CGFloat = 1024

private func color(_ hex: UInt32) -> CGColor {
    CGColor(red: CGFloat((hex >> 16) & 0xff) / 255,
            green: CGFloat((hex >> 8) & 0xff) / 255,
            blue: CGFloat(hex & 0xff) / 255,
            alpha: 1)
}

private func render(pixels: Int) throws -> Data {
    guard let rep = NSBitmapImageRep(bitmapDataPlanes: nil,
                                     pixelsWide: pixels,
                                     pixelsHigh: pixels,
                                     bitsPerSample: 8,
                                     samplesPerPixel: 4,
                                     hasAlpha: true,
                                     isPlanar: false,
                                     colorSpaceName: .deviceRGB,
                                     bytesPerRow: 0,
                                     bitsPerPixel: 0),
          let graphics = NSGraphicsContext(bitmapImageRep: rep)
    else { throw CocoaError(.fileWriteUnknown) }

    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = graphics
    let context = graphics.cgContext
    context.clear(CGRect(x: 0, y: 0, width: CGFloat(pixels), height: CGFloat(pixels)))
    context.scaleBy(x: CGFloat(pixels) / canvas, y: CGFloat(pixels) / canvas)
    context.setAllowsAntialiasing(true)
    context.setShouldAntialias(true)

    let tileRect = CGRect(x: 76, y: 76, width: 872, height: 872)
    let tile = CGPath(roundedRect: tileRect, cornerWidth: 196, cornerHeight: 196,
                      transform: nil)

    context.addPath(tile)
    context.setFillColor(color(0x5822C4))
    context.fillPath()

    // A dashboard card with Sidecut's diagonal edge, drawn entirely as paths.
    let card = CGMutablePath()
    card.move(to: CGPoint(x: 236, y: 245))
    card.addLine(to: CGPoint(x: 776, y: 365))
    card.addLine(to: CGPoint(x: 776, y: 680))
    card.addQuadCurve(to: CGPoint(x: 709, y: 747), control: CGPoint(x: 776, y: 747))
    card.addLine(to: CGPoint(x: 303, y: 747))
    card.addQuadCurve(to: CGPoint(x: 236, y: 680), control: CGPoint(x: 236, y: 747))
    card.closeSubpath()

    context.saveGState()
    context.translateBy(x: 30, y: -29)
    context.addPath(card)
    context.setFillColor(color(0x291449))
    context.fillPath()
    context.restoreGState()
    context.addPath(card)
    context.setFillColor(color(0xFFCF40))
    context.fillPath()

    context.setFillColor(color(0x291449))
    for (index, height) in [CGFloat(94), 155, 224].enumerated() {
        let rect = CGRect(x: 335 + CGFloat(index) * 120, y: 424, width: 92, height: height)
        context.addPath(CGPath(roundedRect: rect, cornerWidth: 22, cornerHeight: 22,
                               transform: nil))
        context.fillPath()
    }

    NSGraphicsContext.restoreGraphicsState()
    guard let png = rep.representation(using: .png, properties: [:])
    else { throw CocoaError(.fileWriteUnknown) }
    return png
}

let arguments = CommandLine.arguments
guard (2...3).contains(arguments.count) else {
    fputs("usage: generate-app-icon.swift OUTPUT.icns [PREVIEW.png]\n", stderr)
    exit(2)
}

let output = URL(fileURLWithPath: arguments[1]).standardizedFileURL
let manager = FileManager.default
try manager.createDirectory(at: output.deletingLastPathComponent(),
                            withIntermediateDirectories: true)
let iconset = manager.temporaryDirectory
    .appendingPathComponent("TokenBar-\(UUID().uuidString).iconset", isDirectory: true)
try manager.createDirectory(at: iconset, withIntermediateDirectories: true)
defer { try? manager.removeItem(at: iconset) }

let variants: [(String, Int)] = [
    ("icon_16x16.png", 16), ("icon_16x16@2x.png", 32),
    ("icon_32x32.png", 32), ("icon_32x32@2x.png", 64),
    ("icon_128x128.png", 128), ("icon_128x128@2x.png", 256),
    ("icon_256x256.png", 256), ("icon_256x256@2x.png", 512),
    ("icon_512x512.png", 512), ("icon_512x512@2x.png", 1024),
]
for (name, pixels) in variants {
    try render(pixels: pixels).write(to: iconset.appendingPathComponent(name), options: .atomic)
}

let iconutil = Process()
iconutil.executableURL = URL(fileURLWithPath: "/usr/bin/iconutil")
iconutil.arguments = ["--convert", "icns", "--output", output.path, iconset.path]
try iconutil.run()
iconutil.waitUntilExit()
guard iconutil.terminationStatus == 0 else { exit(iconutil.terminationStatus) }
print("Generated \(output.path)")

if arguments.count == 3 {
    let preview = URL(fileURLWithPath: arguments[2]).standardizedFileURL
    try manager.createDirectory(at: preview.deletingLastPathComponent(),
                                withIntermediateDirectories: true)
    try render(pixels: 256).write(to: preview, options: .atomic)
    print("Generated \(preview.path)")
}
