// V8 的安装窗口。Finder 绘制可拖动的图标、应用程序文件夹和文件名。
import AppKit

let w = 640, h = 416
// 给未显示路径栏的访达窗口留出同色底边。
let extra = 36
let bitmap = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: 2*w, pixelsHigh: 2*(h+extra),
    bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
    colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
let context = NSGraphicsContext(bitmapImageRep: bitmap)!
NSGraphicsContext.current = context
let canvas = context.cgContext
canvas.scaleBy(x: 2, y: 2)
context.imageInterpolation = .high
func color(_ hex: Int) -> NSColor {
    NSColor(srgbRed: CGFloat(hex >> 16) / 255, green: CGFloat((hex >> 8) & 255) / 255,
            blue: CGFloat(hex & 255) / 255, alpha: 1)
}
func label(_ text: String, _ y: CGFloat, _ size: CGFloat, _ weight: NSFont.Weight, _ ink: Int) {
    let attributes: [NSAttributedString.Key: Any] = [.font: NSFont.systemFont(ofSize: size, weight: weight), .foregroundColor: color(ink)]
    let title = NSAttributedString(string: text, attributes: attributes)
    title.draw(at: CGPoint(x: 320 - title.size().width/2, y: CGFloat(h) - y - title.size().height/2))
}
let paper = color(0xf8f7f3), ink = color(0x1b1b1a)
paper.setFill()
NSRect(x: 0, y: 0, width: w, height: h+extra).fill()
canvas.translateBy(x: 0, y: CGFloat(extra))
// 与新标签页同样的 9pt 方格，在字标和灯塔的边缘淡出。
canvas.saveGState()
for x in stride(from: 5, to: w, by: 9) {
    for y in stride(from: 2, to: 170, by: 9) {
        let dx = (Double(x) - 389) / 438, dy = (Double(y) - 57) / 129
        let fade = max(0, min(1, 1.22 - dx * dx - dy * dy))
        ink.withAlphaComponent(0.054 * fade).setFill()
        NSRect(x: CGFloat(x), y: CGFloat(h-y), width: 9, height: 0.7).fill()
        NSRect(x: CGFloat(x), y: CGFloat(h-y-9), width: 0.7, height: 9).fill()
    }
}
canvas.setBlendMode(.multiply)
let island = NSImage(contentsOfFile: CommandLine.arguments[1])!
island.draw(in: NSRect(x: 246, y: 270, width: 330, height: 330*845.0/1860), from: .zero, operation: .multiply, fraction: 1)
canvas.restoreGState()
canvas.saveGState()
canvas.translateBy(x: 58, y: 291)
canvas.rotate(by: 2 * .pi / 180)
canvas.scaleBy(x: 1.2, y: 1)
let font = NSFont(name: "SignPainter-HouseScriptSemibold", size: 93)!
let attrs: [NSAttributedString.Key: Any] = [.font: font, .kern: -1.3, .foregroundColor: ink, .strokeWidth: -0.8]
NSAttributedString(string: "Islet", attributes: attrs).draw(at: .zero)
canvas.restoreGState()

let tray = NSBezierPath(roundedRect: NSRect(x: 42, y: 92, width: 556, height: 170), xRadius: 17, yRadius: 17)
canvas.saveGState()
canvas.setShadow(offset: CGSize(width: 0, height: -5), blur: 14, color: color(0x312913).withAlphaComponent(0.065).cgColor)
color(0xfffefa).setFill(); tray.fill()
canvas.restoreGState()
color(0xc7c6bf).setStroke(); tray.lineWidth = 1; tray.stroke()
let arrow = NSBezierPath()
arrow.move(to: CGPoint(x: 294, y: 190)); arrow.line(to: CGPoint(x: 346, y: 190))
arrow.move(to: CGPoint(x: 335, y: 201)); arrow.line(to: CGPoint(x: 346, y: 190)); arrow.line(to: CGPoint(x: 335, y: 179))
arrow.lineCapStyle = .round; arrow.lineJoinStyle = .round; arrow.lineWidth = 2.3
ink.setStroke(); arrow.stroke()
label("将 Islet 拖入右侧的“应用程序”文件夹", 356, 15, .semibold, 0x1b1b1a)
label("复制完成后，推出磁盘映像，再从“应用程序”打开 Islet。", 382, 12.5, .regular, 0x66655f)
context.flushGraphics()
bitmap.size = NSSize(width: w, height: h+extra)
try bitmap.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: CommandLine.arguments[2]))
