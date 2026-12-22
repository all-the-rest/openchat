/**
 * Viewport stubbing for the settings tests. `lg` is a JS media query in the
 * settings shell, and jsdom reports no match, i.e. the narrow layout.
 */
const originalMatchMedia = window.matchMedia

export function stubSettingsWide(wide: boolean) {
  window.matchMedia = ((query: string) =>
    ({
      matches: wide && query === "(min-width: 1024px)",
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }) as MediaQueryList) as typeof window.matchMedia
}

export function restoreSettingsMedia() {
  window.matchMedia = originalMatchMedia
}
