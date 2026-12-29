//! Layer dialogs mounted by the history shell: the create dialog
//! (`CompanionCreateDialog` — name + agent only, and it does NOT
//! navigate; the sole caller passes only `onClose`), the onboarding flow
//! (`onboarding` module, which does navigate), and pet selection
//! (`PetSelectionDialog`) shared by the header customise action and the
//! profile popover's pet tile/name.
use super::model::*;
use super::*;
use crate::components::{
    button::{ButtonVariant, button},
    dialog::dialog,
    select::single_select,
    text_input::text_input,
};
use rune::{TextStyle, col, row, text};
use rune_kit::ControlSize;

mod pet;

pub(super) use pet::open_pet;

const BODY: TextStyle = TextStyle::new(14., 400.).lh(20.);
const SMALL: TextStyle = TextStyle::new(12., 400.).lh(17.);

pub(crate) fn dialogs(s: &AppState, tokens: &Tokens, kit: &rune_kit::Kit, layer: &mut Vec<El>) {
    if s.companion.create_open {
        create_dialog(s, tokens, kit, layer);
    }
    if s.companion.onboarding_open {
        super::onboarding::dialog(s, tokens, kit, layer);
    }
    if let Some(record) = s
        .companion
        .pet_for
        .as_deref()
        .and_then(|id| s.history.companion(id))
    {
        pet::pet_dialog(s, tokens, kit, layer, record);
    }
}

// --- Create dialog ---------------------------------------------------------

pub(super) fn open_create(s: &mut AppState, tx: &mut Tx) {
    s.companion.create_open = true;
    s.companion.create_return = Some("companion-new".to_owned());
    s.companion.create_name = TextEdit::default();
    s.companion.create_name_error = None;
    s.companion.create_error = None;
    s.companion.create_agent = None;
    s.companion.agents = AgentsList::Loading;
    let ticket = s.companion.ticket();
    s.companion.agents_ticket = Some(ticket);
    browser::send(s, FetchJob::Agents(ticket));
    tx.focus_in("companion-create-name", "input", false);
}

fn close_create_quiet(s: &mut AppState) {
    s.companion.create_open = false;
}

fn close_create(s: &mut AppState, tx: &mut Tx) {
    let target = s.companion.create_return.take();
    s.companion.create_open = false;
    restore(tx, &target, &["companion-create-name"]);
}

fn submit_create(s: &mut AppState) {
    if s.companion.create_ticket.is_some() {
        return;
    }
    let raw = s.companion.create_name.text.clone();
    match validate_create_name(&raw) {
        Err(NameError::Required) => {
            s.companion.create_name_error = Some("companion.create.nameRequired");
        }
        Err(NameError::TooLong) => {
            s.companion.create_name_error = Some("companion.create.nameTooLong");
        }
        Ok(name) => {
            s.companion.create_name_error = None;
            s.companion.create_error = None;
            let agent = s.companion.create_agent.clone();
            let request = create_request(&name, agent.as_deref());
            let seq = s.companion.next_seq();
            let visit = s.companion.visit;
            let ticket = CreateTicket {
                visit,
                seq,
                name,
                agent,
            };
            s.companion.create_ticket = Some(ticket);
            let stored = s.companion.create_ticket.as_ref().unwrap();
            browser::send(
                s,
                FetchJob::Create {
                    ticket: CreateTicket {
                        visit: stored.visit,
                        seq: stored.seq,
                        name: stored.name.clone(),
                        agent: stored.agent.clone(),
                    },
                    request,
                },
            );
        }
    }
}

fn agent_options(s: &AppState) -> Vec<(String, String)> {
    let mut options = vec![(String::new(), t("companion.create.agentDefault").to_owned())];
    if let AgentsList::Ready(rows) = &s.companion.agents {
        options.extend(rows.iter().map(|a| (a.id.clone(), a.name.clone())));
    }
    options
}

fn create_dialog(s: &AppState, tokens: &Tokens, kit: &rune_kit::Kit, layer: &mut Vec<El>) {
    let pending = s.companion.create_ticket.is_some();
    let mut content = col()
        .key("companion-create-dialog")
        .test_id("companion-create-dialog")
        .role("dialog")
        .label(t("companion.create.title").to_owned())
        .w_full()
        .gap(8.);
    let name_error = s.companion.create_name_error.map(t);
    content = content.child(
        text_input(
            tokens,
            kit,
            &s.companion.create_name,
            "companion-create-name",
            t("companion.create.nameLabel"),
            t("companion.create.namePlaceholder"),
            None,
            name_error,
            pending,
            |s: &mut AppState| &mut s.companion.create_name,
            |s: &mut AppState, _: &mut Tx| {
                if s.companion.create_name_error.is_some() {
                    s.companion.create_name_error = None;
                }
            },
            Some(|s: &mut AppState, _: &mut Tx| submit_create(s)),
        )
        .test_id("companion-create-name"),
    );
    if let Some(error_key) = s.companion.create_name_error {
        content = content.child(
            text(t(error_key))
                .key("companion-create-name-error")
                .test_id("companion-create-name-error")
                .role("alert")
                .wrap_anywhere()
                .font(SMALL)
                .color(tokens.danger()),
        );
    }
    let (agent_placeholder, agents_failed) = match &s.companion.agents {
        AgentsList::Loading => (t("companion.create.agentLoading").to_owned(), false),
        AgentsList::Error => (t("companion.create.agentDefault").to_owned(), true),
        AgentsList::Ready(_) => (t("companion.create.agentDefault").to_owned(), false),
    };
    content = content.child(
        single_select(
            tokens,
            kit,
            &s.companion.agent_select,
            &agent_options(s),
            s.companion.create_agent.as_deref(),
            "companion-create-agent",
            t("companion.create.agentLabel"),
            agent_placeholder,
            t("companion.create.agentLabel"),
            t("companion.create.agentLabel"),
            t("companion.create.agentFailed"),
            None,
            None,
            pending || matches!(s.companion.agents, AgentsList::Loading),
            |s: &mut AppState| &mut s.companion.agent_select,
            |s: &mut AppState, id: &str, _: &mut Tx| {
                s.companion.create_agent = (!id.is_empty()).then(|| id.to_owned());
            },
        )
        .test_id("companion-create-agent"),
    );
    if agents_failed {
        content = content.child(
            text(t("companion.create.agentFailed"))
                .wrap_anywhere()
                .font(SMALL)
                .color(tokens.text_muted()),
        );
    }
    if let Some(error_key) = s.companion.create_error {
        content = content.child(
            text(t(error_key))
                .key("companion-create-error")
                .test_id("companion-create-error")
                .role("alert")
                .wrap_anywhere()
                .font(BODY)
                .color(tokens.danger()),
        );
    }
    content = content.child(
        row()
            .key("companion-create-actions")
            .w_full()
            .gap(8.)
            .justify_end()
            .child(
                button(
                    tokens,
                    kit,
                    ButtonVariant::Ghost,
                    ControlSize::Small,
                    t("companion.create.cancel"),
                    "companion-create-cancel",
                    pending,
                    false,
                    |s: &mut AppState, tx: &mut Tx| close_create(s, tx),
                )
                .test_id("companion-create-cancel"),
            )
            .child(
                button(
                    tokens,
                    kit,
                    ButtonVariant::Primary,
                    ControlSize::Small,
                    if pending {
                        t("companion.create.submitting")
                    } else {
                        t("companion.create.submit")
                    },
                    "companion-create-submit",
                    pending,
                    pending,
                    |s: &mut AppState, _: &mut Tx| submit_create(s),
                )
                .test_id("companion-create-submit"),
            ),
    );
    dialog(
        tokens,
        kit,
        "companion-create-dialog-modal",
        t("companion.create.title"),
        None,
        t("companion.create.cancel"),
        true,
        content,
        |s: &mut AppState| close_create_quiet(s),
        layer,
    );
}
