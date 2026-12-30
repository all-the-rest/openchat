use super::*;
use crate::{components::{button::{button,link,ButtonVariant::*},text_input::text_input, spinner::{spinner, SpinnerSize}}, i18n::{self,Arg,key},kit_adapter::kit_from_tokens,theme::Tokens};
use rune::{Cx,El,TextStyle,col,row,text};
use rune_kit::{ControlSize::Small,Kit};

const BODY: TextStyle = TextStyle::new(14.,400.).lh(20.);
fn t(name:&str)-> &'static str { i18n::text(key(name)) }

pub(crate) fn view(state:&AppState,cx:&mut Cx<AppState>)->El {
    let tokens = Tokens::resolve(state.dark(cx.system_dark()));
    let kit = kit_from_tokens(tokens);
    let data = &state.settings.data;
    let heading = heading_key(SettingsSection::Data);
    let muted = |name:&str| text(t(name)).font(BODY).wrap_anywhere().color(tokens.text_muted());
    let (announcement,ink,role) = match data.exported {
        Some(true) => (t("settings.dataExportDone"),tokens.success(),"status"),
        Some(false) => (t("settings.dataExportFailed"),tokens.danger(),"alert"),
        None if data.active_export().is_some() => (t("settings.dataExportPreparing"),tokens.text_muted(),"status"),
        None => ("",tokens.text_muted(),"status"),
    };
    let mut root = col().key("settings-data").test_id("settings-data").w_full().gap(24.)
        .child(col().w_full().gap(4.)
            .child(text(t("settings.navData")).key(heading).test_id(heading).role("heading").level(2)
                .focusable(true).tab_index(-1).wrap_anywhere().font(TextStyle::new(20.,600.).lh(30.)).color(tokens.text_primary()))
            .child(muted("settings.dataDescription")))
        .child(text(announcement).key(STATUS).test_id(STATUS).role(role).focusable(true).tab_index(-1).min_h(20.).wrap_anywhere().font(BODY).color(ink));
    root = match &data.list {
        List::Loading => root.child(row().items_center().gap(8.)
            .child(spinner(&tokens,&kit,SpinnerSize::Small,"data-spinner",false))
            .child(muted("settings.loading").key("data-loading").role("status"))),
        List::Error => root.child(col().w_full().gap(8.)
            .child(muted("settings.dataLoadFailed").key("data-load-failed").role("alert").color(tokens.danger()))
            .child(button(&tokens,&kit,Outline,Small,t("approvals.retry"),RETRY,false,false,retry).test_id(RETRY))),
        List::Ready(rows) if rows.is_empty() => root.child(muted("settings.dataEmpty").key("data-empty")),
        List::Ready(rows) => {
            let busy = data.export.is_some();
            let flight = data.export.as_ref();
            let all = button(&tokens,&kit,Primary,Small,t("settings.dataExportAll"),ALL,busy,false,
                |state:&mut AppState,tx:&mut Tx| export(state,tx,None))
                .busy(flight.is_some_and(|e|e.id.is_none())).test_id(ALL);
            let mut list = col().key("data-session-list").w_full().gap(8.);
            for session in rows {
                let title: &str = if session.title.is_empty() { t("session.untitled") } else { &session.title };
                let label = t("chat.download");
                let id = session.id.clone();
                let action = button(&tokens,&kit,Ghost,Small,label,export_key(Some(&id)),busy,false,
                    move |state:&mut AppState,tx:&mut Tx| export(state,tx,Some(&id)))
                    .label(format!("{label}: {title}"))
                    .busy(flight.and_then(|e|e.id.as_ref())==Some(&session.id))
                    .shrink_by(0.).test_id("data-export-session");
                list = list.child(row().key(format!("data-session-row-{}",session.id)).test_id("data-session-row").w_full().items_center().gap(12.).px(12.).py(8.).radius(12.)
                    .border(1.,tokens.border_subtle()).fill(tokens.bg_surface())
                    .child(text(title.to_owned()).min_w(0.).grow(1.).truncate().font(BODY).color(tokens.text_primary()))
                    .child(action));
            }
            root.child(all).child(list)
        }
    };
    root.child(muted("settings.dataNote").key("data-note").test_id("data-note").font(TextStyle::new(13.,400.).lh(17.)))
        .child(deletion_section(data,&tokens,&kit))
}

fn deletion_section(data:&DataState,tokens:&Tokens,kit:&Kit)->El {
    use super::deletion::Phase;
    let deletion = &data.deletion;
    let pending = deletion.pending();
    let (role,ink) = match deletion.phase() {
        Phase::Error{..}|Phase::Partial{..} => ("alert",tokens.danger()),
        Phase::Success => ("status",tokens.success()),
        _ => ("status",tokens.text_muted()),
    };
    // These are document navigations, not settings-router pushes. The BFF
    // returns memory as an attachment and the library is a separate page.
    let document = |name:&str,id:&'static str,path:&'static str| {
        link(tokens,kit,Primary,Small,t(name),path,id,false,Some(move |_:&mut AppState,tx:&mut Tx| {
            let _ = tx.open_url_same_tab(path);
        })).test_id(id)
    };
    let confirm = text_input(tokens,kit,&data.confirm,"data-delete-confirm",
        i18n::format(key("settings.dataDeleteLabel"),&[("token",Arg::Text(super::deletion::TOKEN))]),
        t("settings.dataDeletePlaceholder"),None,None,pending,
        |state:&mut AppState| &mut state.settings.data.confirm,
        |_:&mut AppState,_:&mut Tx| {},None::<fn(&mut AppState,&mut Tx)>).test_id("data-delete-confirm");
    let mut section = col().key("data-delete-section").test_id("data-delete-section").w_full().gap(8.).padding(16.).radius(12.).border(1.,tokens.danger()).fill(tokens.bg_surface())
        .child(text(t("settings.dataDeleteTitle")).key("data-delete-title").role("heading").level(3).wrap_anywhere().font(TextStyle::new(18.,600.).lh(28.)).color(tokens.text_primary()))
        .child(text(t("settings.dataDeleteWarning")).wrap_anywhere().font(BODY).color(tokens.danger()))
        .child(text(t("settings.dataDeleteReminder")).wrap_anywhere().font(BODY).color(tokens.text_muted()))
        .child(row().w_full().wrap().gap(12.)
            .child(document("settings.dataDeleteMemoryLink","data-delete-memory-link",MEMORY_EXPORT_HREF))
            .child(document("settings.dataDeleteArtifactsLink","data-delete-artifacts-link",LIBRARY_HREF)))
        .child(confirm.mt(8.))
        .child(button(tokens,kit,Danger,Small,t("settings.dataDeleteButton"),"data-delete-button",!deletion.can_submit(&data.confirm.text),false,delete)
            .busy(pending).test_id("data-delete-button"))
        .child(text(deletion.message()).key("data-delete-status").test_id("data-delete-status").role(role).min_h(20.).wrap_anywhere().font(BODY).color(ink));
    if deletion.can_reload() {
        section = section.child(button(tokens,kit,Outline,Small,t("settings.dataDeleteReload"),"data-delete-reload",false,false,reload).test_id("data-delete-reload"));
    }
    section
}
