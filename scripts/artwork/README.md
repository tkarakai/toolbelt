# Artwork

`AppArt.swift` draws ToolBelt's logo, the Fan: blades opening around a hub at the top right.
`main.swift` writes every icon the app uses:

| Files | Where they show |
| --- | --- |
| `icon.iconset`, `dev-icon.iconset` | Dock, Finder, notifications, About; amber for the official app, green for ToolBelt Dev |
| `assets/web-app-icon*.png` | A phone or tablet's home screen (full-bleed: the system applies its own mask) |
| `assets/tray-icon*.png` | The menu bar, plain and with the update marker |

The icons at 16 and 32 px use a larger mark with four blades, so the blades stay apart. The menu
bar glyph also has four. Its update marker replaces the hub and leaves the blades in place.
The plain official glyph is a template image; the others are drawn in their final colors.

Regenerate with `bun run icons` on macOS with Xcode command line tools. The PNGs are checked in;
normal app builds do not need Swift.
