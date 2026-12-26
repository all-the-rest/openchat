import { cleanup, render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useRef } from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { AppSkill } from "@openchat/contracts"
import {
  APPS_NO_SKILLS_COPY_MAX_SEAT,
  APPS_NO_SKILLS_COPY_MIN_SEAT,
  SkillList,
  appsNoSkillsCopySeat,
} from "../src/apps/SkillList"
import { getI18n } from "../src/i18n"
import { I18nProvider, useI18n } from "../src/i18n/provider"

const harness = vi.hoisted(() => ({
  seen: [] as Array<{ instance: number; island: string; props: Record<string, unknown> }>,
  nextInstance: 0,
}))

// jsdom has no wasm: record the strict island contract and track the mounted
// RuneSurface instance while the host DOM keeps the accessible copy/badge.
// Rust tests cover visuals, AA inks and a11y hiding.
vi.mock("../src/rune/RuneSurface", () => ({
  RuneSurface: ({
    island,
    props,
    className,
  }: {
    island: string
    props: Record<string, unknown>
    className?: string
  }) => {
    const instance = useRef<number | null>(null)
    if (instance.current === null) instance.current = ++harness.nextInstance
    const entry = { instance: instance.current, island, props }
    const previous = harness.seen.find((seen) => seen.instance === instance.current)
    if (!previous || JSON.stringify(previous.props) !== JSON.stringify(props)) {
      harness.seen.push(entry)
    }
    return (
      <div
        data-testid="rune-surface"
        data-rune-island={island}
        data-rune-status="ready"
        data-rune-instance={instance.current}
        className={className}
      />
    )
  },
}))

const EN_EMPTY = "No skills are available."
const DE_EMPTY = "Es sind keine Skills verfügbar."
const ISLAND = "openchat-apps-no-skills-copy"
const BADGE_ISLAND = "openchat-skill-auto-badge"

function LocaleSwitch() {
  const { setLocale } = useI18n()
  return (
    <button type="button" data-testid="switch-locale" onClick={() => setLocale("de")}>
      de
    </button>
  )
}

interface SkillsTree {
  locale?: "en" | "de"
  skills?: AppSkill[]
  withSwitch?: boolean
}

function renderSkills({
  locale = "en",
  skills = [],
  withSwitch = false,
}: SkillsTree = {}) {
  return render(
    <I18nProvider initialLocale={locale}>
      {withSwitch ? <LocaleSwitch /> : null}
      <SkillList skills={skills} />
    </I18nProvider>,
  )
}

function emptyIslands() {
  return harness.seen.filter((entry) => entry.island === ISLAND)
}

function emptyBox(text = EN_EMPTY) {
  const empty = screen.getByText(text, { selector: "p" })
  return { empty, wrapper: empty.parentElement as HTMLElement }
}

function emptyOverlay(text?: string) {
  return emptyBox(text).wrapper.querySelector('[aria-hidden="true"]')
}

beforeEach(() => {
  harness.seen.length = 0
  harness.nextInstance = 0
})

describe("apps no skills copy island (#165, #261)", () => {
  it("computes exact host seats for en/de, the floor and the cap", () => {
    // 20*lines over 20 conservative code-point columns.
    expect([...EN_EMPTY].length).toBe(24)
    expect([...DE_EMPTY].length).toBe(31)
    expect(appsNoSkillsCopySeat(EN_EMPTY)).toBe(40)
    expect(appsNoSkillsCopySeat(DE_EMPTY)).toBe(40)
    expect(APPS_NO_SKILLS_COPY_MIN_SEAT).toBe(20)
    expect(APPS_NO_SKILLS_COPY_MAX_SEAT).toBe(160)
    expect(appsNoSkillsCopySeat("x")).toBe(20)
    expect(appsNoSkillsCopySeat("")).toBe(20)
    expect(appsNoSkillsCopySeat("x".repeat(20 * 8))).toBe(160)
    expect(appsNoSkillsCopySeat("x".repeat(20 * 9))).toBeNull()
    expect(appsNoSkillsCopySeat("x".repeat(1_000))).toBeNull()
  })

  it("passes strict en props and confines the overlay to the single empty note", () => {
    renderSkills()

    const section = screen.getByRole("region", { name: "Skills" })
    expect(section).toHaveAttribute("aria-labelledby", "apps-skills-heading")
    expect(section).toHaveClass("flex", "flex-col", "gap-2")
    const heading = within(section).getByRole("heading", { name: "Skills", level: 2 })
    expect(heading).toHaveAttribute("id", "apps-skills-heading")
    expect(heading).toHaveClass("text-sm", "font-semibold")

    const { empty, wrapper } = emptyBox()
    expect(empty).toHaveClass("text-sm", "text-muted", "break-words")
    expect(wrapper.parentElement).toBe(section)
    expect(wrapper).toHaveClass("relative", "min-h-[var(--apps-no-skills-copy-seat)]")
    expect(wrapper.style.getPropertyValue("--apps-no-skills-copy-seat")).toBe("40px")
    const overlay = emptyOverlay()
    expect(overlay).toHaveClass(
      "pointer-events-none", "absolute", "inset-x-0", "top-0",
      "h-[var(--apps-no-skills-copy-seat)]",
    )
    expect(overlay?.querySelector(`[data-rune-island="${ISLAND}"]`))
      .toHaveClass("h-[var(--apps-no-skills-copy-seat)]", "w-full")

    // The 8 pt gap-2 below the heading keeps the host h2 outside the overlay.
    expect(wrapper.contains(heading)).toBe(false)
    expect(overlay!.contains(heading)).toBe(false)
    expect(screen.queryByTestId("apps-skill")).toBeNull()
    expect(screen.queryByTestId("apps-skill-auto")).toBeNull()
    expect(emptyIslands()).toHaveLength(1)
    expect(emptyIslands().at(0)!.island).toBe(ISLAND)
    expect(emptyIslands().at(0)!.props).toEqual({ emptyText: EN_EMPTY, seat: 40 })
    expect(Object.keys(emptyIslands().at(0)!.props)).toEqual(["emptyText", "seat"])
  })

  it("passes German props with the exact 40 pt seat and updates the same instance on a locale switch", async () => {
    const user = userEvent.setup()
    renderSkills({ withSwitch: true })
    const initial = emptyIslands().at(-1)
    expect(initial?.props).toEqual({ emptyText: EN_EMPTY, seat: 40 })
    await user.click(screen.getByTestId("switch-locale"))
    expect(screen.getByText(DE_EMPTY, { selector: "p" }))
      .toHaveClass("text-sm", "text-muted", "break-words")
    expect(emptyBox(DE_EMPTY).wrapper.style.getPropertyValue("--apps-no-skills-copy-seat"))
      .toBe("40px")
    expect(document.querySelector(`[data-rune-island="${ISLAND}"]`))
      .toHaveAttribute("data-rune-instance", String(initial!.instance))
    expect(emptyIslands().at(-1)).toEqual({
      instance: initial!.instance,
      island: ISLAND,
      props: { emptyText: DE_EMPTY, seat: 40 },
    })
    expect(Object.keys(emptyIslands().at(-1)!.props)).toEqual(["emptyText", "seat"])
  })

  it("keeps the skills list, dynamic descriptions and the Auto badge island host-owned", async () => {
    const user = userEvent.setup()
    const skills: AppSkill[] = [
      { id: "s1", name: "Review", description: "Reviews a diff", autoinvoke: true },
      { id: "s2", name: "Summarize" },
    ]
    renderSkills({ skills, withSwitch: true })

    expect(screen.queryByText(EN_EMPTY)).toBeNull()
    expect(emptyIslands()).toEqual([])
    expect(document.querySelector(`[data-rune-island="${ISLAND}"]`)).toBeNull()

    const section = screen.getByRole("region", { name: "Skills" })
    expect(within(section).getAllByTestId("apps-skill")).toHaveLength(2)
    expect(within(section).getByText("Reviews a diff")).toBeVisible()
    const badge = within(section).getByTestId("apps-skill-auto")
    expect(badge).toHaveTextContent("Auto")
    expect(badge).toHaveAttribute("title", "Runs automatically when relevant")
    expect(badge.tagName).toBe("DIV")
    expect(badge).toHaveClass("badge", "badge-sm", "badge-outline", "relative")
    const layer = badge.querySelector('[aria-hidden="true"]')
    expect(layer).toHaveClass("pointer-events-none", "absolute", "inset-0")
    expect(layer?.querySelector(`[data-rune-island="${BADGE_ISLAND}"]`))
      .toHaveAttribute("data-rune-island", BADGE_ISLAND)
    expect(harness.seen.some((entry) =>
      entry.island === BADGE_ISLAND
      && JSON.stringify(entry.props) === JSON.stringify({ text: "Auto", seat: 20 }),
    )).toBe(true)
    expect(within(section).queryByRole("button")).toBeNull()
    await user.tab()
    expect(screen.getByTestId("switch-locale")).toHaveFocus()
    expect(emptyIslands()).toEqual([])
  })

  it("rerenders dynamic skill descriptions without touching the empty island", () => {
    const { rerender } = renderSkills({
      skills: [{ id: "s1", name: "Review", description: "First description" }],
    })
    expect(screen.getByText("First description")).toBeVisible()
    rerender(
      <I18nProvider initialLocale="en">
        <SkillList skills={[{ id: "s1", name: "Review", description: "Second description" }]} />
      </I18nProvider>,
    )
    expect(screen.getByText("Second description")).toBeVisible()
    expect(screen.queryByText("First description")).toBeNull()
    expect(emptyIslands()).toEqual([])
    expect(document.querySelector(`[data-rune-island="${ISLAND}"]`)).toBeNull()
  })

  it("omits the island above the cap and keeps the visible break-words DOM note in en and de", () => {
    const oversized = "x".repeat(20 * 9)
    expect(appsNoSkillsCopySeat(oversized)).toBeNull()
    const enI18n = getI18n("en")
    const deI18n = getI18n("de")

    for (const locale of ["en", "de"] as const) {
      const i18n = locale === "en" ? enI18n : deI18n
      const original = locale === "en" ? EN_EMPTY : DE_EMPTY
      i18n.load({ [locale]: { "apps.noSkills": oversized } })
      try {
        cleanup()
        renderSkills({ locale })
        expect(screen.getByText(oversized, { selector: "p" }))
          .toHaveClass("text-sm", "text-muted", "break-words")
        const wrapper = screen.getByText(oversized, { selector: "p" }).parentElement as HTMLElement
        expect(wrapper).not.toHaveClass(
          "relative", "min-h-[var(--apps-no-skills-copy-seat)]",
        )
        expect(wrapper.style.getPropertyValue("--apps-no-skills-copy-seat")).toBe("0px")
        expect(wrapper.querySelector('[aria-hidden="true"]')).toBeNull()
        expect(document.querySelector(`[data-rune-island="${ISLAND}"]`)).toBeNull()
        expect(emptyIslands()).toEqual([])
      } finally {
        i18n.load({ [locale]: { "apps.noSkills": original } })
      }
    }
  })
})
