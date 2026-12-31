# Artwork

`AppArt.swift` draws ToolBelt's logo, the Fan: blades opening around a hub at the top right.
`main.swift` writes every icon the app uses:

| Files | Where they show |
| --- | --- |
| `icon.iconset`, `dev-icon.iconset` | Dock, Finder, notifications, About; amber for the official app, green for ToolBelt Dev |
| `assets/web-app-icon*.png` | A phone or tablet's home screen (full-bleed: the system applies its own mask) |
| `assets/tray-icon*.png` | The menu bar, plain and with the update marker; `-ear` has an ear beside it, while the Mac listens for a call word |

Every size draws the same five blades at the same proportions; the icons at 16 and 32 px only
make the mark larger in its tile. The menu bar's update marker replaces the hub and is larger than
it: the blades stay in place, trimmed to leave a gap around it.
The plain official glyph, with or without the ear, is a template image; the others are drawn in their final colors.

Regenerate with `bun run icons` on macOS with Xcode command line tools. The PNGs are checked in;
normal app builds do not need Swift.
