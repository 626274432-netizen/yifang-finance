import Foundation
import Vision
import AppKit
import PDFKit

let url = URL(fileURLWithPath: CommandLine.arguments[1])
func readImage(_ image: CGImage) throws -> String {
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    request.recognitionLanguages = ["zh-Hans", "en-US"]
    try VNImageRequestHandler(cgImage: image).perform([request])
    return (request.results ?? []).compactMap { $0.topCandidates(1).first?.string }.joined(separator: "\n")
}
if let document = PDFDocument(url: url) {
    for index in 0..<min(document.pageCount, 5) {
        guard let page = document.page(at: index) else { continue }
        if let text = page.string, !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { print(text) }
        else {
            let thumb = page.thumbnail(of: NSSize(width: 1500, height: 1900), for: .mediaBox)
            if let bitmap = thumb.cgImage(forProposedRect: nil, context: nil, hints: nil) { print(try readImage(bitmap)) }
        }
    }
} else if let image = NSImage(contentsOf: url), let bitmap = image.cgImage(forProposedRect: nil, context: nil, hints: nil) {
    print(try readImage(bitmap))
} else { exit(2) }

