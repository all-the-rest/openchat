use super::*;

fn radio<M>(tokens: &Tokens, key: String, test_id: &str, label: String, checked: bool, on_press: impl rune::IntoPressHandler<M>) -> El {
    el().key(key)
        .test_id(test_id)
        .role("radio")
        .label(label)
        .checked(checked)
        .size(20.0, 20.0)
        .radius(10.0)
        .center_y()
        .fill(if checked { tokens.accent() } else { tokens.bg_app() })
        .border(1.0, if checked { tokens.accent() } else { tokens.border_subtle() })
        .focusable(true)
        .press_on_return()
        .on_press(on_press)
        .shrink_by(0.0)
}

fn section_heading(key_name: &str, label_key: &str, tokens: &Tokens) -> El {
    text(t(label_key)).key(key_name).test_id(key_name).role("heading").level(3).font(SECTION_FONT).color(tokens.text_secondary())
}

fn pet_row(pets: &PetsState, pet: &PetEntry, tokens: &Tokens, kit: &rune_kit::Kit) -> El {
    let active = pets.active_id == pet.id;
    let confirming = pets.confirm_id.as_deref() == Some(pet.id.as_str());
    let deleting = pets.deleting_id.as_deref() == Some(pet.id.as_str());
    let failed = pets.delete_failed_id.as_deref() == Some(pet.id.as_str());
    let busy_any = pets.flight.is_some() || pets.edit.pending();
    let mut details = col()
        .key(format!("pet-details-{}", pet.id))
        .grow(1.0)
        .min_w(0.0)
        .gap(2.0)
        .child(text(pet.name.clone()).wrap_anywhere().font(TextStyle::new(14., 500.).lh(20.)).color(tokens.text_primary()));
    if let Some(description) = pet.description.as_deref().filter(|text| !text.is_empty()) {
        details = details.child(text(description.to_owned()).wrap_anywhere().font(SMALL).color(tokens.text_muted()));
    }
    let select_id = pet.id.clone();
    let ask_id = pet.id.clone();
    let edit_id = pet.id.clone();
    let mut card = col()
        .key(format!("pet-row-{}", pet.id))
        .test_id("pet-row")
        .w_full()
        .gap(8.0)
        .px(12.0)
        .py(8.0)
        .radius(12.0)
        .fill(tokens.bg_surface())
        .border(1.0, if active { tokens.accent() } else { tokens.border_subtle() })
        .child(
            row()
                .key("pet-row-main")
                .w_full()
                .gap(12.0)
                .items_center()
                .child(radio(
                    tokens,
                    format!("pet-radio:{}", pet.id),
                    "pet-radio",
                    pet.name.clone(),
                    active,
                    move |state: &mut AppState, _tx: &mut Tx| select(state, &select_id),
                ))
                .child(details)
                .child(
                    button(
                        tokens,
                        kit,
                        ButtonVariant::Ghost,
                        ControlSize::Small,
                        t("pets.row.edit"),
                        edit::edit_key(&pet.id),
                        busy_any,
                        false,
                        move |state: &mut AppState, tx: &mut Tx| edit::open(state, tx, &edit_id),
                    )
                    .label(format!("{}: {}", t("pets.row.edit"), pet.name))
                    .test_id("pet-row-edit")
                    .shrink_by(0.0),
                )
                .child(
                    button(
                        tokens,
                        kit,
                        ButtonVariant::Ghost,
                        ControlSize::Small,
                        t("pets.row.delete"),
                        delete_key(&pet.id),
                        busy_any,
                        deleting,
                        move |state: &mut AppState, tx: &mut Tx| ask_delete(state, tx, &ask_id),
                    )
                    .label(format!("{}: {}", t("pets.row.delete"), pet.name))
                    .test_id("pet-row-delete")
                    .shrink_by(0.0),
                ),
        );
    if confirming {
        let cancel_id = pet.id.clone();
        let confirm_id = pet.id.clone();
        let mut confirm = col()
            .key(format!("pet-delete-confirm-{}", pet.id))
            .test_id("pet-delete-confirm")
            .w_full()
            .gap(4.0)
            .padding(12.0)
            .radius(12.0)
            .fill(tokens.bg_surface())
            .border(1.0, tokens.danger())
            .child(text(t("pets.delete.confirmTitle")).wrap_anywhere().font(STRONG_SMALL).color(tokens.text_primary()))
            .child(text(t("pets.delete.confirmBody")).wrap_anywhere().font(SMALL).color(tokens.text_muted()));
        if failed {
            confirm = confirm.child(
                text(t("pets.delete.failed"))
                    .key(format!("pet-delete-error-{}", pet.id))
                    .test_id("pet-delete-error")
                    .role("alert")
                    .wrap_anywhere()
                    .font(SMALL)
                    .color(tokens.danger()),
            );
        }
        let confirm_label = if deleting { t("pets.delete.deleting") } else { t("pets.delete.confirm") };
        card = card.child(
            confirm.child(
                row()
                    .key("pet-delete-actions")
                    .gap(8.0)
                    .mt(8.0)
                    .child(
                        button(
                            tokens,
                            kit,
                            ButtonVariant::Ghost,
                            ControlSize::Small,
                            t("pets.delete.cancel"),
                            cancel_key(&pet.id),
                            deleting,
                            false,
                            move |state: &mut AppState, tx: &mut Tx| cancel_delete(state, tx, &cancel_id),
                        )
                        .test_id("pet-delete-cancel"),
                    )
                    .child(
                        button(
                            tokens,
                            kit,
                            ButtonVariant::Danger,
                            ControlSize::Small,
                            confirm_label,
                            confirm_key(&pet.id),
                            deleting,
                            deleting,
                            move |state: &mut AppState, tx: &mut Tx| confirm_delete(state, tx, &confirm_id),
                        )
                        .test_id("pet-delete-confirm-button"),
                    ),
            ),
        );
    }
    card
}

pub fn view(state: &AppState, cx: &mut Cx<AppState>) -> El {
    let tokens = Tokens::resolve(state.dark(cx.system_dark()));
    let kit = kit_from_tokens(tokens);
    let pets = &state.settings.pets;
    let heading = heading();
    let muted = |key: &str| text(t(key)).wrap_anywhere().font(BODY).color(tokens.text_muted());
    let (announcement, ink, announce_role) =
        if pets.delete_failed_id.is_some() { (t("pets.delete.failed"), tokens.danger(), "alert") } else { ("", tokens.text_muted(), "status") };
    let preset_active = pets.active_id == PRESET_ID;
    let mut root = col()
        .key("settings-pets")
        .test_id("settings-pets")
        .w_full()
        .gap(24.0)
        .child(
            col()
                .key("pets-header")
                .w_full()
                .gap(4.0)
                .child(
                    text(t("pets.title"))
                        .key(heading)
                        .test_id(heading)
                        .role("heading")
                        .level(2)
                        .focusable(true)
                        .tab_index(-1)
                        .wrap_anywhere()
                        .font(HEADING_FONT)
                        .color(tokens.text_primary()),
                )
                .child(muted("pets.description").key("pets-description")),
        )
        .child(
            text(announcement)
                .key(STATUS)
                .test_id(STATUS)
                .role(announce_role)
                .focusable(true)
                .tab_index(-1)
                .min_h(20.0)
                .wrap_anywhere()
                .font(BODY)
                .color(ink),
        )
        .child(
            col().key("pets-presets").w_full().gap(8.0).child(section_heading("pets-presets-heading", "pets.presets", &tokens)).child(
                row()
                    .key("pet-preset-row")
                    .test_id("pet-preset-row")
                    .w_full()
                    .gap(12.0)
                    .items_center()
                    .px(12.0)
                    .py(8.0)
                    .radius(12.0)
                    .fill(tokens.bg_surface())
                    .border(1.0, if preset_active { tokens.accent() } else { tokens.border_subtle() })
                    .child(radio(
                        &tokens,
                        "pet-preset-radio".to_owned(),
                        "pet-preset-radio",
                        t("pets.presetCatName").to_owned(),
                        preset_active,
                        move |state: &mut AppState, _tx: &mut Tx| select(state, PRESET_ID),
                    ))
                    .child(
                        col()
                            .key("pet-preset-details")
                            .grow(1.0)
                            .min_w(0.0)
                            .gap(2.0)
                            .child(text(t("pets.presetCatName")).wrap_anywhere().font(TextStyle::new(14., 500.).lh(20.)).color(tokens.text_primary()))
                            .child(text(t("pets.presetCatDescription")).wrap_anywhere().font(SMALL).color(tokens.text_muted())),
                    ),
            ),
        )
        .child(col().key("pets-own").w_full().gap(8.0).child(section_heading("pets-own-heading", "pets.ownPets", &tokens)));
    root = match &pets.list {
        List::Loading => root.child(
            row()
                .key("pets-loading-row")
                .items_center()
                .gap(8.0)
                .child(spinner(&tokens, &kit, SpinnerSize::Small, "pets-spinner", false))
                .child(muted("pets.loading").key("pets-loading").test_id("pets-loading").role("status")),
        ),
        List::Error => root.child(
            col()
                .key("pets-load-error-box")
                .test_id("pets-load-error")
                .w_full()
                .gap(8.0)
                .child(muted("pets.loadFailed").key("pets-load-error-text").role("alert").color(tokens.danger()))
                .child(button(&tokens, &kit, ButtonVariant::Outline, ControlSize::Small, t("pets.retry"), RETRY, false, false, retry).test_id(RETRY)),
        ),
        List::Ready(rows) if rows.is_empty() => root.child(muted("pets.empty").key("pets-empty").test_id("pets-empty")),
        List::Ready(rows) => {
            let mut list = col().key("pets-list").test_id("pets-list").w_full().gap(8.0);
            for pet in rows {
                list = list.child(pet_row(pets, pet, &tokens, &kit));
            }
            root.child(list)
        }
    };
    root = root.child(text(t("pets.activeHint")).key("pets-active-hint").wrap_anywhere().font(SMALL).color(tokens.text_muted()));
    if pets.edit.is_open() {
        let mut layer = Vec::new();
        edit::layer(state, &tokens, &kit, &mut layer);
        rune_kit::root(root, layer)
    } else {
        root
    }
}
