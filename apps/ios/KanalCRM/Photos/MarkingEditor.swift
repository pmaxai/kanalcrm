import SwiftUI
import UIKit

/// Zeichnet Markierungen über ein Foto, das in `rect` steht. Wie in Weboberfläche und PDF.
struct MarkingLayer: View {
    let markings: [Marking]
    let rect: CGRect

    var body: some View {
        Canvas { context, _ in
            let longer = max(rect.width, rect.height)
            let style = StrokeStyle(
                lineWidth: max(1, CGFloat(MarkingStyle.strokeWidth) * longer), lineCap: .round, lineJoin: .round)
            for marking in markings {
                let color = SwiftUI.Color(
                    red: marking.color.rgb.red, green: marking.color.rgb.green, blue: marking.color.rgb.blue)
                let points = marking.points.map { MarkingStyle.location($0, in: rect) }
                guard let first = points.first else { continue }
                switch marking.kind {
                case .text:
                    let text = Text(marking.text ?? "")
                        .font(.system(size: CGFloat(MarkingStyle.fontSize) * longer, weight: .bold))
                        .foregroundStyle(color)
                    context.draw(text, at: first, anchor: .topLeading)
                case .ellipse:
                    guard let second = points.last, points.count == 2 else { continue }
                    let frame = CGRect(
                        x: min(first.x, second.x), y: min(first.y, second.y),
                        width: abs(second.x - first.x), height: abs(second.y - first.y))
                    context.stroke(Path(ellipseIn: frame), with: .color(color), style: style)
                case .arrow, .freehand:
                    var path = Path()
                    path.addLines(points)
                    if marking.kind == .arrow, let second = points.last, points.count == 2 {
                        let (left, right) = MarkingStyle.arrowHead(
                            from: first, to: second, length: CGFloat(MarkingStyle.arrowHeadLength) * longer)
                        path.move(to: left)
                        path.addLine(to: second)
                        path.addLine(to: right)
                    }
                    context.stroke(path, with: .color(color), style: style)
                }
            }
        }
        .allowsHitTesting(false)
    }
}

/// Markieren mit Finger oder Apple Pencil: Pfeil, Kreis, Freihand und Text, in Rot, Gelb oder Weiß.
/// Das Original bleibt unverändert; gespeichert wird nur die Ebene darüber. Nach dem Abschluss des
/// Einsatzes zeigt der Editor die Markierungen nur an.
struct MarkingEditor: View {
    let image: UIImage
    let editable: Bool
    let onSave: ([Marking]) -> Void

    @Environment(\.dismiss) private var dismiss
    @State private var markings: [Marking]
    @State private var tool: Marking.Kind = .arrow
    @State private var color: Marking.Color = .red
    @State private var draft: Marking?
    @State private var textAt: Marking.Point?
    @State private var text = ""
    private let initial: [Marking]

    init(image: UIImage, markings: [Marking], editable: Bool, onSave: @escaping ([Marking]) -> Void) {
        self.image = image
        self.editable = editable
        self.onSave = onSave
        self.initial = markings
        _markings = State(initialValue: markings)
    }

    var body: some View {
        NavigationStack {
            GeometryReader { geometry in
                let rect = MarkingStyle.fittedRect(for: image.size, in: geometry.size)
                ZStack(alignment: .topLeading) {
                    Color.black
                    Image(uiImage: image)
                        .resizable()
                        .frame(width: rect.width, height: rect.height)
                        .offset(x: rect.minX, y: rect.minY)
                        .accessibilityLabel("Foto")
                    MarkingLayer(markings: markings + (draft.map { [$0] } ?? []), rect: rect)
                }
                .contentShape(Rectangle())
                .gesture(drawing(in: rect), including: editable ? .all : .none)
            }
            .navigationTitle(editable ? "Markieren" : "Markierungen")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { toolbar }
            .alert("Text", isPresented: textPrompt) {
                TextField("z. B. Fett im Siphon", text: $text)
                Button("Hinzufügen") { addText() }
                Button("Abbrechen", role: .cancel) { textAt = nil }
            }
        }
    }

    @ToolbarContentBuilder
    private var toolbar: some ToolbarContent {
        ToolbarItem(placement: .cancellationAction) {
            Button(editable ? "Abbrechen" : "Schließen") { dismiss() }
        }
        if editable {
            ToolbarItem(placement: .confirmationAction) {
                Button("Fertig") {
                    if markings != initial { onSave(markings) }
                    dismiss()
                }
            }
            ToolbarItemGroup(placement: .bottomBar) {
                Picker("Werkzeug", selection: $tool) {
                    ForEach(Marking.Kind.allCases) { kind in
                        Label(kind.label, systemImage: kind.symbol).tag(kind)
                    }
                }
                .pickerStyle(.segmented)
                Menu {
                    Picker("Farbe", selection: $color) {
                        ForEach(Marking.Color.allCases) { color in
                            Text(color.label).tag(color)
                        }
                    }
                } label: {
                    Label("Farbe: \(color.label)", systemImage: "paintpalette")
                }
                Button("Rückgängig", systemImage: "arrow.uturn.backward") {
                    _ = markings.popLast()
                }
                .disabled(markings.isEmpty)
                Button("Alle löschen", systemImage: "trash", role: .destructive) {
                    markings.removeAll()
                }
                .disabled(markings.isEmpty)
            }
        }
    }

    private var textPrompt: Binding<Bool> {
        Binding(get: { textAt != nil }, set: { if !$0 { textAt = nil } })
    }

    private func drawing(in rect: CGRect) -> some Gesture {
        DragGesture(minimumDistance: 0)
            .onChanged { value in
                guard markings.count < MarkingStyle.maxMarkings else { return }
                let start = MarkingStyle.point(value.startLocation, in: rect)
                let point = MarkingStyle.point(value.location, in: rect)
                switch tool {
                case .text:
                    break
                case .arrow, .ellipse:
                    draft = Marking(kind: tool, color: color, points: [start, point])
                case .freehand:
                    let points = draft?.points ?? [start]
                    draft = Marking(
                        kind: .freehand, color: color, points: MarkingStyle.appending(point, to: points))
                }
            }
            .onEnded { value in
                defer { draft = nil }
                guard markings.count < MarkingStyle.maxMarkings else { return }
                if tool == .text {
                    text = ""
                    textAt = MarkingStyle.point(value.location, in: rect)
                    return
                }
                if let draft, draft.isValid, draft.isBigEnough {
                    markings.append(draft)
                }
            }
    }

    private func addText() {
        defer { textAt = nil }
        guard let textAt else { return }
        let trimmed = String(text.trimmingCharacters(in: .whitespacesAndNewlines).prefix(MarkingStyle.maxTextLength))
        let marking = Marking(kind: .text, color: color, points: [textAt], text: trimmed)
        if marking.isValid { markings.append(marking) }
    }
}
