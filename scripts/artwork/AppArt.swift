import AppKit
import SwiftUI

/// ToolBelt's artwork, drawn in code: the Fan, blades opening around a hub at the top right. The
/// app icon and the menu bar glyph share the shape; an alert turns the glyph's hub into a "!".
/// All drawing uses a top-left origin.
enum AppArt {
    // ── shape ─────────────────────────────────────────────────────────────
    /// A capsule from `from` to `to` (distances from the hub) at `degrees`, widening outwards.
    static func blade(hub: CGPoint, degrees: CGFloat, from: CGFloat, to: CGFloat, inner: CGFloat, outer: CGFloat) -> CGPath {
        let t = degrees * .pi / 180
        func at(_ d: CGFloat) -> CGPoint { CGPoint(x: hub.x + cos(t) * d, y: hub.y + sin(t) * d) }
        let a = at(from), b = at(to), s = acos((inner - outer) / (to - from))
        let path = CGMutablePath()
        path.addArc(center: a, radius: inner, startAngle: t + s, endAngle: t - s, clockwise: false)
        path.addArc(center: b, radius: outer, startAngle: t - s, endAngle: t + s, clockwise: false)
        path.closeSubpath()
        return path
    }

    static func disc(_ c: CGPoint, _ r: CGFloat) -> CGPath {
        CGPath(ellipseIn: CGRect(x: c.x - r, y: c.y - r, width: 2 * r, height: 2 * r), transform: nil)
    }

    // ── menu bar ──────────────────────────────────────────────────────────
    /// The one-colour glyph in an 18-pt square. `alert` replaces the hub with a disc that has "!"
    /// cut out of it, so the blades stay where they are when it appears.
    static func drawMenuBarGlyph(_ ctx: CGContext, alert: Bool, color: NSColor) {
        let hub = CGPoint(x: 13.4, y: 4.6)
        ctx.setFillColor(color.cgColor)
        for i in 0..<4 {
            ctx.addPath(blade(hub: hub, degrees: 180 - CGFloat(i) * 30, from: 6.8, to: 11.5, inner: 1.0, outer: 1.75))
            ctx.fillPath()
        }
        ctx.addPath(disc(hub, alert ? 4.35 : 3.2))
        ctx.fillPath()
        guard alert else { return }
        ctx.setBlendMode(.clear)
        ctx.addPath(CGPath(roundedRect: CGRect(x: hub.x - 0.8, y: hub.y - 2.7, width: 1.6, height: 3.3), cornerWidth: 0.8, cornerHeight: 0.8, transform: nil))
        ctx.addPath(disc(CGPoint(x: hub.x, y: hub.y + 2.05), 0.9))
        ctx.fillPath()
        ctx.setBlendMode(.normal)
    }

    // ── app icon ──────────────────────────────────────────────────────────
    struct Colors {
        /// Background, top and bottom.
        let top, bottom: UInt32
        /// From the blade left of the hub round to the one below it.
        let blades: [UInt32]
        let hub: UInt32
        /// What every blade's colour starts from beside the hub.
        let root: UInt32
    }
    /// Amber: gold to copper on brown.
    static let official = Colors(top: 0x70390B, bottom: 0x221003, blades: [0xFFE07A, 0xFFC043, 0xFF9E2C, 0xEE7A22, 0xC9581C], hub: 0xFFF1D6, root: 0xFFF1D6)
    /// Forest: lime to teal on deep green, so the dev app never looks like the official one.
    static let dev = Colors(top: 0x11604A, bottom: 0x04261C, blades: [0xE6FF6B, 0xABF06A, 0x62DF86, 0x2CC5A0, 0x1C9FB0], hub: 0xFFF8E1, root: 0xF8FFD9)
    /// The dev menu bar glyph: one green that reads on light and dark menu bars.
    static let devGlyph = NSColor(cgColor: color(0x16A06A))!

    static let space = CGColorSpace(name: CGColorSpace.sRGB)!
    static func color(_ hex: UInt32, _ alpha: CGFloat = 1) -> CGColor {
        CGColor(colorSpace: space, components: [CGFloat(hex >> 16 & 255) / 255, CGFloat(hex >> 8 & 255) / 255, CGFloat(hex & 255) / 255, alpha])!
    }
    static func gradient(_ stops: [(CGFloat, CGColor)]) -> CGGradient {
        CGGradient(colorsSpace: space, colors: stops.map(\.1) as CFArray, locations: stops.map(\.0))!
    }
    static let beyond: CGGradientDrawingOptions = [.drawsBeforeStartLocation, .drawsAfterEndLocation]

    /// The icon in a 1024 square. `fullBleed` is for phone home screens: the background fills the
    /// square (the system applies its own mask) and there is no shadow or edge highlight.
    /// `small` is for 16 and 32 px: a larger mark with four stouter blades that stay apart.
    static func drawIcon(_ ctx: CGContext, _ c: Colors, fullBleed: Bool, small: Bool) {
        let tile = fullBleed ? CGRect(x: 0, y: 0, width: 1024, height: 1024) : CGRect(x: 100, y: 100, width: 824, height: 824)
        // The macOS icon grid: an 824-pt continuous-corner square, centred.
        let shape = fullBleed ? CGPath(rect: tile, transform: nil) : RoundedRectangle(cornerRadius: 185, style: .continuous).path(in: tile).cgPath
        if !fullBleed {
            ctx.saveGState()
            // Shadows ignore the transform: scale by hand (y is up in the base space).
            let s = ctx.ctm.a
            ctx.setShadow(offset: CGSize(width: 0, height: -10 * s), blur: 28 * s, color: color(0x000000, 0.35))
            ctx.addPath(shape); ctx.setFillColor(color(c.bottom)); ctx.fillPath()
            ctx.restoreGState()
        }
        ctx.saveGState()
        ctx.addPath(shape); ctx.clip()
        ctx.drawLinearGradient(gradient([(0, color(c.top)), (1, color(c.bottom))]), start: CGPoint(x: 512, y: tile.minY), end: CGPoint(x: 512, y: tile.maxY), options: beyond)
        if !fullBleed && !small {
            ctx.addPath(shape); ctx.setLineWidth(10); ctx.replacePathWithStrokedPath(); ctx.clip()
            ctx.drawLinearGradient(gradient([(0, color(0xFFFFFF, 0.32)), (1, color(0xFFFFFF, 0.04))]), start: CGPoint(x: 512, y: tile.minY), end: CGPoint(x: 512, y: tile.maxY), options: beyond)
        }
        ctx.restoreGState()

        ctx.saveGState()
        let k = tile.width / 1024 * (small ? 1.14 : 1)
        ctx.translateBy(x: 512, y: 512); ctx.scaleBy(x: k, y: k); ctx.translateBy(x: -506, y: -516)
        let hub = CGPoint(x: 716, y: 306)
        let fills = small ? [c.blades[0], c.blades[1], c.blades[2], c.blades[4]] : c.blades
        for (i, fill) in fills.enumerated() {
            let degrees = 180 - 90 * CGFloat(i) / CGFloat(fills.count - 1), t = degrees * .pi / 180
            ctx.saveGState()
            ctx.addPath(blade(hub: hub, degrees: degrees, from: small ? 206 : 176, to: small ? 432 : 442, inner: small ? 42 : 26, outer: small ? 76 : 66)); ctx.clip()
            ctx.drawLinearGradient(gradient([(0, color(c.root)), (0.45, color(fill)), (1, color(fill))]),
                                   start: CGPoint(x: hub.x + cos(t) * 150, y: hub.y + sin(t) * 150), end: CGPoint(x: hub.x + cos(t) * 520, y: hub.y + sin(t) * 520), options: beyond)
            ctx.restoreGState()
        }
        ctx.addPath(disc(hub, small ? 104 : 88)); ctx.setFillColor(color(c.hub)); ctx.fillPath()
        ctx.restoreGState()
    }

    // ── files ─────────────────────────────────────────────────────────────
    /// Write a square PNG, drawing in a `units`-wide space with a top-left origin.
    static func write(_ url: URL, px: Int, units: CGFloat, _ draw: (CGContext) -> Void) throws {
        guard let ctx = CGContext(data: nil, width: px, height: px, bitsPerComponent: 8, bytesPerRow: 0, space: space, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { throw CocoaError(.fileWriteUnknown) }
        ctx.interpolationQuality = .high
        let s = CGFloat(px) / units
        ctx.translateBy(x: 0, y: CGFloat(px)); ctx.scaleBy(x: s, y: -s)
        draw(ctx)
        guard let image = ctx.makeImage(), let png = NSBitmapImageRep(cgImage: image).representation(using: .png, properties: [:]) else { throw CocoaError(.fileWriteUnknown) }
        try png.write(to: url)
    }

    static func writeIconset(_ dir: String, _ colors: Colors) throws {
        try FileManager.default.createDirectory(atPath: dir, withIntermediateDirectories: true)
        for pt in [16, 32, 128, 256, 512] {
            for scale in [1, 2] {
                let px = pt * scale
                try write(URL(fileURLWithPath: "\(dir)/icon_\(pt)x\(pt)\(scale == 2 ? "@2x" : "").png"), px: px, units: 1024) {
                    drawIcon($0, colors, fullBleed: false, small: px <= 32)
                }
            }
        }
    }

    /// The remote-access web app's home-screen icons (docs/remote-access.md).
    static func writeWebAppIcons(_ prefix: String, _ colors: Colors) throws {
        for px in [180, 192, 512] {
            try write(URL(fileURLWithPath: "\(prefix)-\(px).png"), px: px, units: 1024) { drawIcon($0, colors, fullBleed: true, small: false) }
        }
    }
}
