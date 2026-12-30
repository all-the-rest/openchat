use super::*;
use crate::{
    app_router::{SettingsSection, path_for_route},
    history::navigate,
    i18n::Arg,
    islands::{
        artifact_card_copy as card, image_gallery_heading_copy as gallery,
        library_empty_copy as empty, library_page_header_copy as header,
    },
};
use rune::{LiveRegion, ScrollSource, ScrollSpec, SurfaceFit, col, row, text};
fn t(name: &str) -> &'static str {
    i18n::text(i18n::key(name))
}
fn copy(k: &Tokens, label: &str) -> El {
    text(label.to_owned())
        .wrap_anywhere()
        .font(empty::BODY_FONT)
        .color(k.text_primary())
}
fn link(k: &Tokens, key: &str, label: &str, route: Route) -> El {
    row()
        .key(key)
        .test_id(key)
        .role("link")
        .href(path_for_route(&route))
        .label(label.to_owned())
        .focusable(true)
        .press_on_return()
        .min_h(44.)
        .center_y()
        .px(8.)
        .hover_fill(k.bg_hover())
        .on_press(move |s: &mut AppState, tx: &mut Tx| {
            navigate(s, tx, route.clone());
            // push_url doesn't fire on_url_change. Run the same index loaders
            // as a direct /settings arrival so Diagnostics has live data.
            if route == Route::Settings(SettingsSection::Index) && s.route == route {
                tx.focus(
                    crate::settings_screen::heading_key(SettingsSection::Index),
                    false,
                );
                #[cfg(target_arch = "wasm32")]
                {
                    crate::settings_screen::spawn_settings_probe(s);
                    crate::settings_index_screen::spawn_index_loads(s);
                }
            }
        })
        .child(copy(k, label).color(k.accent()))
}
pub(crate) fn status(s: &AppState, k: &Tokens) -> El {
    let key = status_key(&s.route);
    let message = match s.library.phase {
        Phase::Pending => t("app.loading"),
        Phase::Loading => t(if s.route == Route::Images {
            "images.loading"
        } else {
            "library.loading"
        }),
        _ => "",
    };
    text(message)
        .key(key)
        .test_id(key)
        .role("status")
        .live_region(LiveRegion::Polite)
        .focusable(true)
        .tab_index(-1)
        .absolute(0., 0.)
        .size(2., 2.)
        .color(k.bg_app())
}
fn heading(k: &Tokens, name: &str, images: bool) -> El {
    let title = t(&format!("{name}.title"));
    let description = t(&format!("{name}.description"));
    let mut line = row().w_full().flex_wrap().gap(8.).center_y().child(
        copy(k, title)
            .grow(1.)
            .min_w(0.)
            .key(format!("{name}-heading"))
            .role("heading")
            .level(1)
            .focusable(true)
            .tab_index(-1)
            .font(header::HEADING_FONT)
            .color(header::heading_ink(k)),
    );
    if images {
        line = line.child(link(
            k,
            "images-back-to-library",
            t("library.back"),
            Route::Library,
        ))
    }
    col().gap(4.).child(line).child(
        copy(k, description)
            .font(header::DESCRIPTION_FONT)
            .color(header::description_ink(k)),
    )
}
fn blank(k: &Tokens, name: &str, images: bool, untrusted: bool) -> El {
    let prefix = if untrusted {
        "images.emptyUntrusted".into()
    } else {
        format!("{name}.empty")
    };
    let (label, target) = if images {
        ("library.back", Route::Library)
    } else {
        ("library.newChat", Route::Home)
    };
    col()
        .test_id(format!("{name}-empty"))
        .padding(20.)
        .gap(4.)
        .radius(k.radius_md())
        .border(1., k.border_subtle())
        .fill(empty::fill(k))
        .child(
            copy(k, t(&format!("{prefix}Title")))
                .role("heading")
                .level(2)
                .font(empty::TITLE_FONT),
        )
        .child(copy(k, t(&format!("{prefix}Body"))).color(empty::body_ink(k)))
        .child(link(k, &format!("{name}-empty-action"), t(label), target).mt(8.))
}
fn error(k: &Tokens, name: &str, visit: u64) -> El {
    let id = format!("{name}-retry");
    let retry = row()
        .key(&id)
        .test_id(&id)
        .role("button")
        .label(t("artifacts.retry"))
        .focusable(true)
        .press_on_return()
        .min_h(44.)
        .px(8.)
        .center_y()
        .hover_fill(k.bg_hover())
        .on_press(move |s: &mut AppState, tx: &mut Tx| {
            if s.library.visit == visit && matches!(s.library.phase, Phase::Error) {
                tx.focus(status_key(&s.route), false);
                start(s, Read::List)
            }
        })
        .child(copy(k, t("artifacts.retry")));
    col()
        .gap(8.)
        .child(copy(k, t(&format!("{name}.loadFailed"))).role("alert"))
        .child(row().flex_wrap().gap(8.).child(retry).child(link(
            k,
            "diagnostics-link",
            t("diagnostics.open"),
            Route::Settings(SettingsSection::Index),
        )))
}
fn opener(k: &Tokens, item: &Item, id: &str, label: String) -> El {
    let target = item.target();
    col()
        .key(format!("artifact-link-{}", item.id))
        .test_id(id)
        .role("link")
        .href(path_for_route(&target))
        .label(label)
        .focusable(true)
        .press_on_return()
        .min_w(0.)
        .radius(k.radius_md())
        .border(1., k.border_subtle())
        .fill(k.bg_surface())
        .hover_fill(k.bg_hover())
        .on_press(move |s: &mut AppState, tx: &mut Tx| {
            let from = s.route.clone();
            let Some(name) = page(&from) else { return };
            navigate(s, tx, target.clone());
            if s.route == target
                && let Route::Artifact(id) = &target
            {
                browser::store("focus", name, Some(id));
                s.library.viewer_from = Some(from);
            }
        })
}
fn section(k: &Tokens, items: &[Item], docs: bool) -> El {
    let (section, id, key) = if docs {
        (
            "library-documents",
            "library-document-item",
            "library.documentsTitle",
        )
    } else {
        ("library-files", "library-file-item", "library.filesTitle")
    };
    let mut list = col().role("list").gap(6.);
    for item in items {
        let (size, date) = browser::metadata(item);
        let args = [
            ("size", Arg::Text(&size)),
            ("date", Arg::Text(&date)),
            ("title", Arg::Text(&item.title)),
        ];
        let label = i18n::format(i18n::key("artifacts.openMeta"), &args);
        let meta = i18n::format(i18n::key("artifacts.meta"), &args[..2]);
        let entry = opener(k, item, id, label)
            .px(12.)
            .py(8.)
            .gap(4.)
            .child(
                text(item.title.clone())
                    .test_id("artifact-title")
                    .truncate()
                    .font(card::TITLE_FONT)
                    .color(k.text_primary()),
            )
            .child(
                copy(k, &meta)
                    .test_id("artifact-meta")
                    .font(card::META_FONT)
                    .color(k.text_muted()),
            );
        list = list.child(col().role("listitem").child(entry));
    }
    col()
        .key(section)
        .test_id(section)
        .gap(8.)
        .child(
            copy(k, t(key))
                .role("heading")
                .level(2)
                .font(empty::TITLE_FONT),
        )
        .child(list)
}
fn columns(width: f32) -> usize {
    if width >= 1024. {
        4
    } else if width >= 640. {
        3
    } else {
        2
    }
}
fn grid(k: &Tokens, items: &[Item], columns: usize, embedded: bool, overlay: bool) -> El {
    let mut gallery = col().test_id("artifact-gallery").gap(8.);
    if embedded {
        gallery = gallery.child(
            copy(k, t("artifacts.galleryTitle"))
                .role("heading")
                .level(2)
                .font(gallery::HEADING_FONT)
                .color(gallery::heading_ink(k)),
        )
    }
    let mut list = col().role("list").gap(8.);
    for chunk in items.chunks(columns) {
        let mut line = row().gap(8.).w_full();
        for index in 0..columns {
            let cell = col().flex_basis(0.).grow(1.).min_w(0.);
            let Some(item) = chunk.get(index) else {
                line = line.child(cell);
                continue;
            };
            let label = i18n::format(
                i18n::key("artifacts.open"),
                &[("title", Arg::Text(&item.title))],
            );
            // Rune emits clipped, display-only DOM images for visible tiles.
            // They paint above the canvas, so omit them behind shell dialogs.
            let mut image = col()
                .test_id("artifact-gallery-image")
                .absolute(0., 0.)
                .role("img")
                .label(item.title.clone())
                .w_full()
                .aspect_ratio(4. / 3.);
            if !overlay && let Some(src) = &item.thumbnail {
                image = image.web_image_fit(src.clone(), SurfaceFit::Fill);
            }
            // Rune omits image semantics inside links. Reserve the same space
            // in the link and mirror the image as its non-interactive sibling.
            let tile = opener(k, item, "artifact-gallery-item", label)
                .child(col().w_full().aspect_ratio(4. / 3.))
                .child(
                    text(item.title.clone())
                        .truncate()
                        .px(8.)
                        .py(4.)
                        .font(card::META_FONT)
                        .color(k.text_primary()),
                );
            line = line.child(cell.role("listitem").child(image).child(tile));
        }
        list = list.child(line);
    }
    gallery.child(list)
}
fn skeleton(k: &Tokens, name: &str, images: bool, columns: usize) -> El {
    // Pure paint: no semantic text, role or focus stops (aria-hidden).
    let mut result = col().test_id(format!("{name}-loading")).gap(8.);
    let count: usize = if images { 4 } else { 3 };
    let cols = if images { columns } else { 1 };
    for i in (0..count).step_by(cols) {
        let mut line = row().gap(8.);
        for j in 0..cols {
            let mut cell = col().grow(1.).flex_basis(0.).radius(k.radius_md());
            if i + j < count {
                cell = cell.fill(k.bg_hover())
            }
            line = line.child(if images {
                cell.aspect_ratio(4. / 3.)
            } else {
                cell.h(56.)
            });
        }
        result = result.child(line);
    }
    result
}
pub(crate) fn view(s: &AppState, k: &Tokens, width: f32) -> El {
    let Some(name) = page(&s.route) else {
        return col();
    };
    let images = s.route == Route::Images;
    let columns = columns(width);
    let visit = s.library.visit;
    let scroll = format!("{name}-scroll");
    let viewport = col()
        .key(&scroll)
        .test_id(&scroll)
        .grow(1.)
        .min_h(0.)
        .busy(matches!(s.library.phase, Phase::Pending | Phase::Loading))
        .scroll(ScrollSpec::default())
        // DOM images need window-space clips, not deferred scroll transforms.
        .paint_contained_self()
        .on_scroll_offset_state(move |s: &mut AppState, pos, tx| {
            if s.library.visit == visit
                && s.library.arrival.done
                && pos.source != ScrollSource::None
            {
                let value = position(pos.offset[1]);
                s.library.arrival.offset = value;
                browser::store("scroll", name, Some(&value.to_string()));
            }
            tx.live_only();
        });
    if matches!(s.library.phase, Phase::Pending) {
        return viewport.child(copy(k, t("app.loading")).padding(24.));
    }
    let mut body = col()
        .w_full()
        .max_w(768.)
        .px(16.)
        .py(24.)
        .gap(20.)
        .child(heading(k, name, images));
    match &s.library.phase {
        Phase::Pending => unreachable!(),
        Phase::Loading => {
            body = body
                .child(copy(k, t(&format!("{name}.loading"))).color(k.text_muted()))
                .child(skeleton(k, name, images, columns))
        }
        Phase::Error => body = body.child(error(k, name, visit)),
        Phase::Ready(groups) => {
            if groups.empty(images) {
                body = body.child(blank(k, name, images, images && groups.image_count > 0))
            }
            if !images && !groups.documents.is_empty() {
                body = body.child(section(k, &groups.documents, true))
            }
            if !groups.images.is_empty() {
                body = body.child(grid(
                    k,
                    &groups.images,
                    columns,
                    !images,
                    s.history.menu.is_some(),
                ));
                if !images {
                    body = body.child(link(
                        k,
                        "library-view-all-images",
                        t("library.viewAllImages"),
                        Route::Images,
                    ))
                }
            }
            if !images && !groups.files.is_empty() {
                body = body.child(section(k, &groups.files, false))
            }
            body = body.on_layout_tx(move |s: &mut AppState, _, tx| restore(s, tx, visit));
        }
    }
    viewport.child(row().w_full().justify_center().child(body))
}
