/**
 * Pet-creation session storage (#89, slice D).
 *
 * Each started session gets one dedicated directory under
 * `<pets>/creation/<user-key>/<creation-id>/` that contains only this project
 * skill, `.opencode/skills/pet-creation/SKILL.md`, and later the sheet the
 * skill writes (`pet.png`). It is not an isolation boundary: OpenCode also
 * discovers skills from ancestor `.opencode` directories and the global
 * config, so a deployment's other skills stay visible. A sibling 0600 marker
 * `<creation-id>.json` records the host session id, so the BFF - never a
 * client - decides which session a pet record is linked to on import.
 *
 * The user key is the same SHA-256 prefix the sheet store uses, and the
 * creation id is a generated UUID: no request value becomes a path component.
 */
import { randomUUID } from "node:crypto"
import {
  chmodSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs"
import { join } from "node:path"
import { isPetCreationID, isPetSessionID } from "@openchat/contracts"
import { PETS_CREATION_DIR_NAME } from "./pets-paths"
import {
  PET_CREATION_OUTPUT_FILE,
  PET_CREATION_SKILL_ID,
  PET_CREATION_SKILL_MD,
} from "./pets-creation-skill"
import { petUserKey } from "./pets-store"

const DIR_MODE = 0o700
const FILE_MODE = 0o600
const MARKER_SUFFIX = ".json"

/** `.opencode/skills/pet-creation/SKILL.md` below the session directory. */
export const PET_CREATION_SKILL_RELATIVE_PATH = [
  ".opencode",
  "skills",
  PET_CREATION_SKILL_ID,
  "SKILL.md",
] as const

export interface PetCreationRecord {
  sessionID: string
  /** The dedicated session directory (the only place the skill is visible). */
  directory: string
}

interface Marker {
  version: 1
  sessionID: string
}

/** One user's creation area; the store's delete-all removes it. */
export function petCreationUserRoot(baseDir: string, user: string): string {
  return join(baseDir, PETS_CREATION_DIR_NAME, petUserKey(user))
}

export function petCreationSessionDir(
  baseDir: string,
  user: string,
  creationID: string,
): string {
  return join(petCreationUserRoot(baseDir, user), creationID)
}

function markerPath(baseDir: string, user: string, creationID: string): string {
  return join(petCreationUserRoot(baseDir, user), `${creationID}${MARKER_SUFFIX}`)
}

export function newPetCreationID(): string {
  return randomUUID()
}

function ensureDir(path: string): void {
  mkdirSync(path, { recursive: true, mode: DIR_MODE })
  chmodSync(path, DIR_MODE)
}

/**
 * Creates the dedicated session directory and writes exactly the pet-creation
 * skill into it. Idempotent for a retried id: only the skill file is written.
 */
export function provisionPetCreation(
  baseDir: string,
  user: string,
  creationID: string,
): string {
  const directory = petCreationSessionDir(baseDir, user, creationID)
  const skillDir = join(directory, ...PET_CREATION_SKILL_RELATIVE_PATH.slice(0, -1))
  ensureDir(petCreationUserRoot(baseDir, user))
  ensureDir(directory)
  ensureDir(join(directory, ".opencode"))
  ensureDir(join(directory, ".opencode", "skills"))
  ensureDir(skillDir)
  const skillPath = join(directory, ...PET_CREATION_SKILL_RELATIVE_PATH)
  writeFileSync(skillPath, PET_CREATION_SKILL_MD, { mode: FILE_MODE })
  chmodSync(skillPath, FILE_MODE)
  return directory
}

export function writePetCreationMarker(
  baseDir: string,
  user: string,
  creationID: string,
  sessionID: string,
): void {
  const marker: Marker = { version: 1, sessionID }
  const path = markerPath(baseDir, user, creationID)
  // Atomic like the pet store: a crash mid-write must not leave a partial
  // marker that makes the session unreachable.
  const temporary = `${path}.${process.pid}.${randomUUID()}.tmp`
  writeFileSync(temporary, `${JSON.stringify(marker)}\n`, { mode: FILE_MODE })
  chmodSync(temporary, FILE_MODE)
  renameSync(temporary, path)
  chmodSync(path, FILE_MODE)
}

/** The BFF-owned link from a creation directory to its host session. */
export function readPetCreation(
  baseDir: string,
  user: string,
  creationID: string,
): PetCreationRecord | undefined {
  if (!isPetCreationID(creationID)) return undefined
  try {
    const parsed = JSON.parse(readFileSync(markerPath(baseDir, user, creationID), "utf8")) as {
      version?: unknown
      sessionID?: unknown
    }
    if (parsed.version !== 1 || !isPetSessionID(parsed.sessionID)) return undefined
    return {
      sessionID: parsed.sessionID,
      directory: petCreationSessionDir(baseDir, user, creationID),
    }
  } catch {
    return undefined
  }
}

export type PetCreationSheetRead =
  | { ok: true; bytes: Buffer }
  | { ok: false; reason: "missing" | "too-large" }

/**
 * The sheet the skill saved, if any. The size is checked from the directory
 * entry before reading, so an oversized file never enters memory.
 */
export function readPetCreationSheet(
  baseDir: string,
  user: string,
  creationID: string,
  maxBytes: number,
): PetCreationSheetRead {
  const creation = readPetCreation(baseDir, user, creationID)
  if (!creation) return { ok: false, reason: "missing" }
  const path = join(creation.directory, PET_CREATION_OUTPUT_FILE)
  try {
    if (statSync(path).size > maxBytes) return { ok: false, reason: "too-large" }
    return { ok: true, bytes: readFileSync(path) }
  } catch {
    return { ok: false, reason: "missing" }
  }
}

/**
 * Best-effort removal of one creation directory and its marker. Cleanup must
 * never fail the action that triggered it (import, dismiss, rollback).
 */
export function removePetCreation(baseDir: string, user: string, creationID: string): void {
  if (!isPetCreationID(creationID)) return
  try {
    rmSync(petCreationSessionDir(baseDir, user, creationID), { recursive: true, force: true })
    rmSync(markerPath(baseDir, user, creationID), { force: true })
  } catch {
    // A leftover is bounded by the per-user cap and delete-all; the caller's
    // outcome (imported pet, dismissed link) is already decided.
  }
}
