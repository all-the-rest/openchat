import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react"
import { scopedStorage } from "../storage/scope"

export type Theme = "dark" | "light"

/** The stored choice: an explicit theme, or `system` (follow the OS). */
export type ThemeSetting = Theme | "system"

export const THEME_STORAGE_KEY = "openchat.theme"

const THEME_NAMES: Record<Theme, string> = {
  dark: "openchat",
  light: "openchat-light",
}

export interface ThemeValue {
  /** The resolved theme the document currently renders. */
  theme: Theme
  /** The stored choice; `system` resolves through the OS preference. */
  setting: ThemeSetting
  daisyTheme: string
  setTheme: (theme: Theme) => void
  setSetting: (setting: ThemeSetting) => void
  toggleTheme: () => void
}

const ThemeContext = createContext<ThemeValue | null>(null)

export function isTheme(value: unknown): value is Theme {
  return value === "dark" || value === "light"
}

export function isThemeSetting(value: unknown): value is ThemeSetting {
  return isTheme(value) || value === "system"
}

/** Stored setting (explicit theme or `system`) → `system` when unset. */
export function resolveThemeSetting(): ThemeSetting {
  if (typeof window === "undefined") return "system"
  try {
    const stored = scopedStorage.getItem(THEME_STORAGE_KEY)
    if (isThemeSetting(stored)) return stored
  } catch {
    // Ignore unavailable storage.
  }
  return "system"
}

function systemTheme(): Theme {
  if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
    try {
      if (window.matchMedia("(prefers-color-scheme: light)").matches) return "light"
    } catch {
      // Ignore a malformed media query implementation.
    }
  }
  return "dark"
}

/** Setting resolved against the OS preference; dark is the fallback. */
export function resolveThemeForSetting(setting: ThemeSetting): Theme {
  return isTheme(setting) ? setting : systemTheme()
}

/** Stored setting resolved → prefers-color-scheme → dark (dark is the default). */
export function resolveTheme(): Theme {
  return resolveThemeForSetting(resolveThemeSetting())
}

function applyTheme(theme: Theme) {
  if (typeof document === "undefined") return
  document.documentElement.dataset.theme = THEME_NAMES[theme]
  document.documentElement.style.colorScheme = theme
}

/** Called from main.tsx before the first render to avoid a theme flash. */
export function applyInitialTheme(): Theme {
  const theme = resolveTheme()
  applyTheme(theme)
  return theme
}

export interface ThemeProviderProps {
  children: ReactNode
  initialTheme?: Theme
}

export function ThemeProvider({ children, initialTheme }: ThemeProviderProps) {
  const [setting, setSettingState] = useState<ThemeSetting>(() =>
    initialTheme !== undefined ? initialTheme : resolveThemeSetting(),
  )
  const [theme, setThemeState] = useState<Theme>(() =>
    resolveThemeForSetting(initialTheme ?? resolveThemeSetting()),
  )

  const setSetting = useCallback((next: ThemeSetting) => {
    setSettingState(next)
    const resolved = resolveThemeForSetting(next)
    setThemeState(resolved)
    applyTheme(resolved)
    try {
      scopedStorage.setItem(THEME_STORAGE_KEY, next)
    } catch {
      // Persisting is best effort.
    }
  }, [])

  const setTheme = useCallback((next: Theme) => setSetting(next), [setSetting])

  // Pure handler (#78 fix round): compute the next theme from current
  // state, then apply + persist in the handler body via `setSetting` —
  // no side effects inside a state updater (updaters must be pure and may
  // run twice under StrictMode).
  const toggleTheme = useCallback(() => {
    const next: Theme = theme === "dark" ? "light" : "dark"
    setSetting(next)
  }, [theme, setSetting])

  // Under `system` the OS preference wins live; an explicit choice is sticky.
  useEffect(() => {
    if (isTheme(setting)) return
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return
    const query = window.matchMedia("(prefers-color-scheme: light)")
    const onChange = () => {
      const resolved = systemTheme()
      setThemeState(resolved)
      applyTheme(resolved)
    }
    query.addEventListener?.("change", onChange)
    return () => query.removeEventListener?.("change", onChange)
  }, [setting])

  useEffect(() => {
    applyTheme(theme)
  }, [theme])

  const value = useMemo<ThemeValue>(
    () => ({ theme, setting, daisyTheme: THEME_NAMES[theme], setTheme, setSetting, toggleTheme }),
    [theme, setting, setTheme, setSetting, toggleTheme],
  )

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
}

export function useTheme(): ThemeValue {
  const value = useContext(ThemeContext)
  if (!value) throw new Error("useTheme must be used inside ThemeProvider")
  return value
}
