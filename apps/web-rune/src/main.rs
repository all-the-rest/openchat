fn main() {
    if std::env::args().any(|arg| arg == "--settings") {
        openchat_rune::islands::settings::run_settings();
    } else if std::env::args().any(|arg| arg == "--appearance") {
        openchat_rune::islands::appearance::run_appearance();
    } else if std::env::args().any(|arg| arg == "--connectors") {
        openchat_rune::islands::connectors::run_connectors();
    } else if std::env::args().any(|arg| arg == "--notifications") {
        openchat_rune::islands::notifications::run_notifications();
    } else if std::env::args().any(|arg| arg == "--models") {
        openchat_rune::islands::models::run_models();
    } else if std::env::args().any(|arg| arg == "--data") {
        openchat_rune::islands::data::run_data();
    } else if std::env::args().any(|arg| arg == "--instructions") {
        openchat_rune::islands::instructions::run_instructions();
    } else if std::env::args().any(|arg| arg == "--memory") {
        openchat_rune::islands::memory::run_memory();
    } else if std::env::args().any(|arg| arg == "--rules") {
        openchat_rune::islands::rules::run_rules();
    } else if std::env::args().any(|arg| arg == "--rule-form") {
        openchat_rune::islands::rule_form::run_rule_form();
    } else if std::env::args().any(|arg| arg == "--pets") {
        openchat_rune::islands::pets::run_pets();
    } else if std::env::args().any(|arg| arg == "--pet-creation") {
        openchat_rune::islands::pet_creation::run_pet_creation();
    } else if std::env::args().any(|arg| arg == "--agents") {
        openchat_rune::islands::agents::run_agents();
    } else if std::env::args().any(|arg| arg == "--accounts") {
        openchat_rune::islands::accounts::run_accounts();
    } else if std::env::args().any(|arg| arg == "--attachment-chips") {
        openchat_rune::islands::attachment_chips::run_attachment_chips();
    } else if std::env::args().any(|arg| arg == "--message-actions") {
        openchat_rune::islands::message_actions::run_message_actions();
    } else if std::env::args().any(|arg| arg == "--error-card") {
        openchat_rune::islands::error_card::run_error_card();
    } else if std::env::args().any(|arg| arg == "--error-banner") {
        openchat_rune::islands::error_banner::run_error_banner();
    } else if std::env::args().any(|arg| arg == "--reasoning-block") {
        openchat_rune::islands::reasoning_block::run_reasoning_block();
    } else if std::env::args().any(|arg| arg == "--tool-card") {
        openchat_rune::islands::tool_card::run_tool_card();
    } else if std::env::args().any(|arg| arg == "--code-block") {
        openchat_rune::islands::code_block::run_code_block();
    } else if std::env::args().any(|arg| arg == "--session-row-label") {
        openchat_rune::islands::session_row_label::run_session_row_label();
    } else if std::env::args().any(|arg| arg == "--composer-edit-notice") {
        openchat_rune::islands::composer_edit_notice::run_composer_edit_notice();
    } else if std::env::args().any(|arg| arg == "--history-section-toggle") {
        openchat_rune::islands::history_heading::run_history_heading();
    } else if std::env::args().any(|arg| arg == "--banner-notice") {
        openchat_rune::islands::banner_notice::run_banner_notice();
    } else if std::env::args().any(|arg| arg == "--chrome-icon") {
        openchat_rune::islands::chrome_icon::run_chrome_icon();
    } else if std::env::args().any(|arg| arg == "--system-message") {
        openchat_rune::islands::system_message::run_system_message();
    } else if std::env::args().any(|arg| arg == "--transcript-skeleton") {
        openchat_rune::islands::transcript_skeleton::run_transcript_skeleton();
    } else if std::env::args().any(|arg| arg == "--unknown-part") {
        openchat_rune::islands::unknown_part::run_unknown_part();
    } else if std::env::args().any(|arg| arg == "--queued-turns") {
        openchat_rune::islands::queued_turns::run_queued_turns();
    } else if std::env::args().any(|arg| arg == "--session-search-row") {
        openchat_rune::islands::session_search_row::run_session_search_row();
    } else if std::env::args().any(|arg| arg == "--approvals-badge") {
        openchat_rune::islands::approvals_badge::run_approvals_badge();
    } else if std::env::args().any(|arg| arg == "--update-notice") {
        openchat_rune::islands::update_notice::run_update_notice();
    } else if std::env::args().any(|arg| arg == "--install-hint") {
        openchat_rune::islands::install_hint::run_install_hint();
    } else if std::env::args().any(|arg| arg == "--compaction-notice") {
        openchat_rune::islands::compaction_notice::run_compaction_notice();
    } else if std::env::args().any(|arg| arg == "--standing-rule-text") {
        openchat_rune::islands::standing_rule_text::run_standing_rule_text();
    } else if std::env::args().any(|arg| arg == "--request-age") {
        openchat_rune::islands::request_age::run_request_age();
    } else if std::env::args().any(|arg| arg == "--diagnostics-link") {
        openchat_rune::islands::diagnostics_link::run_diagnostics_link();
    } else if std::env::args().any(|arg| arg == "--connection-notice") {
        openchat_rune::islands::connection_notice::run_connection_notice();
    } else if std::env::args().any(|arg| arg == "--subagent-status-badge") {
        openchat_rune::islands::subagent_status_badge::run_subagent_status_badge();
    } else if std::env::args().any(|arg| arg == "--subagent-status-trigger") {
        openchat_rune::islands::subagent_status_trigger::run_subagent_status_trigger();
    } else if std::env::args().any(|arg| arg == "--not-found-copy") {
        openchat_rune::islands::not_found_copy::run_not_found_copy();
    } else if std::env::args().any(|arg| arg == "--usage-panel") {
        openchat_rune::islands::usage_panel::run_usage_panel();
    } else if std::env::args().any(|arg| arg == "--session-link") {
        openchat_rune::islands::session_link::run_session_link();
    } else if std::env::args().any(|arg| arg == "--companion-status-line") {
        openchat_rune::islands::companion_status_line::run_companion_status_line();
    } else if std::env::args().any(|arg| arg == "--skill-auto-badge") {
        openchat_rune::islands::skill_auto_badge::run_skill_auto_badge();
    } else if std::env::args().any(|arg| arg == "--palette-icon") {
        openchat_rune::islands::palette_icon::run_palette_icon();
    } else if std::env::args().any(|arg| arg == "--library-empty-copy") {
        openchat_rune::islands::library_empty_copy::run_library_empty_copy();
    } else if std::env::args().any(|arg| arg == "--document-conflict-copy") {
        openchat_rune::islands::document_conflict_copy::run_document_conflict_copy();
    } else if std::env::args().any(|arg| arg == "--first-run-header") {
        openchat_rune::islands::first_run_header::run_first_run_header();
    } else if std::env::args().any(|arg| arg == "--server-status-rows") {
        openchat_rune::islands::server_status_rows::run_server_status_rows();
    } else if std::env::args().any(|arg| arg == "--fallback-settings-rows") {
        openchat_rune::islands::fallback_settings_rows::run_fallback_settings_rows();
    } else if std::env::args().any(|arg| arg == "--pending-share-chip") {
        openchat_rune::islands::pending_share_chip::run_pending_share_chip();
    } else if std::env::args().any(|arg| arg == "--archive-dialog-copy") {
        openchat_rune::islands::archive_dialog_copy::run_archive_dialog_copy();
    } else if std::env::args().any(|arg| arg == "--subagent-run-detail") {
        openchat_rune::islands::subagent_run_detail::run_subagent_run_detail();
    } else if std::env::args().any(|arg| arg == "--shortcuts-help-group") {
        openchat_rune::islands::shortcuts_help_group::run_shortcuts_help_group();
    } else if std::env::args().any(|arg| arg == "--schedule-row-copy") {
        openchat_rune::islands::schedule_row_copy::run_schedule_row_copy();
    } else if std::env::args().any(|arg| arg == "--remove-worktree-copy") {
        openchat_rune::islands::remove_worktree_copy::run_remove_worktree_copy();
    } else if std::env::args().any(|arg| arg == "--accounts-invite-copy") {
        openchat_rune::islands::accounts_invite_copy::run_accounts_invite_copy();
    } else if std::env::args().any(|arg| arg == "--companion-onboarding-copy") {
        openchat_rune::islands::companion_onboarding_copy::run_companion_onboarding_copy();
    } else if std::env::args().any(|arg| arg == "--permission-request-copy") {
        openchat_rune::islands::permission_request_copy::run_permission_request_copy();
    } else if std::env::args().any(|arg| arg == "--artifact-card-copy") {
        openchat_rune::islands::artifact_card_copy::run_artifact_card_copy();
    } else if std::env::args().any(|arg| arg == "--email-card-copy") {
        openchat_rune::islands::email_card_copy::run_email_card_copy();
    } else if std::env::args().any(|arg| arg == "--google-connect-header-copy") {
        openchat_rune::islands::google_connect_header_copy::run_google_connect_header_copy();
    } else if std::env::args().any(|arg| arg == "--data-deletion-copy") {
        openchat_rune::islands::data_deletion_copy::run_data_deletion_copy();
    } else if std::env::args().any(|arg| arg == "--memory-prune-copy") {
        openchat_rune::islands::memory_prune_copy::run_memory_prune_copy();
    } else if std::env::args().any(|arg| arg == "--remove-server-dialog-copy") {
        openchat_rune::islands::remove_server_dialog_copy::run_remove_server_dialog_copy();
    } else if std::env::args().any(|arg| arg == "--dictation-consent-copy") {
        openchat_rune::islands::dictation_consent_copy::run_dictation_consent_copy();
    } else if std::env::args().any(|arg| arg == "--tools-review-copy") {
        openchat_rune::islands::tools_review_copy::run_tools_review_copy();
    } else if std::env::args().any(|arg| arg == "--google-disconnect-dialog-copy") {
        openchat_rune::islands::google_disconnect_dialog_copy::run_google_disconnect_dialog_copy();
    } else if std::env::args().any(|arg| arg == "--chat-files-delete-dialog-copy") {
        openchat_rune::islands::chat_files_delete_dialog_copy::run_chat_files_delete_dialog_copy();
    } else if std::env::args().any(|arg| arg == "--add-server-created-copy") {
        openchat_rune::islands::add_server_created_copy::run_add_server_created_copy();
    } else if std::env::args().any(|arg| arg == "--companion-activity-header-copy") {
        openchat_rune::islands::companion_activity_header_copy::run_companion_activity_header_copy();
    } else if std::env::args().any(|arg| arg == "--memory-settings-copy") {
        openchat_rune::islands::memory_settings_copy::run_memory_settings_copy();
    } else if std::env::args().any(|arg| arg == "--worktrees-note-copy") {
        openchat_rune::islands::worktrees_note_copy::run_worktrees_note_copy();
    } else if std::env::args().any(|arg| arg == "--tasks-server-note-copy") {
        openchat_rune::islands::tasks_server_note_copy::run_tasks_server_note_copy();
    } else if std::env::args().any(|arg| arg == "--pets-settings-header-copy") {
        openchat_rune::islands::pets_settings_header_copy::run_pets_settings_header_copy();
    } else if std::env::args().any(|arg| arg == "--rules-editor-header-copy") {
        openchat_rune::islands::rules_editor_header_copy::run_rules_editor_header_copy();
    } else if std::env::args().any(|arg| arg == "--memory-shared-card-copy") {
        openchat_rune::islands::memory_shared_card_copy::run_memory_shared_card_copy();
    } else if std::env::args().any(|arg| arg == "--pet-delete-confirm-copy") {
        openchat_rune::islands::pet_delete_confirm_copy::run_pet_delete_confirm_copy();
    } else if std::env::args().any(|arg| arg == "--companion-entry-onboarding-card-copy") {
        openchat_rune::islands::companion_entry_onboarding_card_copy::run_companion_entry_onboarding_card_copy();
    } else if std::env::args().any(|arg| arg == "--models-settings-header-copy") {
        openchat_rune::islands::models_settings_header_copy::run_models_settings_header_copy();
    } else if std::env::args().any(|arg| arg == "--data-settings-header-copy") {
        openchat_rune::islands::data_settings_header_copy::run_data_settings_header_copy();
    } else if std::env::args().any(|arg| arg == "--notifications-settings-header-copy") {
        openchat_rune::islands::notifications_settings_header_copy::run_notifications_settings_header_copy();
    } else if std::env::args().any(|arg| arg == "--agents-browser-default-hint-copy") {
        openchat_rune::islands::agents_browser_default_hint_copy::run_agents_browser_default_hint_copy();
    } else if std::env::args().any(|arg| arg == "--accounts-settings-header-copy") {
        openchat_rune::islands::accounts_settings_header_copy::run_accounts_settings_header_copy();
    } else if std::env::args().any(|arg| arg == "--pet-creation-header-copy") {
        openchat_rune::islands::pet_creation_header_copy::run_pet_creation_header_copy();
    } else if std::env::args().any(|arg| arg == "--data-settings-note-copy") {
        openchat_rune::islands::data_settings_note_copy::run_data_settings_note_copy();
    } else if std::env::args().any(|arg| arg == "--connectors-settings-header-copy") {
        openchat_rune::islands::connectors_settings_header_copy::run_connectors_settings_header_copy();
    } else if std::env::args().any(|arg| arg == "--library-page-header-copy") {
        openchat_rune::islands::library_page_header_copy::run_library_page_header_copy();
    } else if std::env::args().any(|arg| arg == "--agents-settings-header-copy") {
        openchat_rune::islands::agents_settings_header_copy::run_agents_settings_header_copy();
    } else if std::env::args().any(|arg| arg == "--appearance-settings-header-copy") {
        openchat_rune::islands::appearance_settings_header_copy::run_appearance_settings_header_copy();
    } else if std::env::args().any(|arg| arg == "--models-host-default-copy") {
        openchat_rune::islands::models_host_default_copy::run_models_host_default_copy();
    } else if std::env::args().any(|arg| arg == "--image-gallery-heading-copy") {
        openchat_rune::islands::image_gallery_heading_copy::run_image_gallery_heading_copy();
    } else if std::env::args().any(|arg| arg == "--search-disabled-hint-copy") {
        openchat_rune::islands::search_disabled_hint_copy::run_search_disabled_hint_copy();
    } else if std::env::args().any(|arg| arg == "--models-browser-default-hint-copy") {
        openchat_rune::islands::models_browser_default_hint_copy::run_models_browser_default_hint_copy();
    } else if std::env::args().any(|arg| arg == "--memory-page-header-copy") {
        openchat_rune::islands::memory_page_header_copy::run_memory_page_header_copy();
    } else if std::env::args().any(|arg| arg == "--subagent-run-list-heading-copy") {
        openchat_rune::islands::subagent_run_list_heading_copy::run_subagent_run_list_heading_copy();
    } else if std::env::args().any(|arg| arg == "--server-list-heading-copy") {
        openchat_rune::islands::server_list_heading_copy::run_server_list_heading_copy();
    } else if std::env::args().any(|arg| arg == "--search-idle-prompt-copy") {
        openchat_rune::islands::search_idle_prompt_copy::run_search_idle_prompt_copy();
    } else if std::env::args().any(|arg| arg == "--tool-policy-write-default-note-copy") {
        openchat_rune::islands::tool_policy_write_default_note_copy::run_tool_policy_write_default_note_copy();
    } else if std::env::args().any(|arg| arg == "--search-no-sources-copy") {
        openchat_rune::islands::search_no_sources_copy::run_search_no_sources_copy();
    } else if std::env::args().any(|arg| arg == "--tool-inventory-empty-copy") {
        openchat_rune::islands::tool_inventory_empty_copy::run_tool_inventory_empty_copy();
    } else if std::env::args().any(|arg| arg == "--shared-chat-readonly-note-copy") {
        openchat_rune::islands::shared_chat_readonly_note_copy::run_shared_chat_readonly_note_copy();
    } else if std::env::args().any(|arg| arg == "--subagent-status-heading-copy") {
        openchat_rune::islands::subagent_status_heading_copy::run_subagent_status_heading_copy();
    } else if std::env::args().any(|arg| arg == "--tasks-activity-description-copy") {
        openchat_rune::islands::tasks_activity_description_copy::run_tasks_activity_description_copy();
    } else if std::env::args().any(|arg| arg == "--apps-no-skills-copy") {
        openchat_rune::islands::apps_no_skills_copy::run_apps_no_skills_copy();
    } else if std::env::args().any(|arg| arg == "--shared-chat-unknown-body-copy") {
        openchat_rune::islands::shared_chat_unknown_body_copy::run_shared_chat_unknown_body_copy();
    } else if std::env::args().any(|arg| arg == "--apps-unavailable-copy") {
        openchat_rune::islands::apps_unavailable_copy::run_apps_unavailable_copy();
    } else if std::env::args().any(|arg| arg == "--tool-policy-read-ask-note-copy") {
        openchat_rune::islands::tool_policy_read_ask_note_copy::run_tool_policy_read_ask_note_copy();
    } else if std::env::args().any(|arg| arg == "--settings-nav-group-label-copy") {
        openchat_rune::islands::settings_nav_group_label_copy::run_settings_nav_group_label_copy();
    } else {
        openchat_rune::run_app();
    }
}
