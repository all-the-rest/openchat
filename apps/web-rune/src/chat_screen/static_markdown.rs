//! First native static GFM slice. Other content keeps the existing literal
//! transcript view. Do not opt this slice into dynamic diagram/math renderers.

use super::{ChatMessage, ChatPart, MessageStatus, Role};
use rune::El;
use rune_kit::markdown::{Block, Dialect, Inline, Style, parse_cached_with};
use rune_kit::{Kit, Markdown};

fn dialect() -> Dialect {
    Dialect::new().autolink(false).html_as_text(true)
}

fn static_inline(value: &Inline) -> bool {
    value.links.is_empty()
        && value
            .spans
            .iter()
            .all(|(_, _, style)| !matches!(style, Style::Link | Style::Math))
}

/// The initial subset is deliberately conservative; the existing literal
/// fallback remains readable for mixed or unsupported output, including
/// math, diagrams, images, links and large responses. This is a presentation
/// choice, not a permission check. The native renderer never interprets HTML.
fn static_gfm(body: &str) -> bool {
    if body.is_empty()
        || body.len() > 16_384
        || body.contains('$')
        || body.contains("\\(")
        || body.contains("\\[")
    {
        return false;
    }
    let blocks = parse_cached_with(body, dialect());
    let mut formatted = false;
    let mut pending = blocks.iter().collect::<Vec<_>>();
    while let Some(block) = pending.pop() {
        match block {
            Block::Para(value) if static_inline(value) => {
                formatted |= !value.spans.is_empty();
            }
            Block::Heading(_, value) if static_inline(value) => formatted = true,
            Block::Code(_) | Block::Rule => formatted = true,
            Block::Quote(children) => {
                formatted = true;
                pending.extend(children);
            }
            Block::List { items, .. } => {
                formatted = true;
                pending.extend(items.iter().flatten());
            }
            Block::Table(table)
                if table
                    .head
                    .iter()
                    .chain(table.rows.iter().flatten())
                    .all(static_inline) =>
            {
                formatted = true;
            }
            _ => return false,
        }
    }
    formatted
}

pub(super) fn assistant_part(message: &ChatMessage, part: &ChatPart, kit: &Kit) -> Option<El> {
    // Keep multi-part messages on the existing rendering path as a whole;
    // do not format one segment while another is a tool, artifact or fallback.
    if message.role != Role::Assistant
        || message.status != MessageStatus::Complete
        || message.parts.len() != 1
    {
        return None;
    }
    let ChatPart::Text { id, text } = part else {
        return None;
    };
    if !static_gfm(text) {
        return None;
    }
    Some(
        Markdown::new(text.clone())
            .key(format!("chat-part-{id}"))
            .dialect(dialect())
            .tasks_read_only()
            .selectable(true)
            .copy_source(true)
            .copy_html(false)
            .wrap_anywhere(true)
            .heading_level_offset(3)
            .build(kit)
            .w_full(),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn completed_static_formatting_is_eligible() {
        for value in [
            "## Summary\n\n**A point**",
            "- First\n- Second",
            "| Name | Qty |\n| --- | --- |\n| Apples | 2 |",
            "```html\n<strong>Example</strong>\n```",
            "```jsx\n<Card title=\"Example\" />\n```",
        ] {
            assert!(static_gfm(value), "{value}");
        }
    }

    #[test]
    fn unsupported_and_mixed_content_preserves_the_literal_fallback() {
        for value in [
            "Plain reply",
            "",
            "## Example\n\n$2+2$",
            "## Example\n\n\\(2+2\\)",
            "## Example\n\n```mermaid\nflowchart LR\nA-->B\n```",
            "## Example\n\n![Apples](images/apple.png)",
            "## Example\n\n[Reference](notes.md)",
        ] {
            assert!(!static_gfm(value), "{value}");
        }
        assert!(!static_gfm(&format!("## {}", "a".repeat(16_384))));
    }
}
