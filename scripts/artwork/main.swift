import AppKit

// Write ToolBelt's icons to the paths the app build uses.
do {
    try AppArt.writeIconset("icon.iconset", AppArt.official)
    try AppArt.writeIconset("dev-icon.iconset", AppArt.dev)
    try FileManager.default.createDirectory(atPath: "assets", withIntermediateDirectories: true)
    try AppArt.writeWebAppIcons("assets/web-app-icon", AppArt.official)
    try AppArt.writeWebAppIcons("assets/web-app-icon-dev", AppArt.dev)
    for (name, px, alert, color) in [
        ("tray-icon.png", 18, false, NSColor.black),
        ("tray-icon@2x.png", 36, false, .black),
        ("tray-icon-dev@2x.png", 36, false, AppArt.devGlyph),
        ("tray-icon-update-light@2x.png", 36, true, .black),
        ("tray-icon-update-dark@2x.png", 36, true, .white),
        ("tray-icon-dev-update-light@2x.png", 36, true, AppArt.devGlyph),
        ("tray-icon-dev-update-dark@2x.png", 36, true, AppArt.devGlyph),
    ] as [(String, Int, Bool, NSColor)] {
        try AppArt.write(URL(fileURLWithPath: "assets/\(name)"), px: px, units: 18) { AppArt.drawMenuBarGlyph($0, alert: alert, color: color) }
        // The same with an ear beside it, while the Mac listens for a call word.
        guard px == 36 else { continue }
        try AppArt.write(URL(fileURLWithPath: "assets/\(name.replacingOccurrences(of: "@2x", with: "-ear@2x"))"), px: px, units: 18, wide: AppArt.earWidth) {
            AppArt.drawMenuBarGlyph($0, alert: alert, color: color)
            AppArt.drawEar($0, color: color)
        }
    }
} catch {
    FileHandle.standardError.write(Data("render-icons failed: \(error)\n".utf8))
    exit(1)
}
