#[cfg(not(target_arch = "wasm32"))]
fn preview(screen: &str) -> Option<fn()> {
    match screen {
        "settings" => Some(openchat_rune::islands::settings::run_settings),
        "appearance" => Some(openchat_rune::islands::appearance::run_appearance),
        "connectors" => Some(openchat_rune::islands::connectors::run_connectors),
        "notifications" => Some(openchat_rune::islands::notifications::run_notifications),
        "models" => Some(openchat_rune::islands::models::run_models),
        "data" => Some(openchat_rune::islands::data::run_data),
        "instructions" => Some(openchat_rune::islands::instructions::run_instructions),
        "memory" => Some(openchat_rune::islands::memory::run_memory),
        "rules" => Some(openchat_rune::islands::rules::run_rules),
        "rule-form" => Some(openchat_rune::islands::rule_form::run_rule_form),
        "pets" => Some(openchat_rune::islands::pets::run_pets),
        "pet-creation" => Some(openchat_rune::islands::pet_creation::run_pet_creation),
        "agents" => Some(openchat_rune::islands::agents::run_agents),
        "accounts" => Some(openchat_rune::islands::accounts::run_accounts),
        "attachment-chips" => Some(openchat_rune::islands::attachment_chips::run_attachment_chips),
        "message-actions" => Some(openchat_rune::islands::message_actions::run_message_actions),
        "error-card" => Some(openchat_rune::islands::error_card::run_error_card),
        "error-banner" => Some(openchat_rune::islands::error_banner::run_error_banner),
        "reasoning-block" => Some(openchat_rune::islands::reasoning_block::run_reasoning_block),
        "tool-card" => Some(openchat_rune::islands::tool_card::run_tool_card),
        "code-block" => Some(openchat_rune::islands::code_block::run_code_block),
        "session-row-label" => Some(openchat_rune::islands::session_row_label::run_session_row_label),
        "composer-edit-notice" => Some(openchat_rune::islands::composer_edit_notice::run_composer_edit_notice),
        "history-section-toggle" => Some(openchat_rune::islands::history_heading::run_history_heading),
        "banner-notice" => Some(openchat_rune::islands::banner_notice::run_banner_notice),
        "chrome-icon" => Some(openchat_rune::islands::chrome_icon::run_chrome_icon),
        "system-message" => Some(openchat_rune::islands::system_message::run_system_message),
        "transcript-skeleton" => Some(openchat_rune::islands::transcript_skeleton::run_transcript_skeleton),
        "unknown-part" => Some(openchat_rune::islands::unknown_part::run_unknown_part),
        "queued-turns" => Some(openchat_rune::islands::queued_turns::run_queued_turns),
        "session-search-row" => Some(openchat_rune::islands::session_search_row::run_session_search_row),
        "approvals-badge" => Some(openchat_rune::islands::approvals_badge::run_approvals_badge),
        "update-notice" => Some(openchat_rune::islands::update_notice::run_update_notice),
        "install-hint" => Some(openchat_rune::islands::install_hint::run_install_hint),
        "compaction-notice" => Some(openchat_rune::islands::compaction_notice::run_compaction_notice),
        "standing-rule-text" => Some(openchat_rune::islands::standing_rule_text::run_standing_rule_text),
        "request-age" => Some(openchat_rune::islands::request_age::run_request_age),
        "diagnostics-link" => Some(openchat_rune::islands::diagnostics_link::run_diagnostics_link),
        "connection-notice" => Some(openchat_rune::islands::connection_notice::run_connection_notice),
        "subagent-status-badge" => Some(openchat_rune::islands::subagent_status_badge::run_subagent_status_badge),
        "subagent-status-trigger" => Some(openchat_rune::islands::subagent_status_trigger::run_subagent_status_trigger),
        "not-found-copy" => Some(openchat_rune::islands::not_found_copy::run_not_found_copy),
        "usage-panel" => Some(openchat_rune::islands::usage_panel::run_usage_panel),
        "session-link" => Some(openchat_rune::islands::session_link::run_session_link),
        "companion-status-line" => Some(openchat_rune::islands::companion_status_line::run_companion_status_line),
        "skill-auto-badge" => Some(openchat_rune::islands::skill_auto_badge::run_skill_auto_badge),
        "palette-icon" => Some(openchat_rune::islands::palette_icon::run_palette_icon),
        "library-empty-copy" => Some(openchat_rune::islands::library_empty_copy::run_library_empty_copy),
        "document-conflict-copy" => Some(openchat_rune::islands::document_conflict_copy::run_document_conflict_copy),
        "first-run-header" => Some(openchat_rune::islands::first_run_header::run_first_run_header),
        "server-status-rows" => Some(openchat_rune::islands::server_status_rows::run_server_status_rows),
        "fallback-settings-rows" => Some(openchat_rune::islands::fallback_settings_rows::run_fallback_settings_rows),
        "pending-share-chip" => Some(openchat_rune::islands::pending_share_chip::run_pending_share_chip),
        "archive-dialog-copy" => Some(openchat_rune::islands::archive_dialog_copy::run_archive_dialog_copy),
        "subagent-run-detail" => Some(openchat_rune::islands::subagent_run_detail::run_subagent_run_detail),
        "shortcuts-help-group" => Some(openchat_rune::islands::shortcuts_help_group::run_shortcuts_help_group),
        "schedule-row-copy" => Some(openchat_rune::islands::schedule_row_copy::run_schedule_row_copy),
        "remove-worktree-copy" => Some(openchat_rune::islands::remove_worktree_copy::run_remove_worktree_copy),
        "accounts-invite-copy" => Some(openchat_rune::islands::accounts_invite_copy::run_accounts_invite_copy),
        "companion-onboarding-copy" => Some(openchat_rune::islands::companion_onboarding_copy::run_companion_onboarding_copy),
        "permission-request-copy" => Some(openchat_rune::islands::permission_request_copy::run_permission_request_copy),
        "artifact-card-copy" => Some(openchat_rune::islands::artifact_card_copy::run_artifact_card_copy),
        "email-card-copy" => Some(openchat_rune::islands::email_card_copy::run_email_card_copy),
        "google-connect-header-copy" => Some(openchat_rune::islands::google_connect_header_copy::run_google_connect_header_copy),
        "data-deletion-copy" => Some(openchat_rune::islands::data_deletion_copy::run_data_deletion_copy),
        "memory-prune-copy" => Some(openchat_rune::islands::memory_prune_copy::run_memory_prune_copy),
        "remove-server-dialog-copy" => Some(openchat_rune::islands::remove_server_dialog_copy::run_remove_server_dialog_copy),
        "dictation-consent-copy" => Some(openchat_rune::islands::dictation_consent_copy::run_dictation_consent_copy),
        "tools-review-copy" => Some(openchat_rune::islands::tools_review_copy::run_tools_review_copy),
        "google-disconnect-dialog-copy" => Some(openchat_rune::islands::google_disconnect_dialog_copy::run_google_disconnect_dialog_copy),
        "chat-files-delete-dialog-copy" => Some(openchat_rune::islands::chat_files_delete_dialog_copy::run_chat_files_delete_dialog_copy),
        "add-server-created-copy" => Some(openchat_rune::islands::add_server_created_copy::run_add_server_created_copy),
        "companion-activity-header-copy" => Some(openchat_rune::islands::companion_activity_header_copy::run_companion_activity_header_copy),
        "memory-settings-copy" => Some(openchat_rune::islands::memory_settings_copy::run_memory_settings_copy),
        "worktrees-note-copy" => Some(openchat_rune::islands::worktrees_note_copy::run_worktrees_note_copy),
        "tasks-server-note-copy" => Some(openchat_rune::islands::tasks_server_note_copy::run_tasks_server_note_copy),
        "pets-settings-header-copy" => Some(openchat_rune::islands::pets_settings_header_copy::run_pets_settings_header_copy),
        "rules-editor-header-copy" => Some(openchat_rune::islands::rules_editor_header_copy::run_rules_editor_header_copy),
        "memory-shared-card-copy" => Some(openchat_rune::islands::memory_shared_card_copy::run_memory_shared_card_copy),
        "pet-delete-confirm-copy" => Some(openchat_rune::islands::pet_delete_confirm_copy::run_pet_delete_confirm_copy),
        "companion-entry-onboarding-card-copy" => Some(openchat_rune::islands::companion_entry_onboarding_card_copy::run_companion_entry_onboarding_card_copy),
        "models-settings-header-copy" => Some(openchat_rune::islands::models_settings_header_copy::run_models_settings_header_copy),
        "data-settings-header-copy" => Some(openchat_rune::islands::data_settings_header_copy::run_data_settings_header_copy),
        "notifications-settings-header-copy" => Some(openchat_rune::islands::notifications_settings_header_copy::run_notifications_settings_header_copy),
        "agents-browser-default-hint-copy" => Some(openchat_rune::islands::agents_browser_default_hint_copy::run_agents_browser_default_hint_copy),
        "accounts-settings-header-copy" => Some(openchat_rune::islands::accounts_settings_header_copy::run_accounts_settings_header_copy),
        "pet-creation-header-copy" => Some(openchat_rune::islands::pet_creation_header_copy::run_pet_creation_header_copy),
        "data-settings-note-copy" => Some(openchat_rune::islands::data_settings_note_copy::run_data_settings_note_copy),
        "connectors-settings-header-copy" => Some(openchat_rune::islands::connectors_settings_header_copy::run_connectors_settings_header_copy),
        "library-page-header-copy" => Some(openchat_rune::islands::library_page_header_copy::run_library_page_header_copy),
        "agents-settings-header-copy" => Some(openchat_rune::islands::agents_settings_header_copy::run_agents_settings_header_copy),
        "appearance-settings-header-copy" => Some(openchat_rune::islands::appearance_settings_header_copy::run_appearance_settings_header_copy),
        "models-host-default-copy" => Some(openchat_rune::islands::models_host_default_copy::run_models_host_default_copy),
        "image-gallery-heading-copy" => Some(openchat_rune::islands::image_gallery_heading_copy::run_image_gallery_heading_copy),
        "search-disabled-hint-copy" => Some(openchat_rune::islands::search_disabled_hint_copy::run_search_disabled_hint_copy),
        "models-browser-default-hint-copy" => Some(openchat_rune::islands::models_browser_default_hint_copy::run_models_browser_default_hint_copy),
        "memory-page-header-copy" => Some(openchat_rune::islands::memory_page_header_copy::run_memory_page_header_copy),
        "subagent-run-list-heading-copy" => Some(openchat_rune::islands::subagent_run_list_heading_copy::run_subagent_run_list_heading_copy),
        "server-list-heading-copy" => Some(openchat_rune::islands::server_list_heading_copy::run_server_list_heading_copy),
        "search-idle-prompt-copy" => Some(openchat_rune::islands::search_idle_prompt_copy::run_search_idle_prompt_copy),
        "tool-policy-write-default-note-copy" => Some(openchat_rune::islands::tool_policy_write_default_note_copy::run_tool_policy_write_default_note_copy),
        "search-no-sources-copy" => Some(openchat_rune::islands::search_no_sources_copy::run_search_no_sources_copy),
        "tool-inventory-empty-copy" => Some(openchat_rune::islands::tool_inventory_empty_copy::run_tool_inventory_empty_copy),
        "shared-chat-readonly-note-copy" => Some(openchat_rune::islands::shared_chat_readonly_note_copy::run_shared_chat_readonly_note_copy),
        "subagent-status-heading-copy" => Some(openchat_rune::islands::subagent_status_heading_copy::run_subagent_status_heading_copy),
        "tasks-activity-description-copy" => Some(openchat_rune::islands::tasks_activity_description_copy::run_tasks_activity_description_copy),
        "apps-no-skills-copy" => Some(openchat_rune::islands::apps_no_skills_copy::run_apps_no_skills_copy),
        "shared-chat-unknown-body-copy" => Some(openchat_rune::islands::shared_chat_unknown_body_copy::run_shared_chat_unknown_body_copy),
        "apps-unavailable-copy" => Some(openchat_rune::islands::apps_unavailable_copy::run_apps_unavailable_copy),
        "tool-policy-read-ask-note-copy" => Some(openchat_rune::islands::tool_policy_read_ask_note_copy::run_tool_policy_read_ask_note_copy),
        "settings-nav-group-label-copy" => Some(openchat_rune::islands::settings_nav_group_label_copy::run_settings_nav_group_label_copy),
        _ => None,
    }
}

/// Island runners are native-only (`rune::run` previews); on wasm the
/// preview dispatch is empty so all-targets checks stay green.
#[cfg(target_arch = "wasm32")]
fn preview(_screen: &str) -> Option<fn()> {
    None
}

fn requested_screen(args: impl IntoIterator<Item = String>) -> Result<Option<String>, ()> {
    let mut requested = None;
    for argument in args {
        if argument == "--screen" {
            return Err(());
        }
        if let Some(screen) = argument.strip_prefix("--screen=") {
            if requested.is_some() {
                return Err(());
            }
            requested = Some(screen.to_owned());
        }
    }
    Ok(requested)
}

fn main() {
    match requested_screen(std::env::args().skip(1)) {
        Ok(None) => {
            #[cfg(not(target_arch = "wasm32"))]
            openchat_rune::run_app();
        }
        Ok(Some(screen)) => match preview(&screen) {
            Some(run) => run(),
            None => {
                eprintln!("unknown preview screen");
                std::process::exit(2);
            }
        },
        Err(()) => {
            eprintln!("expected one --screen=<name>");
            std::process::exit(2);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{preview, requested_screen};

    #[test]
    fn screen_dispatch_preserves_existing_names_and_rejects_unknown_names() {
        assert!(preview("settings").is_some());
        assert!(preview("appearance").is_some());
        assert!(preview("settings-nav-group-label-copy").is_some());
        assert!(preview("not-a-screen").is_none());
    }

    #[test]
    fn screen_argument_is_explicit_and_unambiguous() {
        assert_eq!(
            requested_screen(vec!["--screen=settings".into()]),
            Ok(Some("settings".into()))
        );
        assert_eq!(requested_screen(vec!["--tree".into()]), Ok(None));
        assert!(requested_screen(vec!["--screen".into()]).is_err());
        assert!(requested_screen(vec![
            "--screen=settings".into(),
            "--screen=appearance".into(),
        ])
        .is_err());
    }
}
