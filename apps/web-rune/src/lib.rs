//! First OpenChat surface on Rune (issue #165, slice S1).
//!
//! This crate migrates `apps/web` to headless-testable Rune islands mounted by React.
//! Later slices move shell, settings, seats and chat while React stays until each surface flips over.

#![forbid(unsafe_code)]

pub mod accounts;
pub mod accounts_invite_copy;
pub mod accounts_settings_header_copy;
pub mod add_server_created_copy;
pub mod archive_dialog_copy;
pub mod approvals_badge;
pub mod apps_unavailable_copy;
pub mod artifact_card_copy;
pub mod attachment_chips;
pub mod banner_notice;
pub mod chat_files_delete_dialog_copy;
pub mod chat_hero;
pub mod chrome_icon;
pub mod code_block;
pub mod companion_activity_header_copy;
pub mod companion_entry_onboarding_card_copy;
pub mod companion_onboarding_copy;
pub mod companion_status_line;
pub mod compaction_notice;
pub mod composer_edit_notice;
pub mod connection_notice;
pub mod context_meter;
pub mod error_banner;
pub mod error_card;
pub mod fallback_settings_rows;
pub mod first_run_header;
pub mod google_connect_header_copy;
pub mod google_disconnect_dialog_copy;
pub mod history_heading;
pub mod agents;
pub mod agents_browser_default_hint_copy;
pub mod agents_settings_header_copy;
pub mod appearance;
pub mod appearance_settings_header_copy;
pub mod apps_no_skills_copy;
pub mod connectors;
pub mod connectors_settings_header_copy;
pub mod data;
pub mod data_deletion_copy;
pub mod data_settings_header_copy;
pub mod data_settings_note_copy;
pub mod diagnostics_link;
pub mod dictation_consent_copy;
pub mod document_conflict_copy;
pub mod email_card_copy;
pub mod image_gallery_heading_copy;
pub mod instructions;
pub mod install_hint;
pub mod library_empty_copy;
pub mod library_page_header_copy;
pub mod memory;
pub mod memory_page_header_copy;
pub mod memory_prune_copy;
pub mod memory_shared_card_copy;
pub mod memory_settings_copy;
pub mod message_actions;
pub mod rule_form;
pub mod rules;
pub mod rules_editor_header_copy;
pub mod schedule_row_copy;
pub mod i18n;
pub mod models;
pub mod models_browser_default_hint_copy;
pub mod models_host_default_copy;
pub mod models_settings_header_copy;
pub mod notifications;
pub mod notifications_settings_header_copy;
pub mod not_found_copy;
pub mod palette_icon;
pub mod pending_share_chip;
pub mod permission_request_copy;
pub mod pet_creation;
pub mod pet_creation_header_copy;
pub mod pet_delete_confirm_copy;
pub mod pets;
pub mod pets_settings_header_copy;
pub mod queued_turns;
pub mod reasoning_block;
pub mod request_age;
pub mod remove_server_dialog_copy;
pub mod remove_worktree_copy;
pub mod search_disabled_hint_copy;
pub mod search_idle_prompt_copy;
pub mod search_no_sources_copy;
pub mod session_link;
pub mod session_row_label;
pub mod session_search_row;
pub mod server_list_heading_copy;
pub mod server_status_rows;
pub mod settings;
pub mod settings_nav_group_label_copy;
pub mod shared_chat_readonly_note_copy;
pub mod shared_chat_unknown_body_copy;
pub mod shortcuts_help_group;
pub mod skill_auto_badge;
pub mod standing_rule_text;
pub mod subagent_run_detail;
pub mod subagent_run_list_heading_copy;
pub mod subagent_status_badge;
pub mod subagent_status_heading_copy;
pub mod subagent_status_trigger;
pub mod system_message;
pub mod tasks_activity_description_copy;
pub mod tasks_server_note_copy;
pub mod theme;
pub mod time_separator;
pub mod tools_review_copy;
pub mod transcript_skeleton;
pub mod tool_card;
pub mod tool_policy_read_ask_note_copy;
pub mod tool_policy_write_default_note_copy;
pub mod tool_inventory_empty_copy;
pub mod update_notice;
pub mod usage_panel;
pub mod unknown_part;
pub mod worktrees_note_copy;

use rune::{rune_json::{self, Value}, tok::type_, Cx, El, col, el, row, text};
use theme::Tokens;

/// Typed props decoded from the JSON object the React host passes in.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct SurfaceProps {
    pub queued: u32,
}

/// Decodes [`SurfaceProps`] with Rune's built-in JSON parser (no serde needed).
pub fn parse_props(json: &str) -> Result<SurfaceProps, String> {
    let value = rune_json::parse_owned(json).map_err(|err| format!("invalid props JSON: {err}"))?;
    if value.as_object().is_none() {
        return Err("surface props must be a JSON object".into());
    }
    Ok(SurfaceProps {
        queued: value
            .get("queued")
            .and_then(Value::as_u64)
            .unwrap_or(0)
            .try_into()
            .unwrap_or(u32::MAX),
    })
}

/// Everything the island shows. Rune has no hooks: one owned state struct,
/// one pure `view`, handlers mutate `&mut State`.
pub struct State {
    pub props: SurfaceProps,
    #[cfg(target_arch = "wasm32")]
    host: rune::web::IslandHost,
}

impl State {
    #[cfg(target_arch = "wasm32")]
    fn from_host(host: rune::web::IslandHost, props: SurfaceProps) -> Self {
        Self { props, host }
    }

    pub fn enqueue(&mut self) {
        self.props.queued = self.props.queued.saturating_add(1);
        #[cfg(target_arch = "wasm32")]
        {
            let detail = Value::Object(vec![("queued".into(), Value::Int(self.props.queued.into()))]);
            self.host.emit_value("openchat-surface-change", &detail).ok();
        }
    }
}

#[cfg(target_arch = "wasm32")]
fn apply_props(state: &mut State, props: SurfaceProps, _tx: &mut rune::Tx) {
    state.props = props;
}

pub fn view(s: &State, cx: &mut Cx<State>) -> El {
    let t = Tokens::resolve(cx.system_dark());
    let [top, right, bottom, left] = cx.safe_area();
    col()
        .w_full()
        .h_full()
        .gap(12.0)
        .pt(16.0 + top)
        .pr(16.0 + right)
        .pb(16.0 + bottom)
        .pl(16.0 + left)
        .fill(t.bg_app())
        .child(
            row()
                .key("header")
                .role("toolbar")
                .label("OpenChat")
                .w_full()
                .center_y()
                .child(text("OpenChat").key("title").font(type_::TITLE).color(t.text_primary())),
        )
        .child(
            text(t!("app.tagline"))
                .key("tagline")
                .font(type_::LABEL)
                .color(t.text_secondary()),
        )
        .child(
            text(format!("{} queued", s.props.queued))
                .key("queued")
                .font(type_::BODY)
                .color(t.text_secondary()),
        )
        .child(
            el()
                .key("enqueue")
                .role("button")
                .label("Queue a message")
                .test_id("rune-enqueue")
                .focusable(true)
                .press_on_return()
                .px(14.0)
                .py(8.0)
                .radius(8.0)
                .fill(t.bg_surface())
                .hover_fill(t.bg_hover())
                .press_fill(t.bg_selected())
                .on_press(|s: &mut State, _tx: &mut rune::Tx| s.enqueue())
                .child(text("Queue a message").font(type_::LABEL).color(t.text_primary())),
        )
}

/// Sets the island locale from the app locale before an island mounts.
/// The React host calls it on every mount with the app's locale.
#[cfg(target_arch = "wasm32")]
#[wasm_bindgen::prelude::wasm_bindgen]
pub fn set_locale(locale: &str) {
    i18n::I18N.set_locale(i18n::locale_index(locale));
}

/// Registers the `"openchat-surface"` island when the WebAssembly module loads.
#[cfg(target_arch = "wasm32")]
#[wasm_bindgen::prelude::wasm_bindgen(start)]
pub fn start() -> Result<(), wasm_bindgen::JsValue> {
    rune::web::register_json_island("openchat-surface", parse_props, State::from_host, apply_props, view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-settings", settings::parse_props, settings::SettingsState::from_host, settings::apply_props, settings::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-appearance", appearance::parse_props, appearance::AppearanceState::from_host, appearance::apply_props, appearance::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-connectors", connectors::parse_props, connectors::ConnectorsState::from_host, connectors::apply_props, connectors::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-notifications", notifications::parse_props, notifications::NotificationsState::from_host, notifications::apply_props, notifications::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-models", models::parse_props, models::ModelsState::from_host, models::apply_props, models::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-data", data::parse_props, data::DataState::from_host, data::apply_props, data::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-pet-creation", pet_creation::parse_props, pet_creation::PetCreationState::from_host, pet_creation::apply_props, pet_creation::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-pets", pets::parse_props, pets::PetsState::from_host, pets::apply_props, pets::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-instructions", instructions::parse_props, instructions::InstructionsState::from_host, instructions::apply_props, instructions::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-memory", memory::parse_props, memory::MemoryState::from_host, memory::apply_props, memory::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-rule-form", rule_form::parse_props, rule_form::RuleFormState::from_host, rule_form::apply_props, rule_form::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-rules", rules::parse_props, rules::RulesState::from_host, rules::apply_props, rules::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-agents", agents::parse_props, agents::AgentsState::from_host, agents::apply_props, agents::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-accounts", accounts::parse_props, accounts::AccountsState::from_host, accounts::apply_props, accounts::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-chat-hero", chat_hero::parse_props, chat_hero::ChatHeroState::from_host, chat_hero::apply_props, chat_hero::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-attachment-chips", attachment_chips::parse_props, attachment_chips::AttachmentChipsState::from_host, attachment_chips::apply_props, attachment_chips::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-message-actions", message_actions::parse_props, message_actions::MessageActionsState::from_host, message_actions::apply_props, message_actions::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-error-card", error_card::parse_props, error_card::ErrorCardState::from_host, error_card::apply_props, error_card::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-error-banner", error_banner::parse_props, error_banner::ErrorBannerState::from_host, error_banner::apply_props, error_banner::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-reasoning-block", reasoning_block::parse_props, reasoning_block::ReasoningBlockState::from_host, reasoning_block::apply_props, reasoning_block::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-tool-card", tool_card::parse_props, tool_card::ToolCardState::from_host, tool_card::apply_props, tool_card::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-code-block", code_block::parse_props, code_block::CodeBlockState::from_host, code_block::apply_props, code_block::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-context-meter", context_meter::parse_props, context_meter::ContextMeterState::from_host, context_meter::apply_props, context_meter::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-time-separator", time_separator::parse_props, time_separator::TimeSeparatorState::from_host, time_separator::apply_props, time_separator::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-session-row-label", session_row_label::parse_props, session_row_label::SessionRowState::from_host, session_row_label::apply_props, session_row_label::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-session-search-row", session_search_row::parse_props, session_search_row::SessionSearchRowState::from_host, session_search_row::apply_props, session_search_row::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-composer-edit-notice", composer_edit_notice::parse_props, composer_edit_notice::ComposerEditNoticeState::from_host, composer_edit_notice::apply_props, composer_edit_notice::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-history-section-toggle", history_heading::parse_props, history_heading::HistoryHeadingState::from_host, history_heading::apply_props, history_heading::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-banner-notice", banner_notice::parse_props, banner_notice::BannerNoticeState::from_host, banner_notice::apply_props, banner_notice::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-chrome-icon", chrome_icon::parse_props, chrome_icon::ChromeIconState::from_host, chrome_icon::apply_props, chrome_icon::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-system-message", system_message::parse_props, system_message::SystemMessageState::from_host, system_message::apply_props, system_message::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-transcript-skeleton", transcript_skeleton::parse_props, transcript_skeleton::TranscriptSkeletonState::from_host, transcript_skeleton::apply_props, transcript_skeleton::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-unknown-part", unknown_part::parse_props, unknown_part::UnknownPartState::from_host, unknown_part::apply_props, unknown_part::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-approvals-badge", approvals_badge::parse_props, approvals_badge::ApprovalsBadgeState::from_host, approvals_badge::apply_props, approvals_badge::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-update-notice", update_notice::parse_props, update_notice::UpdateNoticeState::from_host, update_notice::apply_props, update_notice::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-install-hint", install_hint::parse_props, install_hint::InstallHintState::from_host, install_hint::apply_props, install_hint::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-queued-turns", queued_turns::parse_props, queued_turns::QueuedTurnsState::from_host, queued_turns::apply_props, queued_turns::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-compaction-notice", compaction_notice::parse_props, compaction_notice::CompactionNoticeState::from_host, compaction_notice::apply_props, compaction_notice::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-standing-rule-text", standing_rule_text::parse_props, standing_rule_text::StandingRuleTextState::from_host, standing_rule_text::apply_props, standing_rule_text::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-request-age", request_age::parse_props, request_age::RequestAgeState::from_host, request_age::apply_props, request_age::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-diagnostics-link", diagnostics_link::parse_props, diagnostics_link::DiagnosticsLinkState::from_host, diagnostics_link::apply_props, diagnostics_link::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-connection-notice", connection_notice::parse_props, connection_notice::ConnectionNoticeState::from_host, connection_notice::apply_props, connection_notice::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-subagent-status-badge", subagent_status_badge::parse_props, subagent_status_badge::SubagentStatusBadgeState::from_host, subagent_status_badge::apply_props, subagent_status_badge::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-subagent-status-trigger", subagent_status_trigger::parse_props, subagent_status_trigger::SubagentStatusTriggerState::from_host, subagent_status_trigger::apply_props, subagent_status_trigger::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-not-found-copy", not_found_copy::parse_props, not_found_copy::NotFoundCopyState::from_host, not_found_copy::apply_props, not_found_copy::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-usage-panel", usage_panel::parse_props, usage_panel::UsagePanelState::from_host, usage_panel::apply_props, usage_panel::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-session-link", session_link::parse_props, session_link::SessionLinkState::from_host, session_link::apply_props, session_link::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-companion-status-line", companion_status_line::parse_props, companion_status_line::CompanionStatusLineState::from_host, companion_status_line::apply_props, companion_status_line::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-first-run-header", first_run_header::parse_props, first_run_header::FirstRunHeaderState::from_host, first_run_header::apply_props, first_run_header::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-skill-auto-badge", skill_auto_badge::parse_props, skill_auto_badge::SkillAutoBadgeState::from_host, skill_auto_badge::apply_props, skill_auto_badge::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-palette-icon", palette_icon::parse_props, palette_icon::PaletteIconState::from_host, palette_icon::apply_props, palette_icon::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-library-empty-copy", library_empty_copy::parse_props, library_empty_copy::LibraryEmptyCopyState::from_host, library_empty_copy::apply_props, library_empty_copy::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-document-conflict-copy", document_conflict_copy::parse_props, document_conflict_copy::DocumentConflictCopyState::from_host, document_conflict_copy::apply_props, document_conflict_copy::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-server-status-rows", server_status_rows::parse_props, server_status_rows::ServerStatusRowsState::from_host, server_status_rows::apply_props, server_status_rows::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-fallback-settings-rows", fallback_settings_rows::parse_props, fallback_settings_rows::FallbackSettingsRowsState::from_host, fallback_settings_rows::apply_props, fallback_settings_rows::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-pending-share-chip", pending_share_chip::parse_props, pending_share_chip::PendingShareChipState::from_host, pending_share_chip::apply_props, pending_share_chip::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-archive-dialog-copy", archive_dialog_copy::parse_props, archive_dialog_copy::ArchiveDialogCopyState::from_host, archive_dialog_copy::apply_props, archive_dialog_copy::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-subagent-run-detail", subagent_run_detail::parse_props, subagent_run_detail::SubagentRunDetailState::from_host, subagent_run_detail::apply_props, subagent_run_detail::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-shortcuts-help-group", shortcuts_help_group::parse_props, shortcuts_help_group::ShortcutsHelpGroupState::from_host, shortcuts_help_group::apply_props, shortcuts_help_group::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-schedule-row-copy", schedule_row_copy::parse_props, schedule_row_copy::ScheduleRowCopyState::from_host, schedule_row_copy::apply_props, schedule_row_copy::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-remove-worktree-copy", remove_worktree_copy::parse_props, remove_worktree_copy::RemoveWorktreeCopyState::from_host, remove_worktree_copy::apply_props, remove_worktree_copy::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-accounts-invite-copy", accounts_invite_copy::parse_props, accounts_invite_copy::AccountsInviteCopyState::from_host, accounts_invite_copy::apply_props, accounts_invite_copy::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-companion-onboarding-copy", companion_onboarding_copy::parse_props, companion_onboarding_copy::CompanionOnboardingCopyState::from_host, companion_onboarding_copy::apply_props, companion_onboarding_copy::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-permission-request-copy", permission_request_copy::parse_props, permission_request_copy::PermissionRequestCopyState::from_host, permission_request_copy::apply_props, permission_request_copy::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-artifact-card-copy", artifact_card_copy::parse_props, artifact_card_copy::ArtifactCardCopyState::from_host, artifact_card_copy::apply_props, artifact_card_copy::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-email-card-copy", email_card_copy::parse_props, email_card_copy::EmailCardCopyState::from_host, email_card_copy::apply_props, email_card_copy::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-google-connect-header-copy", google_connect_header_copy::parse_props, google_connect_header_copy::GoogleConnectHeaderCopyState::from_host, google_connect_header_copy::apply_props, google_connect_header_copy::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-data-deletion-copy", data_deletion_copy::parse_props, data_deletion_copy::DataDeletionCopyState::from_host, data_deletion_copy::apply_props, data_deletion_copy::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-memory-prune-copy", memory_prune_copy::parse_props, memory_prune_copy::MemoryPruneCopyState::from_host, memory_prune_copy::apply_props, memory_prune_copy::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-remove-server-dialog-copy", remove_server_dialog_copy::parse_props, remove_server_dialog_copy::RemoveServerDialogCopyState::from_host, remove_server_dialog_copy::apply_props, remove_server_dialog_copy::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-dictation-consent-copy", dictation_consent_copy::parse_props, dictation_consent_copy::DictationConsentCopyState::from_host, dictation_consent_copy::apply_props, dictation_consent_copy::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-tools-review-copy", tools_review_copy::parse_props, tools_review_copy::ToolsReviewCopyState::from_host, tools_review_copy::apply_props, tools_review_copy::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-google-disconnect-dialog-copy", google_disconnect_dialog_copy::parse_props, google_disconnect_dialog_copy::GoogleDisconnectDialogCopyState::from_host, google_disconnect_dialog_copy::apply_props, google_disconnect_dialog_copy::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-chat-files-delete-dialog-copy", chat_files_delete_dialog_copy::parse_props, chat_files_delete_dialog_copy::ChatFilesDeleteDialogCopyState::from_host, chat_files_delete_dialog_copy::apply_props, chat_files_delete_dialog_copy::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-add-server-created-copy", add_server_created_copy::parse_props, add_server_created_copy::AddServerCreatedCopyState::from_host, add_server_created_copy::apply_props, add_server_created_copy::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-companion-activity-header-copy", companion_activity_header_copy::parse_props, companion_activity_header_copy::CompanionActivityHeaderCopyState::from_host, companion_activity_header_copy::apply_props, companion_activity_header_copy::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-memory-settings-copy", memory_settings_copy::parse_props, memory_settings_copy::MemorySettingsCopyState::from_host, memory_settings_copy::apply_props, memory_settings_copy::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-worktrees-note-copy", worktrees_note_copy::parse_props, worktrees_note_copy::WorktreesNoteCopyState::from_host, worktrees_note_copy::apply_props, worktrees_note_copy::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-tasks-server-note-copy", tasks_server_note_copy::parse_props, tasks_server_note_copy::TasksServerNoteCopyState::from_host, tasks_server_note_copy::apply_props, tasks_server_note_copy::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-pets-settings-header-copy", pets_settings_header_copy::parse_props, pets_settings_header_copy::PetsSettingsHeaderCopyState::from_host, pets_settings_header_copy::apply_props, pets_settings_header_copy::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-rules-editor-header-copy", rules_editor_header_copy::parse_props, rules_editor_header_copy::RulesEditorHeaderCopyState::from_host, rules_editor_header_copy::apply_props, rules_editor_header_copy::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-memory-shared-card-copy", memory_shared_card_copy::parse_props, memory_shared_card_copy::MemorySharedCardCopyState::from_host, memory_shared_card_copy::apply_props, memory_shared_card_copy::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-pet-delete-confirm-copy", pet_delete_confirm_copy::parse_props, pet_delete_confirm_copy::PetDeleteConfirmCopyState::from_host, pet_delete_confirm_copy::apply_props, pet_delete_confirm_copy::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-companion-entry-onboarding-card-copy", companion_entry_onboarding_card_copy::parse_props, companion_entry_onboarding_card_copy::CompanionEntryOnboardingCardCopyState::from_host, companion_entry_onboarding_card_copy::apply_props, companion_entry_onboarding_card_copy::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-models-settings-header-copy", models_settings_header_copy::parse_props, models_settings_header_copy::ModelsSettingsHeaderCopyState::from_host, models_settings_header_copy::apply_props, models_settings_header_copy::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-data-settings-header-copy", data_settings_header_copy::parse_props, data_settings_header_copy::DataSettingsHeaderCopyState::from_host, data_settings_header_copy::apply_props, data_settings_header_copy::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-notifications-settings-header-copy", notifications_settings_header_copy::parse_props, notifications_settings_header_copy::NotificationsSettingsHeaderCopyState::from_host, notifications_settings_header_copy::apply_props, notifications_settings_header_copy::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-agents-browser-default-hint-copy", agents_browser_default_hint_copy::parse_props, agents_browser_default_hint_copy::AgentsBrowserDefaultHintCopyState::from_host, agents_browser_default_hint_copy::apply_props, agents_browser_default_hint_copy::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-accounts-settings-header-copy", accounts_settings_header_copy::parse_props, accounts_settings_header_copy::AccountsSettingsHeaderCopyState::from_host, accounts_settings_header_copy::apply_props, accounts_settings_header_copy::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-pet-creation-header-copy", pet_creation_header_copy::parse_props, pet_creation_header_copy::PetCreationHeaderCopyState::from_host, pet_creation_header_copy::apply_props, pet_creation_header_copy::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-data-settings-note-copy", data_settings_note_copy::parse_props, data_settings_note_copy::DataSettingsNoteCopyState::from_host, data_settings_note_copy::apply_props, data_settings_note_copy::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-connectors-settings-header-copy", connectors_settings_header_copy::parse_props, connectors_settings_header_copy::ConnectorsSettingsHeaderCopyState::from_host, connectors_settings_header_copy::apply_props, connectors_settings_header_copy::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-library-page-header-copy", library_page_header_copy::parse_props, library_page_header_copy::LibraryPageHeaderCopyState::from_host, library_page_header_copy::apply_props, library_page_header_copy::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-agents-settings-header-copy", agents_settings_header_copy::parse_props, agents_settings_header_copy::AgentsSettingsHeaderCopyState::from_host, agents_settings_header_copy::apply_props, agents_settings_header_copy::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-appearance-settings-header-copy", appearance_settings_header_copy::parse_props, appearance_settings_header_copy::AppearanceSettingsHeaderCopyState::from_host, appearance_settings_header_copy::apply_props, appearance_settings_header_copy::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-models-host-default-copy", models_host_default_copy::parse_props, models_host_default_copy::ModelsHostDefaultCopyState::from_host, models_host_default_copy::apply_props, models_host_default_copy::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-image-gallery-heading-copy", image_gallery_heading_copy::parse_props, image_gallery_heading_copy::ImageGalleryHeadingCopyState::from_host, image_gallery_heading_copy::apply_props, image_gallery_heading_copy::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-search-disabled-hint-copy", search_disabled_hint_copy::parse_props, search_disabled_hint_copy::SearchDisabledHintCopyState::from_host, search_disabled_hint_copy::apply_props, search_disabled_hint_copy::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-models-browser-default-hint-copy", models_browser_default_hint_copy::parse_props, models_browser_default_hint_copy::ModelsBrowserDefaultHintCopyState::from_host, models_browser_default_hint_copy::apply_props, models_browser_default_hint_copy::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-memory-page-header-copy", memory_page_header_copy::parse_props, memory_page_header_copy::MemoryPageHeaderCopyState::from_host, memory_page_header_copy::apply_props, memory_page_header_copy::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-subagent-run-list-heading-copy", subagent_run_list_heading_copy::parse_props, subagent_run_list_heading_copy::SubagentRunListHeadingCopyState::from_host, subagent_run_list_heading_copy::apply_props, subagent_run_list_heading_copy::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-server-list-heading-copy", server_list_heading_copy::parse_props, server_list_heading_copy::ServerListHeadingCopyState::from_host, server_list_heading_copy::apply_props, server_list_heading_copy::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-search-idle-prompt-copy", search_idle_prompt_copy::parse_props, search_idle_prompt_copy::SearchIdlePromptCopyState::from_host, search_idle_prompt_copy::apply_props, search_idle_prompt_copy::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-tool-policy-write-default-note-copy", tool_policy_write_default_note_copy::parse_props, tool_policy_write_default_note_copy::ToolPolicyWriteDefaultNoteCopyState::from_host, tool_policy_write_default_note_copy::apply_props, tool_policy_write_default_note_copy::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-search-no-sources-copy", search_no_sources_copy::parse_props, search_no_sources_copy::SearchNoSourcesCopyState::from_host, search_no_sources_copy::apply_props, search_no_sources_copy::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-tool-inventory-empty-copy", tool_inventory_empty_copy::parse_props, tool_inventory_empty_copy::ToolInventoryEmptyCopyState::from_host, tool_inventory_empty_copy::apply_props, tool_inventory_empty_copy::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-shared-chat-readonly-note-copy", shared_chat_readonly_note_copy::parse_props, shared_chat_readonly_note_copy::SharedChatReadonlyNoteCopyState::from_host, shared_chat_readonly_note_copy::apply_props, shared_chat_readonly_note_copy::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-subagent-status-heading-copy", subagent_status_heading_copy::parse_props, subagent_status_heading_copy::SubagentStatusHeadingCopyState::from_host, subagent_status_heading_copy::apply_props, subagent_status_heading_copy::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-tasks-activity-description-copy", tasks_activity_description_copy::parse_props, tasks_activity_description_copy::TasksActivityDescriptionCopyState::from_host, tasks_activity_description_copy::apply_props, tasks_activity_description_copy::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-apps-no-skills-copy", apps_no_skills_copy::parse_props, apps_no_skills_copy::AppsNoSkillsCopyState::from_host, apps_no_skills_copy::apply_props, apps_no_skills_copy::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-shared-chat-unknown-body-copy", shared_chat_unknown_body_copy::parse_props, shared_chat_unknown_body_copy::SharedChatUnknownBodyCopyState::from_host, shared_chat_unknown_body_copy::apply_props, shared_chat_unknown_body_copy::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-apps-unavailable-copy", apps_unavailable_copy::parse_props, apps_unavailable_copy::AppsUnavailableCopyState::from_host, apps_unavailable_copy::apply_props, apps_unavailable_copy::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-tool-policy-read-ask-note-copy", tool_policy_read_ask_note_copy::parse_props, tool_policy_read_ask_note_copy::ToolPolicyReadAskNoteCopyState::from_host, tool_policy_read_ask_note_copy::apply_props, tool_policy_read_ask_note_copy::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
    rune::web::register_json_island("openchat-settings-nav-group-label-copy", settings_nav_group_label_copy::parse_props, settings_nav_group_label_copy::SettingsNavGroupLabelCopyState::from_host, settings_nav_group_label_copy::apply_props, settings_nav_group_label_copy::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))
}

/// Native runner for local iteration and headless trees.
#[cfg(not(target_arch = "wasm32"))]
pub fn run_app() {
    rune::run(rune::AppSpec::new(
        "OpenChat",
        (390.0, 760.0),
        || State {
            props: SurfaceProps::default(),
        },
        view,
    ));
}

#[cfg(test)]
mod tests {
    use super::*;
    use rune::{rune_json::Value, Env, Runtime};

    const DT: f64 = 1.0 / 60.0;
    const SIZE: (f32, f32) = (390.0, 760.0);

    fn app() -> rune::App<State> {
        rune::App::new(rune::AppSpec::new(
            "OpenChat",
            SIZE,
            || State {
                props: SurfaceProps::default(),
            },
            view,
        ))
    }

    fn by_key<'a>(node: &'a Value, key: &str) -> Option<&'a Value> {
        if node.get("key").and_then(Value::as_str) == Some(key) {
            return Some(node);
        }
        node.get("children")?
            .as_array()?
            .iter()
            .find_map(|child| by_key(child, key))
    }

    #[test]
    fn props_parse_from_json() {
        assert_eq!(parse_props(r#"{"queued":3}"#).unwrap().queued, 3);
        assert_eq!(parse_props("{}").unwrap().queued, 0);
        assert!(parse_props("[]").is_err());
    }

    #[test]
    fn surface_renders_and_button_updates_state() {
        let mut rt: Runtime<State> = app().headless_runtime(SIZE, Env::new(true, 1.0));
        rt.frame(0.0);

        let tree = rt.accessibility_json();
        assert!(by_key(&tree, "title").is_some(), "title is in the tree");
        let tagline = by_key(&tree, "tagline").expect("tagline from the i18n catalog");
        assert_eq!(
            tagline.get("name").and_then(Value::as_str),
            Some("A workspace for your agent.")
        );
        let button = by_key(&tree, "enqueue").expect("enqueue button");
        assert_eq!(
            button.get("name").and_then(Value::as_str),
            Some("Queue a message")
        );

        rt.click("enqueue");
        rt.frame(DT);
        assert_eq!(rt.state.props.queued, 1, "press handler mutated state");

        let after = rt.accessibility_json();
        let queued = by_key(&after, "queued").expect("queued label");
        assert!(
            queued.to_string().contains("1 queued"),
            "label shows the new count: {queued}"
        );
    }
}
