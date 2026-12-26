//! The transcript's code block as a Rune island (#165, #261). The host keeps
//! the i18n catalogue, the clipboard, the 2 s copied timer, the wrapped/copied
//! state and the rehype-highlight token tree; the island renders host-formatted
//! strings and reports presses as `openchat-code-block-change`.
//!
//! Syntax highlighting arrives as a JSON-encoded list of styled runs with UTF-8
//! byte offsets into `code` and a fixed tone per run. The island turns them
//! into Rune `Span` colours over a single selectable text element, so the exact
//! code text and the highlighting both survive in the canvas and the web
//! accessibility mirror.
//!
//! A Rune island canvas cannot size itself to its content at this revision, so
//! the host gives an explicit seat via `--code-block-seat` computed from the
//! same line-count / wrapped estimate as [`seat_height`]. The code viewport is
//! capped at 288 pt and scrolls by keyboard (Tab to focus, arrow / Page keys).
//! The copied announcement uses `Tx::announce` once on a false → true
//! `copied` prop transition, replacing React's always-mounted status node.

use rune::rune_json::{self, Value};
use rune::tok::{TextStyle, type_};
use rune::{Cx, El, LiveRegion, ScrollSpec, Span, Tx, col, el, row, text};

use crate::theme::Tokens;

/// The change event the React host listens for.
pub const CHANGE_EVENT: &str = "openchat-code-block-change";

/// Seat constants mirrored by `apps/web/src/render/CodeBlock.tsx`.
pub const CHROME_H: f32 = 32.0;
pub const CARD_BORDER: f32 = 1.0;
pub const CODE_PAD_Y: f32 = 24.0;
pub const LINE_H: f32 = 20.0;
pub const VIEWPORT_CAP: f32 = 288.0;
pub const FOCUS_RING: f32 = 4.0;
pub const WRAP_COLUMNS: usize = 64;

/// Monospace code face matching React's `font-mono text-sm` (14 pt / 20 pt).
const CODE_FONT: TextStyle = TextStyle { size: 14.0, weight: 400.0, family: rune::Family::Mono, line_height: 20.0, tracking: 0.0, variations: "", features: "", optical_size: rune::OpticalSize::Auto, italic: false };

/// Fixed syntax tone vocabulary shared with the host's rehype-highlight flattening.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Tone {
    Plain,
    Keyword,
    String,
    Number,
    Comment,
    Title,
    Type,
    Attr,
    Literal,
    Punctuation,
    Meta,
    Variable,
}

impl Tone {
    pub fn parse(value: &str) -> Option<Tone> {
        match value {
            "plain" => Some(Tone::Plain),
            "keyword" => Some(Tone::Keyword),
            "string" => Some(Tone::String),
            "number" => Some(Tone::Number),
            "comment" => Some(Tone::Comment),
            "title" => Some(Tone::Title),
            "type" => Some(Tone::Type),
            "attr" => Some(Tone::Attr),
            "literal" => Some(Tone::Literal),
            "punctuation" => Some(Tone::Punctuation),
            "meta" => Some(Tone::Meta),
            "variable" => Some(Tone::Variable),
            _ => None,
        }
    }

    pub fn id(self) -> &'static str {
        match self {
            Tone::Plain => "plain",
            Tone::Keyword => "keyword",
            Tone::String => "string",
            Tone::Number => "number",
            Tone::Comment => "comment",
            Tone::Title => "title",
            Tone::Type => "type",
            Tone::Attr => "attr",
            Tone::Literal => "literal",
            Tone::Punctuation => "punctuation",
            Tone::Meta => "meta",
            Tone::Variable => "variable",
        }
    }

    /// Token ink over `code-bg`, following the hues in `highlight.css` and
    /// lifted where needed to keep every token at AA contrast in both themes.
    pub fn color(self, t: &Tokens) -> rune::Color {
        let hex = if t.is_dark() {
            match self {
                Tone::Plain => 0xe8ecf1,
                Tone::Keyword => 0xff7b72,
                Tone::String => 0xa5d6ff,
                Tone::Number => 0x79c0ff,
                Tone::Comment => 0x9aa7b4,
                Tone::Title => 0xd2a8ff,
                Tone::Type => 0x7ee787,
                Tone::Attr => 0xffa657,
                Tone::Literal => 0xf778ba,
                Tone::Punctuation => 0xc9d1d9,
                Tone::Meta => 0xf0c674,
                Tone::Variable => 0x6ee7d8,
            }
        } else {
            match self {
                Tone::Plain => 0x0d0d0d,
                Tone::Keyword => 0xa626a4,
                Tone::String => 0x177534,
                Tone::Number => 0x0550ae,
                Tone::Comment => 0x57606a,
                Tone::Title => 0x7c4dcc,
                Tone::Type => 0x116329,
                Tone::Attr => 0x953800,
                Tone::Literal => 0x9e2a6b,
                Tone::Punctuation => 0x5d5d5d,
                Tone::Meta => 0x7a5a00,
                Tone::Variable => 0x0a6f6f,
            }
        };
        rune::Color::srgb_u8((hex >> 16) as u8, (hex >> 8) as u8, hex as u8)
    }
}

/// One styled run: UTF-8 byte range `start..end` into `code`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Token {
    pub start: usize,
    pub end: usize,
    pub tone: Tone,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CodeBlockProps {
    /// Plain code text, also the clipboard payload and the a11y text.
    pub code: String,
    /// `language ?? t("render.code")`, already localized.
    pub language_text: String,
    /// `t("render.wrap")`, already localized.
    pub wrap_label: String,
    /// `t("render.copyCode")`, already localized.
    pub copy_label: String,
    /// `t("render.copied")`, already localized.
    pub copied_text: String,
    /// Concatenation of the token texts equals `code` byte for byte.
    pub tokens: Vec<Token>,
    /// Host-owned wrapping state.
    pub wrapped: bool,
    /// Host-owned copied state (2000 ms timer in React).
    pub copied: bool,
}

fn non_empty(value: &Value, name: &str) -> Result<String, String> {
    value
        .get(name)
        .and_then(Value::as_str)
        .filter(|text| !text.is_empty())
        .map(str::to_owned)
        .ok_or_else(|| format!("code block needs a non-empty `{name}`"))
}

fn string(value: &Value, name: &str) -> Result<String, String> {
    value
        .get(name)
        .and_then(Value::as_str)
        .map(str::to_owned)
        .ok_or_else(|| format!("code block needs a string `{name}`"))
}

fn bool_prop(value: &Value, name: &str) -> Result<bool, String> {
    value
        .get(name)
        .and_then(Value::as_bool)
        .ok_or_else(|| format!("code block needs a boolean `{name}`"))
}

/// A non-negative integer UTF-8 byte offset; rejects negatives and fractions.
fn offset(value: &Value, name: &str) -> Result<usize, String> {
    let raw = value
        .get(name)
        .and_then(Value::as_f64)
        .ok_or_else(|| format!("code block token needs an integer `{name}`"))?;
    if !raw.is_finite() || raw < 0.0 || raw.fract() != 0.0 || raw > u32::MAX as f64 {
        return Err(format!("code block token `{name}` must be a non-negative integer"));
    }
    Ok(raw as usize)
}

fn parse_token(item: &Value, cursor: usize) -> Result<(Token, usize), String> {
    let fields = item
        .as_object()
        .ok_or("code block token must be an object")?;
    if fields.len() != 4 {
        return Err("code block token needs exactly text, tone, start and end".into());
    }
    let text = string(item, "text")?;
    let tone_name = string(item, "tone")?;
    let tone = Tone::parse(&tone_name)
        .ok_or_else(|| format!("unknown code block tone `{tone_name}`"))?;
    let start = offset(item, "start")?;
    let end = offset(item, "end")?;
    let next = cursor
        .checked_add(text.len())
        .ok_or("code block token offset overflow")?;
    if start != cursor || end != next {
        return Err(format!(
            "code block token offsets {start}..{end} do not follow {cursor}..{next}"
        ));
    }
    Ok((Token { start, end, tone }, next))
}

pub fn parse_props(raw: &str) -> Result<CodeBlockProps, String> {
    let value: Value = rune_json::parse_owned(raw).map_err(|err| err.to_string())?;
    if !matches!(value, Value::Object(_)) {
        return Err("code block props must be an object".into());
    }
    let code = string(&value, "code")?;
    let spans_json = string(&value, "spans")?;
    let items = rune_json::parse_owned(&spans_json)
        .map_err(|err| format!("code block spans JSON: {err}"))?;
    let items = items
        .as_array()
        .ok_or("code block `spans` must encode an array")?;
    let mut tokens = Vec::with_capacity(items.len());
    let mut cursor = 0usize;
    for item in items {
        let (token, next) = parse_token(item, cursor)?;
        if token.end > code.len() || !code.is_char_boundary(token.end) {
            return Err("code block token offsets exceed the code text".into());
        }
        tokens.push(token);
        cursor = next;
    }
    if cursor != code.len() || tokens.iter().map(|t| &code[t.start..t.end]).collect::<String>() != code {
        return Err("code block token concatenation differs from `code`".into());
    }
    Ok(CodeBlockProps {
        code,
        language_text: non_empty(&value, "languageText")?,
        wrap_label: non_empty(&value, "wrapLabel")?,
        copy_label: non_empty(&value, "copyLabel")?,
        copied_text: non_empty(&value, "copiedText")?,
        tokens,
        wrapped: bool_prop(&value, "wrapped")?,
        copied: bool_prop(&value, "copied")?,
    })
}

/// The validated intent exactly as the React host receives it.
pub fn action_detail(action: &str) -> Value {
    crate::events::action_event_value(action, Value::Object(Vec::new()))
        .expect("static code-block event is valid")
}

/// Wrapped display lines estimated from the code and wrapping flag; shared
/// with the React host's `--code-block-seat` calculation.
pub fn display_lines(code: &str, wrapped: bool) -> usize {
    if !wrapped {
        return code.split('\n').count();
    }
    code.split('\n')
        .map(|line| line.chars().count().div_ceil(WRAP_COLUMNS).max(1))
        .sum()
}

/// Height of the scrollable code viewport, capped at 288 pt for the Rune
/// migration's explicit canvas seats (base React `<pre>` had no height cap).
pub fn viewport_height(code: &str, wrapped: bool) -> f32 {
    (CODE_PAD_Y + display_lines(code, wrapped) as f32 * LINE_H).min(VIEWPORT_CAP)
}

/// Explicit canvas seat: chrome, card border, code viewport and focus rings.
pub fn seat_height(code: &str, wrapped: bool) -> f32 {
    CHROME_H + CARD_BORDER + viewport_height(code, wrapped) + FOCUS_RING
}

pub fn code_spans(props: &CodeBlockProps, t: &Tokens) -> Vec<Span> {
    props
        .tokens
        .iter()
        .filter(|token| token.end > token.start)
        .map(|token| Span::new(token.start, token.end).color(token.tone.color(t)))
        .collect()
}

pub struct CodeBlockState {
    pub props: CodeBlockProps,
    /// The last emitted intent, for native tests (wasm dispatches a DOM event).
    pub last: Option<Value>,
    #[cfg(target_arch = "wasm32")]
    host: rune::web::IslandHost,
}

impl CodeBlockState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(host: rune::web::IslandHost, props: CodeBlockProps) -> Self {
        Self { props, last: None, host }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: CodeBlockProps) -> Self {
        Self { props, last: None }
    }

    fn emit(&mut self, action: &str) {
        let detail = action_detail(action);
        self.last = Some(detail.clone());
        #[cfg(target_arch = "wasm32")]
        crate::events::emit_action_event(
            &self.host,
            CHANGE_EVENT,
            action,
            Value::Object(Vec::new()),
        )
        .ok();
    }

    /// Optimistically flips wrapping until the host's updated props land.
    pub fn wrap(&mut self) {
        self.props.wrapped = !self.props.wrapped;
        self.emit("wrap");
    }

    /// The clipboard and copied timer stay in React; the island only reports intent.
    pub fn copy(&mut self) {
        self.emit("copy");
    }

    pub fn apply(&mut self, props: CodeBlockProps) {
        self.props = props;
    }

    /// Applies host props and announces `copied_text` once on false → true copied.
    pub fn apply_and_announce(&mut self, props: CodeBlockProps, tx: &mut Tx) {
        let became_copied = !self.props.copied && props.copied;
        let copied_text = props.copied_text.clone();
        self.apply(props);
        if became_copied {
            tx.announce(copied_text, LiveRegion::Polite);
        }
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(state: &mut CodeBlockState, props: CodeBlockProps, tx: &mut Tx) {
    state.apply_and_announce(props, tx);
    tx.invalidate_memos_by_prefix("");
    tx.request_urgent_frame();
}

pub fn view(state: &CodeBlockState, cx: &mut Cx<CodeBlockState>) -> El {
    let t = Tokens::resolve(cx.system_dark());
    let wrapped = state.props.wrapped;
    let viewport_h = viewport_height(&state.props.code, wrapped);
    let spans = code_spans(&state.props, &t);

    let chrome = row()
        .key("code-block-chrome")
        .h(CHROME_H)
        .w_full()
        .center_y()
        .gap(8.0)
        .px(12.0)
        .child(
            text(state.props.language_text.clone())
                .key("code-block-language")
                .test_id("code-block-language")
                .max_lines(1)
                .font(TextStyle::new(12.0, 400.0).mono())
                .color(t.text_secondary()),
        )
        .child(el().grow(1.0))
        .child(
            el()
                .key("code-block-wrap")
                .test_id("code-block-wrap")
                .role("button")
                .label(state.props.wrap_label.clone())
                .checked(wrapped)
                .focusable(true)
                .press_on_return()
                .size(24.0, 24.0)
                .radius(t.radius_sm())
                .hover_fill(t.bg_hover())
                .press_fill(t.bg_selected())
                .on_press(|s: &mut CodeBlockState, _tx: &mut Tx| s.wrap())
                .child(
                    text("↵")
                        .key("code-block-wrap-icon")
                        .a11y_hidden()
                        .font(type_::LABEL)
                        .color(t.text_secondary()),
                ),
        )
        .child(
            el()
                .key("code-block-copy")
                .test_id("code-block-copy")
                .role("button")
                .label(state.props.copy_label.clone())
                .focusable(true)
                .press_on_return()
                .size(24.0, 24.0)
                .radius(t.radius_sm())
                .hover_fill(t.bg_hover())
                .press_fill(t.bg_selected())
                .on_press(|s: &mut CodeBlockState, _tx: &mut Tx| s.copy())
                .child(
                    text(if state.props.copied { "✓" } else { "⧉" })
                        .key("code-block-copy-icon")
                        .a11y_hidden()
                        .font(type_::LABEL)
                        .color(t.text_secondary()),
                ),
        );

    let mut body = text(state.props.code.clone())
        .key("code-block-code")
        .test_id("code-block-code")
        .selectable(true)
        .spans(spans)
        .font(CODE_FONT)
        .color(t.text_primary());
    if wrapped {
        body = body.wrap_anywhere();
    }
    let viewport = col()
        .key("code-block-viewport")
        .test_id("code-block-viewport")
        .w_full()
        .h(viewport_h)
        .focusable(true)
        .scroll(ScrollSpec::default())
        .px(12.0)
        .py(12.0)
        .child(body);

    let card = col()
        .key("code-block-card")
        .test_id("code-block")
        .w_full()
        .h(seat_height(&state.props.code, wrapped) - FOCUS_RING)
        .radius(t.radius_md())
        .fill(t.code_bg())
        .border(1.0, t.border_subtle())
        .child(chrome)
        .child(viewport);

    // Initial props are applied synchronously before mount, so an island that
    // mounts while already copied announces once here; later false → true
    // copied prop transitions are announced by `apply_and_announce`.
    col().w_full().h_full().fill(t.bg_app()).child(card).on_mount(
        |s: &mut CodeBlockState, tx: &mut Tx| {
            if s.props.copied {
                tx.announce(s.props.copied_text.clone(), LiveRegion::Polite);
            }
        },
    )
}

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> CodeBlockState {
    let code = "export function greet(name: string): string {\n  return `hello ${name}`\n}";
    let tokens = vec![Token { start: 0, end: code.len(), tone: Tone::Plain }];
    CodeBlockState::from_props(CodeBlockProps {
        code: code.into(),
        language_text: "ts".into(),
        wrap_label: "Toggle line wrapping".into(),
        copy_label: "Copy code".into(),
        copied_text: "Copied".into(),
        tokens,
        wrapped: false,
        copied: false,
    })
}

/// Native preview entry (see `main.rs`).
#[cfg(not(target_arch = "wasm32"))]
#[allow(dead_code)]
pub fn run_code_block() {
    let seat = seat_height(&demo_state().props.code, false);
    rune::run(rune::AppSpec::new(
        "OpenChat Code Block",
        (390.0, seat),
        demo_state,
        view,
    ));
}

#[cfg(test)]
#[path = "code_block_tests.rs"]
mod tests;
