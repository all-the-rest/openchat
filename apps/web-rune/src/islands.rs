//! The 115-island registry mounted by the React shell (handover §2).
//!
//! Registration mechanics (must be preserved): one registration per line;
//! the final registration in [`register_all`] is the tail expression
//! returning `Result<(), String>` via `.map_err(...)` without `?`; every
//! earlier line ends `?;`. Merging parallel slice branches needs the
//! dedupe-aware tail resolver (dedupe by island name keeping first
//! occurrence, incoming-only registrations move to the end, then
//! renormalize the `?;` chain).

#[cfg(target_arch = "wasm32")]
use crate::surface;

#[path = "accounts.rs"]
pub mod accounts;
#[path = "accounts_invite_copy.rs"]
pub mod accounts_invite_copy;
#[path = "accounts_settings_header_copy.rs"]
pub mod accounts_settings_header_copy;
#[path = "add_server_created_copy.rs"]
pub mod add_server_created_copy;
#[path = "archive_dialog_copy.rs"]
pub mod archive_dialog_copy;
#[path = "approvals_badge.rs"]
pub mod approvals_badge;
#[path = "apps_unavailable_copy.rs"]
pub mod apps_unavailable_copy;
#[path = "artifact_card_copy.rs"]
pub mod artifact_card_copy;
#[path = "attachment_chips.rs"]
pub mod attachment_chips;
#[path = "banner_notice.rs"]
pub mod banner_notice;
#[path = "chat_files_delete_dialog_copy.rs"]
pub mod chat_files_delete_dialog_copy;
#[path = "chat_hero.rs"]
pub mod chat_hero;
#[path = "chrome_icon.rs"]
pub mod chrome_icon;
#[path = "code_block.rs"]
pub mod code_block;
#[path = "companion_activity_header_copy.rs"]
pub mod companion_activity_header_copy;
#[path = "companion_entry_onboarding_card_copy.rs"]
pub mod companion_entry_onboarding_card_copy;
#[path = "companion_onboarding_copy.rs"]
pub mod companion_onboarding_copy;
#[path = "companion_status_line.rs"]
pub mod companion_status_line;
#[path = "compaction_notice.rs"]
pub mod compaction_notice;
#[path = "composer_edit_notice.rs"]
pub mod composer_edit_notice;
#[path = "connection_notice.rs"]
pub mod connection_notice;
#[path = "context_meter.rs"]
pub mod context_meter;
#[path = "error_banner.rs"]
pub mod error_banner;
#[path = "error_card.rs"]
pub mod error_card;
#[path = "fallback_settings_rows.rs"]
pub mod fallback_settings_rows;
#[path = "first_run_header.rs"]
pub mod first_run_header;
#[path = "google_connect_header_copy.rs"]
pub mod google_connect_header_copy;
#[path = "google_disconnect_dialog_copy.rs"]
pub mod google_disconnect_dialog_copy;
#[path = "history_heading.rs"]
pub mod history_heading;
#[path = "agents.rs"]
pub mod agents;
#[path = "agents_browser_default_hint_copy.rs"]
pub mod agents_browser_default_hint_copy;
#[path = "agents_settings_header_copy.rs"]
pub mod agents_settings_header_copy;
#[path = "appearance.rs"]
pub mod appearance;
#[path = "appearance_settings_header_copy.rs"]
pub mod appearance_settings_header_copy;
#[path = "apps_no_skills_copy.rs"]
pub mod apps_no_skills_copy;
#[path = "connectors.rs"]
pub mod connectors;
#[path = "connectors_settings_header_copy.rs"]
pub mod connectors_settings_header_copy;
#[path = "data.rs"]
pub mod data;
#[path = "data_deletion_copy.rs"]
pub mod data_deletion_copy;
#[path = "data_settings_header_copy.rs"]
pub mod data_settings_header_copy;
#[path = "data_settings_note_copy.rs"]
pub mod data_settings_note_copy;
#[path = "diagnostics_link.rs"]
pub mod diagnostics_link;
#[path = "dictation_consent_copy.rs"]
pub mod dictation_consent_copy;
#[path = "document_conflict_copy.rs"]
pub mod document_conflict_copy;
#[path = "email_card_copy.rs"]
pub mod email_card_copy;
#[path = "image_gallery_heading_copy.rs"]
pub mod image_gallery_heading_copy;
#[path = "instructions.rs"]
pub mod instructions;
#[path = "install_hint.rs"]
pub mod install_hint;
#[path = "library_empty_copy.rs"]
pub mod library_empty_copy;
#[path = "library_page_header_copy.rs"]
pub mod library_page_header_copy;
#[path = "memory.rs"]
pub mod memory;
#[path = "memory_page_header_copy.rs"]
pub mod memory_page_header_copy;
#[path = "memory_prune_copy.rs"]
pub mod memory_prune_copy;
#[path = "memory_shared_card_copy.rs"]
pub mod memory_shared_card_copy;
#[path = "memory_settings_copy.rs"]
pub mod memory_settings_copy;
#[path = "message_actions.rs"]
pub mod message_actions;
#[path = "rule_form.rs"]
pub mod rule_form;
#[path = "rules.rs"]
pub mod rules;
#[path = "rules_editor_header_copy.rs"]
pub mod rules_editor_header_copy;
#[path = "schedule_row_copy.rs"]
pub mod schedule_row_copy;
#[path = "models.rs"]
pub mod models;
#[path = "models_browser_default_hint_copy.rs"]
pub mod models_browser_default_hint_copy;
#[path = "models_host_default_copy.rs"]
pub mod models_host_default_copy;
#[path = "models_settings_header_copy.rs"]
pub mod models_settings_header_copy;
#[path = "notifications.rs"]
pub mod notifications;
#[path = "notifications_settings_header_copy.rs"]
pub mod notifications_settings_header_copy;
#[path = "not_found_copy.rs"]
pub mod not_found_copy;
#[path = "palette_icon.rs"]
pub mod palette_icon;
#[path = "pending_share_chip.rs"]
pub mod pending_share_chip;
#[path = "permission_request_copy.rs"]
pub mod permission_request_copy;
#[path = "pet_creation.rs"]
pub mod pet_creation;
#[path = "pet_creation_header_copy.rs"]
pub mod pet_creation_header_copy;
#[path = "pet_delete_confirm_copy.rs"]
pub mod pet_delete_confirm_copy;
#[path = "pets.rs"]
pub mod pets;
#[path = "pets_settings_header_copy.rs"]
pub mod pets_settings_header_copy;
#[path = "queued_turns.rs"]
pub mod queued_turns;
#[path = "reasoning_block.rs"]
pub mod reasoning_block;
#[path = "request_age.rs"]
pub mod request_age;
#[path = "remove_server_dialog_copy.rs"]
pub mod remove_server_dialog_copy;
#[path = "remove_worktree_copy.rs"]
pub mod remove_worktree_copy;
#[path = "search_disabled_hint_copy.rs"]
pub mod search_disabled_hint_copy;
#[path = "search_idle_prompt_copy.rs"]
pub mod search_idle_prompt_copy;
#[path = "search_no_sources_copy.rs"]
pub mod search_no_sources_copy;
#[path = "session_link.rs"]
pub mod session_link;
#[path = "session_row_label.rs"]
pub mod session_row_label;
#[path = "session_search_row.rs"]
pub mod session_search_row;
#[path = "server_list_heading_copy.rs"]
pub mod server_list_heading_copy;
#[path = "server_status_rows.rs"]
pub mod server_status_rows;
#[path = "settings.rs"]
pub mod settings;
#[path = "settings_nav_group_label_copy.rs"]
pub mod settings_nav_group_label_copy;
#[path = "shared_chat_readonly_note_copy.rs"]
pub mod shared_chat_readonly_note_copy;
#[path = "shared_chat_unknown_body_copy.rs"]
pub mod shared_chat_unknown_body_copy;
#[path = "shortcuts_help_group.rs"]
pub mod shortcuts_help_group;
#[path = "skill_auto_badge.rs"]
pub mod skill_auto_badge;
#[path = "standing_rule_text.rs"]
pub mod standing_rule_text;
#[path = "subagent_run_detail.rs"]
pub mod subagent_run_detail;
#[path = "subagent_run_list_heading_copy.rs"]
pub mod subagent_run_list_heading_copy;
#[path = "subagent_status_badge.rs"]
pub mod subagent_status_badge;
#[path = "subagent_status_heading_copy.rs"]
pub mod subagent_status_heading_copy;
#[path = "subagent_status_trigger.rs"]
pub mod subagent_status_trigger;
#[path = "system_message.rs"]
pub mod system_message;
#[path = "tasks_activity_description_copy.rs"]
pub mod tasks_activity_description_copy;
#[path = "tasks_server_note_copy.rs"]
pub mod tasks_server_note_copy;
#[path = "time_separator.rs"]
pub mod time_separator;
#[path = "tools_review_copy.rs"]
pub mod tools_review_copy;
#[path = "transcript_skeleton.rs"]
pub mod transcript_skeleton;
#[path = "tool_card.rs"]
pub mod tool_card;
#[path = "tool_policy_read_ask_note_copy.rs"]
pub mod tool_policy_read_ask_note_copy;
#[path = "tool_policy_write_default_note_copy.rs"]
pub mod tool_policy_write_default_note_copy;
#[path = "tool_inventory_empty_copy.rs"]
pub mod tool_inventory_empty_copy;
#[path = "update_notice.rs"]
pub mod update_notice;
#[path = "usage_panel.rs"]
pub mod usage_panel;
#[path = "unknown_part.rs"]
pub mod unknown_part;
#[path = "worktrees_note_copy.rs"]
pub mod worktrees_note_copy;

/// Registers every island. Wasm-only: island mounting exists only on web.
#[cfg(target_arch = "wasm32")]
pub fn register_all() -> Result<(), String> {
    rune::web::register_json_island("openchat-surface", surface::parse_props, surface::State::from_host, surface::apply_props, surface::view).map_err(|err| wasm_bindgen::JsValue::from_str(&err))?;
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
