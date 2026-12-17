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
BFF-side, never in the client bundle; BFF-side upload validation and storage
ship as slice A of #89 (below). The `/settings/pets` management home,
profile/selection UI and the pet-creation skill (available only in
pet-creation sessions) remain later #89 slices alongside the #69 profile
integration, as is the Playwright/sidebar acceptance. No i18n strings are added
here because this component renders no text.

## Tests

- `apps/web/test/pet-atlas.test.ts`: both valid dimensions, invalid dimensions,
  exact frame-count and state→row tables, direction normalization (negative,
  overflow, fractional, non-finite) and the v1 idle fallback.
- `apps/web/test/pet-sprite.test.tsx`: per-state row/frame variables, v1/v2 row
  count, static look cells, frame 0 under reduced motion (via `MotionProvider`),
  one-shot `jumping`/`waving` → idle, `failed` hold, replay after a state change,
  and `data-paused` toggling with a stubbed `IntersectionObserver` and
  `visibilitychange`.

## BFF asset store (slice A)

The backend half of #89 stores owner-uploaded sheets BFF-side; they are never
bundled into the client. The only preset remains the committed cat PNG.

**Layout and modes.** `chats/.pets/pets.json` is a 0600 atomic JSON file with a
per-principal record map. Each sheet is `chats/.pets/sheets/<user-key>/<pet-id>.png`
in a 0700 directory with a 0600 file. The user key is a SHA-256 prefix of the
authenticated principal and the pet id is a generated UUID: no request value is
ever used as a path component. Writes go through a sibling temp file and rename.
A corrupt or partially malformed record file starts empty; the next valid write
replaces it. Failed record writes roll the already-written sheet back.

**Record.** `PetRecord` holds `id`, `name` (1..80), optional `description`
(≤500), `atlas: { width, height, version }` derived from the sheet's IHDR, and
`createdAt`/`updatedAt`. `petCreateSchema`/`petUpdateSchema` are strict, reject
client-supplied geometry, and require at least one update field. The atlas
constants, RGBA requirements (IHDR colour type 6, bit depth 8) and
`validatePetAtlas` live in `packages/contracts/src/pet.ts`; the BFF validator
does not depend on the web renderer.

**Caps.** Defaults are 20 pets/user, 8 MiB per sheet and 64 MiB summed per
user; `PETS_MAX_PER_USER`, `PETS_MAX_SHEET_BYTES` and `PETS_MAX_BYTES_PER_USER`
override them with floor/ceiling clamping in `env-pets.ts`. `.env.example`
lists all three empty. The BFF is authoritative; a later UI only mirrors the
numbers to pre-hide actions.

**Routes.** All are behind the shared `/api/*` auth guard:

| Route | Behaviour |
| --- | --- |
| `GET /api/pets` | `{ pets: PetRecord[] }` for the principal |
| `POST /api/pets?name=..&description=..` | raw `image/png` body, 201 + record |
| `GET /api/pets/:id`, `GET /api/pets/:id/sheet` | record / raw PNG |
| `PATCH /api/pets/:id` | strict metadata update |
| `DELETE /api/pets/:id` | removes record and sheet |

Upload checks run in a fixed order and return fixed codes: wrong MIME or bad
magic bytes → 415 `unsupported_media_type`; empty body → 400 `invalid_request`;
over the sheet cap → 413 `payload_too_large`; truncated/malformed IHDR,
non-RGBA or unsupported dimensions → 400 `invalid_request` with a fixed message;
count cap → 409 `pet_limit`; per-user byte cap → 409 `pet_storage_full`. Any
other user's id answers 404 `not_found` for every id-bearing route. Sheet GETs
send `image/png`, `X-Content-Type-Options: nosniff`, `Content-Security-Policy:
sandbox` and `Cache-Control: no-store`. `POST /api/pets` is the one non-JSON
API write: `pets-paths.ts` exempts it from the JSON content-type guard and
raises the pre-auth body ceiling to the largest allowed sheet cap; the route
then enforces the configured cap itself.

**Delete-all.** `DELETE /api/data/delete` clears pets as a `pets` area in the
documented cascade (contract area code `pets`); `clearUser` removes the
principal's records and its whole sheet directory, including orphans. A failure
is reported in the 207 `failed` list. No id, path or file byte is logged.

**Tests.** `packages/contracts/test/pet-schema.test.ts`,
`apps/server/test/pets-store.test.ts` and `apps/server/test/pets-routes.test.ts`
cover schema bounds and strictness, both atlas versions, store CRUD/modes/
corrupt-file recovery/caps/rollback/`clearUser`, and every route status above;
the delete-all and env-bounds suites were extended for the new area and caps.
