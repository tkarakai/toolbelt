import AppKit
import SwiftUI

/// ToolBelt's artwork, drawn in code: the Fan, blades opening around a hub at the top right. The
/// app icon and the menu bar glyph share the shape; an alert turns the glyph's hub into a "!".
/// All drawing uses a top-left origin.
enum AppArt {
    // ── shape ─────────────────────────────────────────────────────────────
    // The mark's one geometry, in the app icon's 1024 space. Every size draws it at the same
    // proportions: five blades a quarter turn around the hub.
    static let hub = CGPoint(x: 716, y: 306)
    static let hubRadius: CGFloat = 88
    static let bladeCount = 5
    /// The direction of blade `i`, from left of the hub (180°) round to below it (90°).
    static func angle(_ i: Int) -> CGFloat { (180 - 90 * CGFloat(i) / CGFloat(bladeCount - 1)) * .pi / 180 }
    static func fromHub(_ i: Int, _ distance: CGFloat) -> CGPoint {
        CGPoint(x: hub.x + cos(angle(i)) * distance, y: hub.y + sin(angle(i)) * distance)
    }
    /// Blade `i`: a capsule that widens outwards.
    static func blade(_ i: Int) -> CGPath {
        let from: CGFloat = 176, to: CGFloat = 442, inner: CGFloat = 26, outer: CGFloat = 66
        let t = angle(i), s = acos((inner - outer) / (to - from))
        let path = CGMutablePath()
        path.addArc(center: fromHub(i, from), radius: inner, startAngle: t + s, endAngle: t - s, clockwise: false)
        path.addArc(center: fromHub(i, to), radius: outer, startAngle: t - s, endAngle: t + s, clockwise: false)
        path.closeSubpath()
        return path
    }

    static func disc(_ c: CGPoint, _ r: CGFloat) -> CGPath {
        CGPath(ellipseIn: CGRect(x: c.x - r, y: c.y - r, width: 2 * r, height: 2 * r), transform: nil)
    }

    // ── menu bar ──────────────────────────────────────────────────────────
    /// The one-colour glyph in an 18-pt square. `alert` replaces the hub with a larger disc that
    /// has "!" cut out of it; the blades stay where they are and are trimmed to clear it.
    static func drawMenuBarGlyph(_ ctx: CGContext, alert: Bool, color: NSColor) {
        // The marker's centre: as near the corner as its radius allows.
        let c = CGPoint(x: 14, y: 4), r: CGFloat = 4, scale: CGFloat = 0.0274
        ctx.setFillColor(color.cgColor)
        ctx.saveGState()
        ctx.translateBy(x: c.x, y: c.y); ctx.scaleBy(x: scale, y: scale); ctx.translateBy(x: -hub.x, y: -hub.y)
        for i in 0..<bladeCount { ctx.addPath(blade(i)); ctx.fillPath() }
        if !alert { ctx.addPath(disc(hub, hubRadius)); ctx.fillPath() }
        ctx.restoreGState()
        guard alert else { return }
        ctx.setBlendMode(.clear)
        ctx.addPath(disc(c, r + 1)); ctx.fillPath()
        ctx.setBlendMode(.normal)
        ctx.addPath(disc(c, r)); ctx.fillPath()
        ctx.setBlendMode(.clear)
        ctx.addPath(CGPath(roundedRect: CGRect(x: c.x - 0.75, y: c.y - 2.5, width: 1.5, height: 3), cornerWidth: 0.75, cornerHeight: 0.75, transform: nil))
        ctx.addPath(disc(CGPoint(x: c.x, y: c.y + 1.85), 0.85))
        ctx.fillPath()
        ctx.setBlendMode(.normal)
    }

    /// The glyph's width in points with the ear beside it.
    static let earWidth: CGFloat = 30
    /// Lucide's ear, right of the 18-pt glyph: the Mac listens for a call word.
    static func drawEar(_ ctx: CGContext, color: NSColor) {
        let path = CGMutablePath()
        path.move(to: CGPoint(x: 6, y: 8.5))
        path.addArc(center: CGPoint(x: 12.5, y: 8.5), radius: 6.5, startAngle: .pi, endAngle: 2 * .pi, clockwise: false)
        path.addCurve(to: CGPoint(x: 13, y: 18.5), control1: CGPoint(x: 19, y: 14.5), control2: CGPoint(x: 13, y: 14.5))
        path.addArc(center: CGPoint(x: 9.5, y: 18.5), radius: 3.5, startAngle: 0, endAngle: .pi, clockwise: false)
        path.move(to: CGPoint(x: 15, y: 8.5))
        path.addArc(center: CGPoint(x: 12.5, y: 8.5), radius: 2.5, startAngle: 0, endAngle: -.pi, clockwise: true)
        path.addLine(to: CGPoint(x: 10, y: 9.5))
        path.addArc(center: CGPoint(x: 10, y: 11.5), radius: 2, startAngle: -.pi / 2, endAngle: .pi / 2, clockwise: false)
        ctx.saveGState()
        ctx.translateBy(x: 17.5, y: 1.8); ctx.scaleBy(x: 0.6, y: 0.6)
        ctx.addPath(path)
        ctx.setStrokeColor(color.cgColor); ctx.setLineWidth(2.3); ctx.setLineCap(.round); ctx.setLineJoin(.round)
        ctx.strokePath()
        ctx.restoreGState()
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
    /// `small` is for 16 and 32 px: the same mark, larger in its tile.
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
        let k = tile.width / 1024 * (small ? 1.2 : 1)
        ctx.translateBy(x: 512, y: 512); ctx.scaleBy(x: k, y: k); ctx.translateBy(x: -506, y: -516)
        for (i, fill) in c.blades.enumerated() {
            ctx.saveGState()
            ctx.addPath(blade(i)); ctx.clip()
            ctx.drawLinearGradient(gradient([(0, color(c.root)), (0.45, color(fill)), (1, color(fill))]), start: fromHub(i, 150), end: fromHub(i, 520), options: beyond)
            ctx.restoreGState()
        }
        ctx.addPath(disc(hub, hubRadius)); ctx.setFillColor(color(c.hub)); ctx.fillPath()
        ctx.restoreGState()
    }

    // ── files ─────────────────────────────────────────────────────────────
    /// Write a square PNG, drawing in a `units`-wide space with a top-left origin.
    /// `wide`: the width in units, for a picture that isn't square.
    static func write(_ url: URL, px: Int, units: CGFloat, wide: CGFloat? = nil, _ draw: (CGContext) -> Void) throws {
        guard let ctx = CGContext(data: nil, width: Int(CGFloat(px) * (wide ?? units) / units), height: px, bitsPerComponent: 8, bytesPerRow: 0, space: space, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { throw CocoaError(.fileWriteUnknown) }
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
