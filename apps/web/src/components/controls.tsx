import { useId, useRef, type KeyboardEvent, type Ref } from "react"
import { MenuIcon, MoonIcon, SunIcon } from "../components/icons"
import { useI18n, useT } from "../i18n/provider"
import { isLocale, type Locale } from "../i18n"
import { useTheme } from "../theme/provider"

export function ThemeToggle({ className = "" }: { className?: string }) {
  const t = useT()
  const { theme, toggleTheme } = useTheme()
  const label = theme === "dark" ? t("theme.toggleToLight") : t("theme.toggleToDark")

  return (
    <button
      type="button"
      data-testid="theme-toggle"
      onClick={toggleTheme}
      aria-label={label}
      title={label}
      className={`btn btn-ghost btn-sm btn-square pointer-coarse:min-h-11 pointer-coarse:min-w-11 ${className}`.trim()}
    >
      {theme === "dark" ? <SunIcon className="size-5" /> : <MoonIcon className="size-5" />}
    </button>
  )
}

export function LocaleSelect({ className = "" }: { className?: string }) {
  const t = useT()
  const { locale, setLocale } = useI18n()

  return (
    <select
      data-testid="locale-select"
      aria-label={t("language.label")}
      title={t("language.label")}
      value={locale}
      onChange={(event) => {
        const next: Locale = isLocale(event.target.value) ? event.target.value : locale
        setLocale(next)
      }}
      className={`select select-sm border border-subtle bg-surface pointer-coarse:min-h-11 ${className}`.trim()}
    >
      <option value="en">{t("language.en")}</option>
      <option value="de">{t("language.de")}</option>
    </select>
  )
}

export interface ChoiceOption<T extends string> {
  value: T
  label: string
}

export interface ChoiceGroupProps<T extends string> {
  value: T
  options: readonly ChoiceOption<T>[]
  onChange: (value: T) => void
  /** Accessible group name; ignored when `labelledBy` names a visible heading. */
  label?: string
  labelledBy?: string
  describedBy?: string
  testId?: string
  className?: string
}

/**
 * Small mutually exclusive sets (#215): native radios styled as chips, with one
 * roving tab stop and Arrow/Home/End selection. Native radios keep the checked
 * state, grouping and form semantics; the explicit handler only replaces the
 * browser's arrow behaviour so it works the same in every engine and is testable
 * in jsdom.
 */
export function ChoiceGroup<T extends string>({
  value,
  options,
  onChange,
  label,
  labelledBy,
  describedBy,
  testId,
  className = "",
}: ChoiceGroupProps<T>) {
  const groupName = useId()
  const inputs = useRef<Array<HTMLInputElement | null>>([])
  const activeIndex = Math.max(
    0,
    options.findIndex((option) => option.value === value),
  )

  const choose = (index: number) => {
    const option = options[index]
    if (!option) return
    onChange(option.value)
    inputs.current[index]?.focus()
  }

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const last = options.length - 1
    if (last < 0) return
    let next: number
    switch (event.key) {
      case "ArrowRight":
      case "ArrowDown":
        next = activeIndex === last ? 0 : activeIndex + 1
        break
      case "ArrowLeft":
      case "ArrowUp":
        next = activeIndex === 0 ? last : activeIndex - 1
        break
      case "Home":
        next = 0
        break
      case "End":
        next = last
        break
      default:
        return
    }
    event.preventDefault()
    choose(next)
  }

  return (
    <div
      role="radiogroup"
      aria-label={label}
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      data-testid={testId}
      onKeyDown={onKeyDown}
      className={`flex flex-wrap gap-2 ${className}`.trim()}
    >
      {options.map((option, index) => {
        const active = option.value === value
        return (
          <label
            key={option.value}
            className={`inline-flex min-h-9 cursor-pointer items-center gap-2 rounded-full border px-3 py-1.5 text-sm transition-colors ${
              active
                ? "border-focus-ring bg-elevated text-base-content"
                : "border-subtle bg-surface text-secondary hover:bg-hover hover:text-base-content"
            }`}
          >
            <input
              ref={(element) => {
                inputs.current[index] = element
              }}
              type="radio"
              name={groupName}
              value={option.value}
              checked={active}
              tabIndex={index === activeIndex ? 0 : -1}
              onChange={() => onChange(option.value)}
              data-testid={testId ? `${testId}-${option.value}` : undefined}
              className="radio radio-sm"
            />
            <span>{option.label}</span>
          </label>
        )
      })}
    </div>
  )
}

export function SidebarToggle({
  open,
  onOpen,
  className = "",
  ref,
  label,
  testId = "sidebar-toggle",
  controls = "app-sidebar",
}: {
  open: boolean
  onOpen: () => void
  className?: string
  ref?: Ref<HTMLButtonElement>
  /** Accessible name; defaults to the drawer's "Open chat list". */
  label?: string
  testId?: string
  /** `null` while the controlled region is unmounted. */
  controls?: string | null
}) {
  const t = useT()
  return (
    <button
      type="button"
      ref={ref}
      data-testid={testId}
      onClick={onOpen}
      aria-label={label ?? t("nav.openSidebar")}
      aria-expanded={open}
      aria-controls={controls ?? undefined}
      className={`btn btn-ghost btn-sm btn-square pointer-coarse:min-h-11 pointer-coarse:min-w-11 ${className}`.trim()}
    >
      <MenuIcon className="size-5" />
    </button>
  )
}
