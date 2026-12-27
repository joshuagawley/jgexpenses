import SwiftUI

/// What a list row is drawn on.
enum CardFill: Equatable {
    case card
    /// The card with a bar down its leading edge: the balance card's Ledger Edge Rule.
    case edge(Color)
    /// The open group. Marked with an edge bar too, as its tint alone is too pale to tell.
    case selected
    /// No card: the row lies directly on the canvas.
    case plain
}

extension Theme {
    /// Lists clip their sections to rounder corners from iOS 26, which would cut a tighter outline.
    static let sectionRadius: CGFloat = if #available(iOS 26, *) { 26 } else { DesignTokens.radiusLg }
}

extension ContainerValues {
    @Entry var cardFill: CardFill?
}

extension View {
    /// Sets what a row, or every row of a section, is drawn on in a `CardForm` or `CardList`.
    func cardFill(_ fill: CardFill) -> some View { containerValue(\.cardFill, fill) }
}

/// A form whose sections are the design system's `LedgerCard`s.
struct CardForm<Content: View>: View {
    @ViewBuilder let content: Content

    var body: some View {
        Form { CardSections { content } }
    }
}

/// A list whose sections are the design system's `LedgerCard`s.
struct CardList<Content: View>: View {
    @ViewBuilder let content: Content

    var body: some View {
        List { CardSections { content } }
    }
}

/// Outlines each section. A list has no border of its own, so each row draws its part of one, which
/// takes knowing the first and last rows.
struct CardSections<Content: View>: View {
    @ViewBuilder let content: Content

    var body: some View {
        SwiftUI.Group(sections: content) { sections in
            ForEach(sections) { section in
                Section {
                    let (first, last) = (section.content.first?.id, section.content.last?.id)
                    ForEach(section.content) { row in
                        let fill = row.containerValues.cardFill ?? section.containerValues.cardFill ?? .card
                        row
                            .listRowBackground(
                                CardRowBackground(
                                    fill: fill, isFirst: row.id == first, isLast: row.id == last)
                            )
                            .listRowSeparatorTint(Theme.hairline)
                    }
                } header: {
                    section.header
                } footer: {
                    section.footer
                }
            }
        }
    }
}

private struct CardRowBackground: View {
    let fill: CardFill
    let isFirst: Bool
    let isLast: Bool

    var body: some View {
        if fill != .plain {
            let (top, bottom) = (isFirst ? Theme.sectionRadius : 0, isLast ? Theme.sectionRadius : 0)
            let shape = UnevenRoundedRectangle(
                topLeadingRadius: top, bottomLeadingRadius: bottom,
                bottomTrailingRadius: bottom, topTrailingRadius: top)
            ZStack(alignment: .leading) {
                Theme.card
                switch fill {
                case .edge(let color): color.frame(width: 4)
                case .selected:
                    Theme.selection
                    Theme.link.frame(width: 4)
                case .card, .plain: EmptyView()
                }
            }
            .overlay {
                // Runs past the edges it shares with other rows, which the clip then cuts off.
                shape.strokeBorder(Theme.border, lineWidth: 1)
                    .padding(.top, isFirst ? 0 : -2)
                    .padding(.bottom, isLast ? 0 : -2)
            }
            .clipShape(shape)
        }
    }
}
