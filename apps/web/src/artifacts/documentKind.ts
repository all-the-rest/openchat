import type { DocumentKind } from "@openchat/contracts"
import type { MessageKey } from "../i18n"

/** One labelled kind per locale; no raw kind string reaches the UI. */
const KIND_KEYS = {
  "html-email": "artifacts.documentKind.htmlEmail",
  markdown: "artifacts.documentKind.markdown",
  text: "artifacts.documentKind.text",
} as const satisfies Record<DocumentKind, MessageKey>

export function documentKindKey(kind: DocumentKind): MessageKey {
  return KIND_KEYS[kind]
}
