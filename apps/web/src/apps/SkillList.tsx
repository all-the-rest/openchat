import type { AppSkill } from "@openchat/contracts"
import { useT } from "../i18n/provider"
import { RuneSurface } from "../rune/RuneSurface"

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

  return (
    <section aria-labelledby="apps-skills-heading" className="flex flex-col gap-2">
      <h2 id="apps-skills-heading" className="text-sm font-semibold">
        {t("apps.skills")}
      </h2>
      {skills.length === 0 ? (
        <p className="text-sm text-muted">{t("apps.noSkills")}</p>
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
