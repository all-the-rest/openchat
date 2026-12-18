/**
 * Pet management (#89, slice B). Explicit ids keep the public `t("key")` API
 * stable; the German text lives in `src/locales/de/messages.po`.
 */
import { msg } from "@lingui/core/macro"

export const pets = {
  "pets.title": msg({ id: "pets.title", message: "Pets" }),
  "pets.description": msg({
    id: "pets.description",
    message:
      "Manage the pets your Companion can use. Uploaded sprite sheets are stored on the server, never in the app.",
  }),
  "pets.presets": msg({ id: "pets.presets", message: "Presets" }),
  "pets.presetCatName": msg({ id: "pets.presetCatName", message: "Cat" }),
  "pets.presetCatDescription": msg({
    id: "pets.presetCatDescription",
    message: "The default OpenChat cat.",
  }),
  "pets.ownPets": msg({ id: "pets.ownPets", message: "Your pets" }),
  "pets.loading": msg({ id: "pets.loading", message: "Loading pets…" }),
  "pets.loadFailed": msg({
    id: "pets.loadFailed",
    message: "The pets could not be loaded.",
  }),
  "pets.retry": msg({ id: "pets.retry", message: "Retry" }),
  "pets.empty": msg({ id: "pets.empty", message: "No pets uploaded yet." }),
  "pets.activeHint": msg({
    id: "pets.activeHint",
    message: "The active pet is remembered in this browser.",
  }),

  "pets.row.actions": msg({
    id: "pets.row.actions",
    message: "Actions for {name}",
  }),
  "pets.row.menu": msg({ id: "pets.row.menu", message: "Pet actions" }),
  "pets.row.edit": msg({ id: "pets.row.edit", message: "Edit" }),
  "pets.row.download": msg({
    id: "pets.row.download",
    message: "Download sprite sheet",
  }),
  "pets.row.delete": msg({ id: "pets.row.delete", message: "Delete" }),

  "pets.delete.confirmTitle": msg({
    id: "pets.delete.confirmTitle",
    message: "Delete this pet?",
  }),
  "pets.delete.confirmBody": msg({
    id: "pets.delete.confirmBody",
    message: "The sprite sheet and its details are removed. This cannot be undone.",
  }),
  "pets.delete.cancel": msg({ id: "pets.delete.cancel", message: "Cancel" }),
  "pets.delete.confirm": msg({ id: "pets.delete.confirm", message: "Delete" }),
  "pets.delete.deleting": msg({ id: "pets.delete.deleting", message: "Deleting…" }),
  "pets.delete.failed": msg({
    id: "pets.delete.failed",
    message: "The pet could not be deleted. Nothing changed.",
  }),

  "pets.edit.title": msg({ id: "pets.edit.title", message: "Edit pet" }),
  "pets.edit.name": msg({ id: "pets.edit.name", message: "Name" }),
  "pets.edit.nameRequired": msg({
    id: "pets.edit.nameRequired",
    message: "Enter a name.",
  }),
  "pets.edit.description": msg({
    id: "pets.edit.description",
    message: "Description (optional)",
  }),
  "pets.edit.counter": msg({
    id: "pets.edit.counter",
    message: "{count}/500 characters",
  }),
  "pets.edit.overLimit": msg({
    id: "pets.edit.overLimit",
    message: "The description is too long (max. 500 characters).",
  }),
  "pets.edit.cancel": msg({ id: "pets.edit.cancel", message: "Cancel" }),
  "pets.edit.save": msg({ id: "pets.edit.save", message: "Save" }),
  "pets.edit.saving": msg({ id: "pets.edit.saving", message: "Saving…" }),
  "pets.edit.failed": msg({
    id: "pets.edit.failed",
    message: "The pet could not be saved.",
  }),

  "pets.upload.button": msg({ id: "pets.upload.button", message: "Upload a pet" }),
  "pets.upload.pending": msg({ id: "pets.upload.pending", message: "Uploading…" }),
  "pets.upload.hint": msg({
    id: "pets.upload.hint",
    message: "PNG sprite sheet, 1536 px wide, up to 8 MiB.",
  }),
  "pets.upload.invalidType": msg({
    id: "pets.upload.invalidType",
    message: "Choose a PNG sprite sheet.",
  }),
  "pets.upload.tooLarge": msg({
    id: "pets.upload.tooLarge",
    message: "The sprite sheet is too large (max. 8 MiB).",
  }),
  "pets.upload.invalidSheet": msg({
    id: "pets.upload.invalidSheet",
    message:
      "The sprite sheet is not a supported pet atlas (1536×2288 or 1536×1872, RGBA).",
  }),
  "pets.upload.failed": msg({
    id: "pets.upload.failed",
    message: "The pet could not be uploaded.",
  }),
  "pets.upload.limitReached": msg({
    id: "pets.upload.limitReached",
    message: "Pet limit reached. Delete one before uploading another.",
  }),
  "pets.upload.storageFull": msg({
    id: "pets.upload.storageFull",
    message: "Pet storage is full. Delete one before uploading another.",
  }),
  "pets.upload.defaultName": msg({
    id: "pets.upload.defaultName",
    message: "Pet",
  }),

  "pets.creation.title": msg({
    id: "pets.creation.title",
    message: "Create with the assistant",
  }),
  "pets.creation.description": msg({
    id: "pets.creation.description",
    message:
      "Start an assistant session with the pet-creation skill. It draws a sprite sheet; you import the result here.",
  }),
  "pets.creation.start": msg({
    id: "pets.creation.start",
    message: "Start a creation session",
  }),
  "pets.creation.starting": msg({
    id: "pets.creation.starting",
    message: "Starting…",
  }),
  "pets.creation.sessionHint": msg({
    id: "pets.creation.sessionHint",
    message:
      "The session is ready. Open it, describe your pet, and let the assistant save pet.png.",
  }),
  "pets.creation.openSession": msg({
    id: "pets.creation.openSession",
    message: "Open the session",
  }),
  "pets.creation.name": msg({ id: "pets.creation.name", message: "Pet name" }),
  "pets.creation.nameRequired": msg({
    id: "pets.creation.nameRequired",
    message: "Enter a name for the pet.",
  }),
  "pets.creation.import": msg({
    id: "pets.creation.import",
    message: "Import generated sheet",
  }),
  "pets.creation.importing": msg({
    id: "pets.creation.importing",
    message: "Importing…",
  }),
  "pets.creation.dismiss": msg({
    id: "pets.creation.dismiss",
    message: "Dismiss",
  }),
  "pets.creation.dismissFailed": msg({
    id: "pets.creation.dismissFailed",
    message: "The session could not be removed. Try again.",
  }),
  "pets.creation.imported": msg({
    id: "pets.creation.imported",
    message: "{name} was added to your pets.",
  }),
  "pets.creation.noSheet": msg({
    id: "pets.creation.noSheet",
    message: "The assistant has not saved a sheet yet.",
  }),
  "pets.creation.unsupported": msg({
    id: "pets.creation.unsupported",
    message: "Pet creation is not available on this server.",
  }),
  "pets.creation.failed": msg({
    id: "pets.creation.failed",
    message: "The pet-creation session could not be started or imported.",
  }),

  "companion.pets.title": msg({ id: "companion.pets.title", message: "Pet" }),
  "companion.pets.close": msg({ id: "companion.pets.close", message: "Close" }),
  "companion.pets.preview": msg({
    id: "companion.pets.preview",
    message: "Pet preview",
  }),
  "companion.pets.nickname": msg({
    id: "companion.pets.nickname",
    message: "Nickname",
  }),
  "companion.pets.presets": msg({
    id: "companion.pets.presets",
    message: "Preset pets",
  }),
  "companion.pets.ownPets": msg({
    id: "companion.pets.ownPets",
    message: "Your pets",
  }),
  "companion.pets.create": msg({
    id: "companion.pets.create",
    message: "Create a new pet",
  }),
  "companion.pets.createSeed": msg({
    id: "companion.pets.createSeed",
    message:
      "Create a new pet for me. Ask me what it should look like, then generate the sprite sheet and tell me where to find it.",
  }),
  "companion.pets.save": msg({ id: "companion.pets.save", message: "Save" }),
  "companion.pets.saving": msg({ id: "companion.pets.saving", message: "Saving…" }),
  "companion.pets.saveFailed": msg({
    id: "companion.pets.saveFailed",
    message: "The pet could not be saved. Nothing changed.",
  }),
} as const
