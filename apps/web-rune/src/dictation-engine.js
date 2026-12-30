// Separate Vite graph: no React hooks, host scope singleton or API client.
export * from "../../web/src/dictation/recorder"
export { pickMimeType } from "../../web/src/dictation/format"
export { createLocalSession } from "../../web/src/dictation/local-transcriber"
export { currentCacheName, isLocalModelCached, readConsent, writeConsent, clearConsent } from "../../web/src/dictation/local-cache"
export { setStorageScope } from "../../web/src/storage/scope"
export { STT_MODEL_VERSION, STT_MODEL_TOTAL_BYTES } from "../../../packages/contracts/src/stt-model"
