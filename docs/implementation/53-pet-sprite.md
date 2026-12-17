# 53 — PetSprite rendering engine (#89)

Status: implemented on issue #89 as a standalone, props-driven engine. It is
not mounted in the app yet; #69 integrates it into the Companion entry, profile,
selection/customization dialog and settings tiles. The Playwright/sidebar
acceptance from the issue is deferred to that integration.

Spec: `docs/spec/05-rendering.md`, `07-settings-auth.md` (Appearance motion),
`08-design-tokens.md`, `09-accessibility.md`; owner decisions in issue #89
(2026-12-15 asset decision, 2026-12-16 contract, 2026-12-17 extension).

## Atlas contract

One RGBA PNG per pet, 8 columns of 192×208 cells. Only two dimensions are
valid; everything else is rejected:

| Version | Dimensions | Rows | Look rows |
| --- | --- | ---: | --- |
| v2 | 1536×2288 | 11 | rows 9–10, 16 directions × 22.5° clockwise (0 = up) |
| v1 | 1536×1872 | 9 | absent — every direction falls back to idle |

Row order and consecutive non-empty frames from column 0 (trailing empty cells
are ignored at playback time):

| Row | State | Frames | Playback |
| ---: | --- | ---: | --- |
| 0 | `idle` | 6 | loop |
| 1 | `running-right` | 8 | loop (mapped, unused in v1 UI) |
| 2 | `running-left` | 8 | loop (mapped, unused in v1 UI) |
| 3 | `waving` | 4 | once → idle |
| 4 | `jumping` | 5 | once → idle |
| 5 | `failed` | 8 | once → hold last frame |
| 6 | `waiting` | 6 | loop |
| 7 | `running` | 6 | loop |
| 8 | `review` | 6 | loop |

`apps/web/src/companion/pet-atlas.ts` holds the geometry, the nine named states,
frame counts, state→row and direction→(row, col) mapping, plus two pure helpers:
`validatePetAtlas(width, height)` returns `{ ok: true, version: 1 | 2 }` or
`{ ok: false, reason: "unsupported-dimensions" }`, and `lookCell(direction,
version)` wraps the direction mod 16 (v1 returns the static first idle cell).
The module carries no UI text: #69 owns the localized validation message.

## Component API

`apps/web/src/companion/PetSprite.tsx` exports:

```ts
interface PetSpriteProps {
  sheet: string              // URL of a validated atlas PNG
  state: PetState            // one of the nine atlas states
  size: number               // rendered width in px; height = size * 208/192
  spriteVersion?: 1 | 2      // default 2
  lookDirection?: number     // static look cell instead of the state animation
  className?: string
}
```

The element is `aria-hidden="true"` and decorative; the existing status/`aria-live`
text stays authoritative. Rendering is a single element with a CSS background
image: no canvas, no JS interval loop, no per-frame requests. Geometry is passed
as inline `--pet-*` custom properties, so changing state only swaps variables
and the fixed 192:208 aspect box never shifts layout. `apps/web/src/styles/pet.css`
(imported from `main.tsx` beside `highlight.css`, which keeps `styles.css` at
390 lines) defines the shared `steps(n, jump-none)` keyframe, the per-mode
iteration counts and `[data-paused="true"] { animation-play-state: paused; }`.

## Playback semantics

- Looping states (`idle`, `running`, `waiting`, `review`, `running-left`,
  `running-right`) animate indefinitely.
- `jumping` and `waving` play once (`animationend`) and then render `idle`;
  re-arming happens when the requested state changes away and back.
- `failed` plays once, then holds its last frame (column 7) while the error
  persists; the next state change resumes normally.
- A `lookDirection` (including `0`) renders one static cell from rows 9–10, or
  the idle cell on v1 — no animation, regardless of state.
- Reduced motion comes from `useMotion()` in `../theme/motion`, so both the OS
  `prefers-reduced-motion` query and the Appearance toggle freeze frame 0 with
  `data-animation="none"`. The global reduced-motion CSS remains as a second
  line of defence.
- Animation pauses (`data-paused="true"`) when the tab is hidden
  (`visibilitychange`) or the element is off-screen (`IntersectionObserver`).
  Without `IntersectionObserver` (jsdom, older browsers) the element is treated
  as visible rather than silently never animating.

The signal→state mapping (stream → `running`, approval → `waiting`, error →
`failed`, success → `jumping`, onboarding greeting → `waving`) belongs to #69;
this engine only renders what its caller passes in.

## Assets and ownership

Only owner-cleared artwork ships: the committed, byte-identical original PNG
`apps/web/public/pets/cat-spritesheet.png` (1536×2288, sha256 `33b3c9f8…`) is
the default/test asset and is precached by the service worker via `/pets/*.png`.
The third-party-character sheet and all reference preset artwork stay out of the
repository permanently. Pets are per-user uploadable CSS-sprite assets stored
BFF-side, never in the client bundle; upload validation, the `/settings/pets`
management home, profile/selection UI and the pet-creation skill (available only
in pet-creation sessions) are all #69 work, as is the Playwright/sidebar
acceptance. No i18n strings are added here because this component renders no
text.

## Tests

- `apps/web/test/pet-atlas.test.ts`: both valid dimensions, invalid dimensions,
  exact frame-count and state→row tables, direction normalization (negative,
  overflow, fractional, non-finite) and the v1 idle fallback.
- `apps/web/test/pet-sprite.test.tsx`: per-state row/frame variables, v1/v2 row
  count, static look cells, frame 0 under reduced motion (via `MotionProvider`),
  one-shot `jumping`/`waving` → idle, `failed` hold, replay after a state change,
  and `data-paused` toggling with a stubbed `IntersectionObserver` and
  `visibilitychange`.
