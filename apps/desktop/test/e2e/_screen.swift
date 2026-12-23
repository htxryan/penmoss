// Temporary (never merged): gives the hosted Mac's display its largest mode at least W wide.
import CoreGraphics
import Foundation
let d = CGMainDisplayID()
let o = [kCGDisplayShowDuplicateLowResolutionModes: kCFBooleanTrue] as CFDictionary
let modes = (CGDisplayCopyAllDisplayModes(d, o) as? [CGDisplayMode]) ?? []
for m in modes { print(m.width, m.height, m.pixelWidth, m.pixelHeight, m.refreshRate) }
let now = CGDisplayCopyDisplayMode(d)!
print("now", now.width, now.height, now.pixelWidth, now.pixelHeight)
let best = modes.filter { $0.width >= 1920 && $0.width <= 2560 && $0.height >= 1080 }.sorted { ($0.width, -$0.pixelWidth) < ($1.width, -$1.pixelWidth) }.first
if let b = best {
  var c: CGDisplayConfigRef?
  CGBeginDisplayConfiguration(&c)
  CGConfigureDisplayWithDisplayMode(c, d, b, nil)
  print("set", CGCompleteDisplayConfiguration(c, .permanently).rawValue, b.width, b.height, b.pixelWidth)
} else { print("no mode big enough") }
