#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PromptNotice {
    ContextCompacted,
    ContextCompactionFailed,
    FallbackUsed,
}
impl PromptNotice {
    pub fn from_wire(value: &str) -> Option<Self> {
        match value {
            "context-compacted" | "contextCompacted" => Some(Self::ContextCompacted),
            "context-compaction-failed" | "contextCompactionFailed" => {
                Some(Self::ContextCompactionFailed)
            }
            "fallback-used" | "fallbackUsed" => Some(Self::FallbackUsed),
            _ => None,
        }
    }
    pub fn as_str(self) -> &'static str {
        match self {
            Self::ContextCompacted => "context-compacted",
            Self::ContextCompactionFailed => "context-compaction-failed",
            Self::FallbackUsed => "fallback-used",
        }
    }
}

#[derive(PartialEq, Eq)]
pub enum StreamFrame {
    Event(String),
    Open,
    Reconnected,
    Error,
    Closed,
}
impl std::fmt::Debug for StreamFrame {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(match self {
            Self::Event(_) => "Event([REDACTED])",
            Self::Open => "Open",
            Self::Reconnected => "Reconnected",
            Self::Error => "Error",
            Self::Closed => "Closed",
        })
    }
}
#[derive(Default, Clone)]
pub struct PromptChoice {
    pub model: Option<String>,
    pub variant: Option<String>,
    pub agent: Option<String>,
}
pub struct PromptOutcome {
    pub queued: bool,
    pub notices: Vec<PromptNotice>,
}
#[derive(Default)]
pub struct PromptFailure {
    pub status: u16,
    pub code: Option<String>,
    pub paused_like: bool,
}
pub struct ChatActionOutcome {
    pub ok: bool,
}

pub use platform::*;
#[cfg(not(target_arch = "wasm32"))]
mod platform {
    use super::*;
    pub fn stream_start(_: &str) -> Result<(), String> {
        Err("stream unavailable".into())
    }
    pub fn stream_stop(_: &str) -> Result<(), String> {
        Err("stream unavailable".into())
    }
    pub async fn stream_next(_: &str) -> Result<StreamFrame, String> {
        Ok(StreamFrame::Closed)
    }
    pub async fn chat_prompt(
        _: &str,
        _: &str,
        _: bool,
        _: &PromptChoice,
    ) -> Result<PromptOutcome, PromptFailure> {
        Err(PromptFailure::default())
    }
    pub async fn chat_interrupt(_: &str) -> ChatActionOutcome {
        ChatActionOutcome { ok: false }
    }
    pub async fn chat_cancel_queued(_: &str, _: &str) -> ChatActionOutcome {
        ChatActionOutcome { ok: false }
    }
    pub async fn chat_compact(_: &str) -> ChatActionOutcome {
        ChatActionOutcome { ok: false }
    }
}
#[cfg(target_arch = "wasm32")]
mod platform {
    use super::*;
    use js_sys::{Array, Reflect};
    use wasm_bindgen::prelude::*;
    #[wasm_bindgen(inline_js = r#"
import {openchatStreamStart,openchatStreamStop,openchatStreamNext,openchatChatPrompt,
 openchatChatInterrupt,openchatChatCancelQueued,openchatChatCompact} from "../../bridge.js";
export const start = subscription => openchatStreamStart({subscription});
export const stop = subscription => openchatStreamStop({subscription});
export const next_frame = subscription => openchatStreamNext({subscription});
export const prompt_chat = (sessionID,text,queue,model,variant,agent) =>
 openchatChatPrompt({sessionID,text,delivery:queue?'queue':undefined,model,variant,agent});
export const interrupt = sessionID => openchatChatInterrupt({sessionID});
export const cancel_queued = (sessionID,messageID) => openchatChatCancelQueued({sessionID,messageID});
export const compact = sessionID => openchatChatCompact({sessionID});
"#)]
    extern "C" {
        #[wasm_bindgen(catch)]
        fn start(sub: &str) -> Result<JsValue, JsValue>;
        #[wasm_bindgen(catch)]
        fn stop(sub: &str) -> Result<JsValue, JsValue>;
        #[wasm_bindgen(catch)]
        async fn next_frame(sub: &str) -> Result<JsValue, JsValue>;
        #[wasm_bindgen(catch)]
        async fn prompt_chat(
            id: &str,
            text: &str,
            queue: bool,
            model: JsValue,
            variant: JsValue,
            agent: JsValue,
        ) -> Result<JsValue, JsValue>;
        #[wasm_bindgen(catch)]
        async fn interrupt(id: &str) -> Result<JsValue, JsValue>;
        #[wasm_bindgen(catch)]
        async fn cancel_queued(id: &str, message: &str) -> Result<JsValue, JsValue>;
        #[wasm_bindgen(catch)]
        async fn compact(id: &str) -> Result<JsValue, JsValue>;
    }
    fn field(v: &JsValue, k: &str) -> JsValue {
        Reflect::get(v, &k.into()).unwrap_or(JsValue::UNDEFINED)
    }
    fn flag(v: &JsValue, k: &str) -> bool {
        field(v, k).as_bool() == Some(true)
    }
    fn accepted(v: Result<JsValue, JsValue>) -> Result<(), String> {
        v.is_ok_and(|v| flag(&v, "accepted"))
            .then_some(())
            .ok_or_else(|| "stream unavailable".into())
    }
    pub fn stream_start(sub: &str) -> Result<(), String> {
        accepted(start(sub))
    }
    pub fn stream_stop(sub: &str) -> Result<(), String> {
        accepted(stop(sub))
    }
    pub async fn stream_next(sub: &str) -> Result<StreamFrame, String> {
        let v = next_frame(sub).await.map_err(|_| "stream unavailable")?;
        match field(&v, "kind").as_string().as_deref() {
            Some("event") => field(&v, "raw")
                .as_string()
                .map(StreamFrame::Event)
                .ok_or_else(|| "invalid event".into()),
            Some("open") => Ok(StreamFrame::Open),
            Some("reconnected") => Ok(StreamFrame::Reconnected),
            Some("error") => Ok(StreamFrame::Error),
            Some("closed") => Ok(StreamFrame::Closed),
            _ => Err("invalid frame".into()),
        }
    }
    pub async fn chat_prompt(
        id: &str,
        text: &str,
        queue: bool,
        c: &PromptChoice,
    ) -> Result<PromptOutcome, PromptFailure> {
        let opt = |s: &Option<String>| s.as_deref().map_or(JsValue::UNDEFINED, JsValue::from_str);
        let v = prompt_chat(
            id,
            text,
            queue,
            opt(&c.model),
            opt(&c.variant),
            opt(&c.agent),
        )
        .await
        .map_err(|_| PromptFailure::default())?;
        if !flag(&v, "ok") {
            return Err(PromptFailure {
                status: field(&v, "status")
                    .as_f64()
                    .filter(|n| n.fract() == 0. && (200.0..=599.0).contains(n))
                    .unwrap_or_default() as u16,
                code: field(&v, "code").as_string().filter(|s| s == "conflict"),
                paused_like: flag(&v, "pausedLike"),
            });
        }
        let raw = field(&v, "notices");
        let notices = if Array::is_array(&raw) {
            Array::from(&raw)
                .iter()
                .filter_map(|s| PromptNotice::from_wire(&s.as_string()?))
                .collect()
        } else {
            vec![]
        };
        Ok(PromptOutcome {
            queued: flag(&v, "queued"),
            notices,
        })
    }
    fn action(v: Result<JsValue, JsValue>) -> ChatActionOutcome {
        ChatActionOutcome {
            ok: v.is_ok_and(|v| flag(&v, "ok")),
        }
    }
    pub async fn chat_interrupt(id: &str) -> ChatActionOutcome {
        action(interrupt(id).await)
    }
    pub async fn chat_cancel_queued(id: &str, message: &str) -> ChatActionOutcome {
        action(cancel_queued(id, message).await)
    }
    pub async fn chat_compact(id: &str) -> ChatActionOutcome {
        action(compact(id).await)
    }
}
