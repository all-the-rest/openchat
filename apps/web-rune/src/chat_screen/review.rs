//! Synthetic native captures of the production transcript, without a backend.
use super::{AppState, ChatErrorKind, ChatLoadStatus, ChatMessage, ChatPart, MessageStatus, Role};
use crate::{i18n, theme::Tokens};
use rune::{Cx, El, col};

#[derive(Clone, Copy, PartialEq)]
enum Scene {
    Loading,
    Ready,
    LoadError,
    ActionError,
    Queued,
    Streaming,
    Stopped,
}

fn seed(state: &mut AppState, locale: &str, scene: Scene) {
    state.prefs_mut().locale = i18n::set_locale(locale).expect("fixture locale").into();
    let chat = &mut state.chat;
    *chat = Default::default();
    chat.enter("synthetic-session", None);
    chat.title = Some(match locale {
        "de" => "Synthetische Testdaten · 042".into(),
        _ => "Synthetic test data · 042".into(),
    });
    chat.status = match scene {
        Scene::Loading => ChatLoadStatus::Loading,
        Scene::LoadError => ChatLoadStatus::Error,
        _ => ChatLoadStatus::Ready,
    };
    if chat.status != ChatLoadStatus::Ready {
        return;
    }

    let message = |id: &str, role, status, parts| ChatMessage {
        id: id.into(),
        session_id: chat.session_id.clone(),
        role,
        parts,
        created: None,
        status,
        usage: None,
    };
    chat.messages.push(message(
        "synthetic-user",
        Role::User,
        MessageStatus::Complete,
        vec![ChatPart::Text {
            id: "prompt".into(),
            text: "Preview /synthetic/demo-042/report.csv".into(),
        }],
    ));
    let mut parts = vec![ChatPart::Text {
        id: "reply".into(),
        text: "Synthetic preview: 42 sample rows, 3 columns.".into(),
    }];
    if scene == Scene::Ready {
        parts.extend([
            ChatPart::Tool {
                id: "tool".into(),
                call_id: "synthetic-call".into(),
                name: "synthetic_csv_preview".into(),
                status: "completed".into(),
                input: None,
                output: Some("sample_id, label, value\n042, demo, 17".into()),
                error: None,
                started_at: None,
                ended_at: None,
            },
            ChatPart::Artifact {
                id: "artifact".into(),
                artifact_id: "synthetic-artifact".into(),
                title: "Synthetic report · demo-042.csv".into(),
                mime: Some("text/csv".into()),
                document: None,
            },
            ChatPart::Error {
                id: "error".into(),
                message: "Simulated error: chart unavailable.".into(),
                code: None,
                retryable: false,
            },
        ]);
    }
    let status = match scene {
        Scene::Streaming => MessageStatus::Streaming,
        Scene::Stopped => MessageStatus::Stopped,
        _ => MessageStatus::Complete,
    };
    chat.messages.push(message(
        "synthetic-assistant",
        Role::Assistant,
        status,
        parts,
    ));
    chat.queued_opt = scene == Scene::Queued;
    if scene == Scene::ActionError {
        chat.action_error = Some(ChatErrorKind::Send);
    }
}

fn frame(state: &AppState, cx: &mut Cx<AppState>) -> El {
    col()
        .w_full()
        .h_full()
        .fill(Tokens::resolve(state.dark(cx.system_dark())).bg_app())
        .child(super::view(state, cx))
}

pub fn run() {
    use Scene::*;
    rune::run(rune::AppSpec {
        scenes: &[
            ("en-loading", |s| seed(s, "en", Loading)),
            ("de-loading", |s| seed(s, "de", Loading)),
            ("en-ready", |s| seed(s, "en", Ready)),
            ("de-ready", |s| seed(s, "de", Ready)),
            ("en-load-error", |s| seed(s, "en", LoadError)),
            ("de-load-error", |s| seed(s, "de", LoadError)),
            ("en-action-error", |s| seed(s, "en", ActionError)),
            ("de-action-error", |s| seed(s, "de", ActionError)),
            ("en-queued", |s| seed(s, "en", Queued)),
            ("de-queued", |s| seed(s, "de", Queued)),
            ("en-streaming", |s| seed(s, "en", Streaming)),
            ("de-streaming", |s| seed(s, "de", Streaming)),
            ("en-stopped", |s| seed(s, "en", Stopped)),
            ("de-stopped", |s| seed(s, "de", Stopped)),
        ],
        ..rune::AppSpec::new(
            "OpenChat · Chat review",
            (390., 760.),
            AppState::default,
            frame,
        )
    });
}
