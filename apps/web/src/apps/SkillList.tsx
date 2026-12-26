import { type CSSProperties } from "react"
import type { AppSkill } from "@openchat/contracts"
import { useT } from "../i18n/provider"
import { RuneSurface } from "../rune/RuneSurface"

// Narrowest 288 pt skills-section column: 320 px viewport − 32 pt `AppsPage`
// `px-4`, full width through `AppsPage`'s `serversRef` column and this section.
// Mirrored in `apps_no_skills_copy.rs`: 20 columns = 14.40 pt/col ≥ one
// full-width 14 px glyph advance of `text-sm`.
const EMPTY_COLUMNS = 20
const EMPTY_LINE = 20 // --text-sm--line-height: 1.25rem
export const APPS_NO_SKILLS_COPY_MIN_SEAT = 20
export const APPS_NO_SKILLS_COPY_MAX_SEAT = 160

/** Exact canvas height mirrored by `host_seat` in `apps_no_skills_copy.rs`; null above the cap keeps visible DOM copy (no island). */
export function appsNoSkillsCopySeat(emptyText: string): number | null {
  const lines = Math.max(1, Math.ceil([...emptyText].length / EMPTY_COLUMNS))
  const required = EMPTY_LINE * lines
  return required > APPS_NO_SKILLS_COPY_MAX_SEAT ? null : Math.max(APPS_NO_SKILLS_COPY_MIN_SEAT, required)
}

/**
 * Skills the workspace offers. They have no connect/disconnect action: the
 * host owns their configuration and autoinvoke choice. The `badge badge-sm
 * badge-outline` "Auto" pill visual is painted by the
 * `openchat-skill-auto-badge` Rune island in an `aria-hidden` absolute layer
 * over the visible localized badge text; i18n and the `title` hint stay in
 * React. The badge is a `<div>` (valid inside the flex row) so it can hold the
 * overlay div.
 */
export function SkillList({ skills }: { skills: AppSkill[] }) {
  const t = useT()
  const emptyText = t("apps.noSkills")
  const emptySeat = appsNoSkillsCopySeat(emptyText)
  const emptySeatStyle = { "--apps-no-skills-copy-seat": `${emptySeat ?? 0}px` } as CSSProperties

  return (
    <section aria-labelledby="apps-skills-heading" className="flex flex-col gap-2">
      <h2 id="apps-skills-heading" className="text-sm font-semibold">
        {t("apps.skills")}
      </h2>
      {skills.length === 0 ? (
        <div
          className={emptySeat === null ? "" : "relative min-h-[var(--apps-no-skills-copy-seat)]"}
          style={emptySeatStyle}
        >
          <p className="text-sm text-muted break-words">{emptyText}</p>
          {emptySeat === null ? null : (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 top-0 h-[var(--apps-no-skills-copy-seat)]"
            >
              <RuneSurface
                island="openchat-apps-no-skills-copy"
                props={{ emptyText, seat: emptySeat }}
                className="h-[var(--apps-no-skills-copy-seat)] w-full"
              />
            </div>
          )}
        </div>
      ) : (
        <ul className="flex flex-col gap-1.5">
          {skills.map((skill) => (
            <li
              key={skill.id}
              data-testid="apps-skill"
              className="flex flex-col gap-0.5 rounded-row border border-subtle bg-surface px-3 py-2"
            >
              <div className="flex flex-wrap items-center gap-2">
                <span className="min-w-0 flex-1 truncate text-sm font-medium">{skill.name}</span>
                {skill.autoinvoke ? (
                  <div
                    data-testid="apps-skill-auto"
                    title={t("apps.autoHint")}
                    className="badge badge-sm badge-outline relative"
                  >
                    {t("apps.auto")}
                    <div aria-hidden="true" className="pointer-events-none absolute inset-0">
                      <RuneSurface
                        island="openchat-skill-auto-badge"
                        props={{ text: t("apps.auto"), seat: 20 }}
                        className="h-full w-full"
                      />
                    </div>
                  </div>
                ) : null}
              </div>
              {skill.description ? (
                <p className="line-clamp-2 text-xs text-muted">{skill.description}</p>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
