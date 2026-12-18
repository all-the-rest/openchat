/**
 * The pet-creation skill (#89, slice D): a prompt file, not a tool.
 *
 * OpenChat writes it as `.opencode/skills/pet-creation/SKILL.md` into the
 * dedicated directory of a pet-creation session. The markdown is embedded as a
 * string because the BFF ships as one bundled `index.mjs`; a separate asset
 * would not survive the image build. Geometry, row order and frame counts
 * mirror `apps/web/src/companion/pet-atlas.ts` and
 * `packages/contracts/src/pet.ts`.
 */
export const PET_CREATION_SKILL_ID = "pet-creation"

export const PET_CREATION_OUTPUT_FILE = "pet.png"

export const PET_CREATION_SKILL_MD = `---
name: Pet Creation
description: Draw an OpenChat pet sprite sheet and save it as pet.png in this session
---

# Pet creation

You design one animated pet for OpenChat as a sprite sheet. The owner reviews
the result and imports it from Settings → Pets; you never create, upload or
register the pet yourself.

## Output file

- Save the finished sheet as \`${PET_CREATION_OUTPUT_FILE}\` in the current working
  directory.
- PNG, RGBA (8-bit channels, colour type 6), transparent background.
- Width exactly 1536 px: 8 columns of 192 px.
- Height exactly 2288 px: 11 rows of 208 px. The only other accepted size is
  1872 px (9 rows, no look rows); use it only when the owner asks for it.
- Unused cells are fully transparent.
- One character at a constant scale and ground line across every frame, so
  playback does not jump.

## Rows

Top to bottom, each row 208 px high. Frames start at column 0 and are
consecutive from left to right; trailing cells stay empty.

| Row | State | Frames | Playback |
| ---: | --- | ---: | --- |
| 0 | idle | 6 | loop |
| 1 | running-right | 8 | loop |
| 2 | running-left | 8 | loop |
| 3 | waving | 4 | once |
| 4 | jumping | 5 | once |
| 5 | failed | 8 | once, then hold the last frame |
| 6 | waiting | 6 | loop |
| 7 | running | 6 | loop |
| 8 | review | 6 | loop |

Rows 9 and 10 exist only in the 2288 px sheet: 16 look directions in 22.5°
clockwise steps (0 = up), 8 per row. Row 9 holds directions 0-7 and row 10
holds 8-15.

## Workflow

1. Ask what the pet should look like (species, colours, mood) if the owner has
   not said. Keep it short.
2. Plan one silhouette that still reads at 40 px: flat colours, a clear
   outline, no text, no background.
3. Draw the sheet with the image tooling available in this environment (for
   example a short Python script with Pillow, or ImageMagick) and write
   \`${PET_CREATION_OUTPUT_FILE}\`.
4. Verify before answering: the exact dimensions, an RGBA PNG, and for every
   row the expected number of non-empty frames in columns 0..n-1 with nothing
   after them.
5. Tell the owner the file is ready and that they import it under
   Settings → Pets. Do not upload it yourself.
`

/** Bytes one provisioned creation directory starts with; counted against the cap. */
export const PET_CREATION_SKILL_BYTES = Buffer.byteLength(PET_CREATION_SKILL_MD)
