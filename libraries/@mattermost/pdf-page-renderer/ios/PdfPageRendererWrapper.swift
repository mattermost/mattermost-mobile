import Foundation
import PDFKit
import UIKit

@objc public class PdfPageRendererWrapper: NSObject {
    // Caps the image's width and height in pixels: at most 2048 x 4096, about 32 MB.
    private static let maxPixelWidth: CGFloat = 2048
    private static let maxPixelHeight: CGFloat = 4096

    // Draws the PDF's first page as a PNG next to the PDF, `width` points wide at the
    // screen's `scale`, and returns its file URL, size in points and the page count.
    @objc public static func renderFirstPage(path: String, width: Double, scale: CGFloat) throws -> [String: Any] {
        guard let document = PDFDocument(url: URL(fileURLWithPath: path)) else {
            throw failure("RENDER_FAILED", "The PDF could not be opened.")
        }
        if document.isLocked {
            throw failure("PASSWORD_REQUIRED", "The PDF is password-protected.")
        }
        guard let page = document.page(at: 0) else {
            throw failure("RENDER_FAILED", "The PDF has no pages.")
        }

        // The crop box is the visible page, as viewers and Android's pdfium show it. A page rotated by
        // 90 or 270 degrees is drawn on its side.
        let bounds = page.bounds(for: .cropBox)
        let sideways = page.rotation % 180 != 0
        let pageWidth = sideways ? bounds.height : bounds.width
        let pageHeight = sideways ? bounds.width : bounds.height
        guard pageWidth > 0, pageHeight > 0, width > 0 else {
            throw failure("RENDER_FAILED", "The page has no size.")
        }

        // thumbnail(of:) takes points and draws at the screen's scale. Capped in both directions, so a
        // very wide or very tall page can't exhaust memory.
        let pointWidth = min(CGFloat(width), maxPixelWidth / scale, (maxPixelHeight / scale) * pageWidth / pageHeight)
        let image = page.thumbnail(of: CGSize(width: pointWidth, height: pointWidth * pageHeight / pageWidth), for: .cropBox)
        guard let png = image.pngData() else {
            throw failure("RENDER_FAILED", "The page could not be drawn.")
        }

        let file = try outputFile(path: path, pixelWidth: Int(pointWidth * scale))
        try png.write(to: file, options: .atomic)

        return [
            "uri": file.absoluteString,
            "width": image.size.width,
            "height": image.size.height,
            "pageCount": document.pageCount,
        ]
    }

    // Saved next to the PDF, so whatever clears the PDF's folder clears the page too. One file
    // per PDF and width, so drawing the same page again replaces it.
    private static func outputFile(path: String, pixelWidth: Int) throws -> URL {
        let pdf = URL(fileURLWithPath: path)
        let name = pdf.deletingPathExtension().lastPathComponent
        return pdf.deletingLastPathComponent().appendingPathComponent("\(name)-page1-\(pixelWidth).png")
    }

    private static func failure(_ code: String, _ message: String) -> NSError {
        return NSError(domain: "PdfPageRenderer", code: 0, userInfo: [NSLocalizedDescriptionKey: message, "code": code])
    }
}
