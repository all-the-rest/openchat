import { createHash } from "node:crypto"
import { buildDocument } from "../../../packages/artifact-tool/src/shell"
import { writeApp } from "../../../packages/artifact-tool/src/tool"

export {
  FAKE_DOCUMENT_ARTIFACT_ID,
  FAKE_DOCUMENT_HTML,
  FAKE_DOCUMENT_ID,
  FAKE_DOCUMENT_MESSAGE_ID,
  FAKE_DOCUMENT_SESSION_ID,
  FAKE_DOCUMENT_TITLE,
  FAKE_DOCUMENT_VERSION_ID,
  FAKE_EDITOR_ARTIFACT_ID,
  FAKE_EDITOR_DOCUMENT_ID,
  FAKE_EDITOR_MARKDOWN,
  FAKE_EDITOR_MESSAGE_ID,
  FAKE_EDITOR_SESSION_ID,
  FAKE_EDITOR_TITLE,
  FAKE_EDITOR_VERSION_ID,
  FAKE_EMAIL_ARTIFACT_ID,
  FAKE_EMAIL_DOCUMENT_ID,
  FAKE_EMAIL_HTML,
  FAKE_EMAIL_MESSAGE_ID,
  FAKE_EMAIL_SESSION_ID,
  FAKE_EMAIL_TITLE,
  FAKE_EMAIL_VERSION_ID,
  FAKE_REVISION_ARTIFACT_ID,
  FAKE_REVISION_DOCUMENT_ID,
  FAKE_REVISION_MARKDOWN,
  FAKE_REVISION_MESSAGE_ID,
  FAKE_REVISION_SESSION_ID,
  FAKE_REVISION_TITLE,
  FAKE_REVISION_VERSION_ID,
} from "../../../packages/opencode/src/fake-seed"

/** Internal document writes in the fake-backend E2E use this fixed token. */
export const E2E_DOCUMENT_TOKEN = "e2e-internal-document-token-0123456789abcdef"

/**
 * One deterministic artifact for the E2E suite. The store is seeded before the
 * BFF and the artifact host start; neither process ever writes during a test.
 */
export const E2E_ARTIFACT_TITLE = "Interest calculator"
export const E2E_ARTIFACT_CREATED_AT = "2026-11-18T12:00:00.000Z"

/**
 * A hand-written classic script stands in for a compiled bundle, but the
 * document around it is the real shell (`buildDocument`): the bridge shim is
 * inlined, so the `artifact:init` → `artifact:ready` handshake happens and the
 * viewer's in-place reset path is reachable. The shim's `artifact:resize`
 * gives the test a deterministic signal that a ready frame answered.
 */
const E2E_ARTIFACT_SCRIPT = `(function () {
  var root = document.getElementById("root")
  if (!root) return
  var heading = document.createElement("h1")
  heading.textContent = "Interest calculator"
  var note = document.createElement("p")
  note.setAttribute("data-testid", "artifact-stub")
  note.textContent = "Compounded monthly."
  root.appendChild(heading)
  root.appendChild(note)
})()`

export const E2E_ARTIFACT_HTML = buildDocument({
  title: E2E_ARTIFACT_TITLE,
  css: "",
  script: E2E_ARTIFACT_SCRIPT,
  // The drift comment is filler: no compiler produced this stub.
  tools: { esbuild: "e2e fixture", preact: "e2e fixture" },
})

/** Content-addressed, exactly like the store. */
export const E2E_ARTIFACT_ID = createHash("sha256")
  .update(E2E_ARTIFACT_HTML)
  .digest("hex")

/** An actual newly compiled vanilla artifact beside the unchanged legacy fixture. */
export const E2E_VANILLA_TITLE = "Vanilla calculator"
export const E2E_VANILLA_SOURCE = `function App(root) {
  let principal = 100
  const heading = document.createElement("h1")
  heading.textContent = "Vanilla calculator"
  const button = document.createElement("button")
  button.type = "button"
  button.textContent = "Add 100"
  const output = document.createElement("output")
  output.setAttribute("data-testid", "calculator-total")
  output.setAttribute("aria-live", "polite")
  function update() { output.textContent = String(Math.round(principal * 1.05)) }
  button.addEventListener("click", () => { principal += 100; update() })
  root.append(heading, button, output)
  update()
}`

// The actual writer validates, compiles and assembles the artifact. Capture
// its one payload in memory for the deterministic local E2E store.
async function compileVanillaFixture(): Promise<{ html: string; id: string }> {
  const captured: Array<{ html: string; id: string }> = []
  const receipt = await writeApp({ title: E2E_VANILLA_TITLE, code: E2E_VANILLA_SOURCE }, {
    bffUrl: "http://127.0.0.1:1",
    token: E2E_DOCUMENT_TOKEN,
    fetch: async (_url, init) => {
      const body = JSON.parse(String(init.body)) as { title: string; html: string }
      const id = createHash("sha256").update(body.html).digest("hex")
      captured.push({ html: body.html, id })
      return new Response(JSON.stringify({ artifactID: id, title: body.title, bytes: Buffer.byteLength(body.html) }), {
        status: 201,
        headers: { "content-type": "application/json" },
      })
    },
  })
  if (!receipt.ok) throw new Error(`The vanilla fixture did not compile: ${receipt.error}`)
  const compiled = captured[0]
  if (captured.length !== 1 || !compiled || receipt.value.artifactID !== compiled.id) throw new Error("Missing vanilla fixture receipt")
  return compiled
}

const vanillaFixture = await compileVanillaFixture()
export const E2E_VANILLA_HTML = vanillaFixture.html
export const E2E_VANILLA_ID = vanillaFixture.id

/** One valid 1×1 PNG, stored as media bytes and signed like any artifact. */
export const E2E_IMAGE_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
)
export const E2E_IMAGE_TITLE = "Pixel swatch"
export const E2E_IMAGE_CREATED_AT = "2026-11-18T12:01:00.000Z"
export const E2E_IMAGE_ID = createHash("sha256").update(E2E_IMAGE_PNG).digest("hex")

/** A minimal PDF; the viewer frames it on the artifact origin, never inline. */
export const E2E_PDF = Buffer.from(
  "%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n",
)
export const E2E_PDF_TITLE = "One page report"
export const E2E_PDF_CREATED_AT = "2026-11-18T12:02:00.000Z"
export const E2E_PDF_ID = createHash("sha256").update(E2E_PDF).digest("hex")

/** Fixed loopback origin for the real artifact host. */
export const E2E_ARTIFACT_HOST_URL = "http://127.0.0.1:4100"
/** Shared with the BFF through the Playwright config env. */
export const E2E_ARTIFACT_SIGNING_KEY = "openchat-e2e-artifact-signing-key-0123456789"
/** The chat origin allowed to frame a document (env-overridable for alternate dev hosts). */
export const E2E_ARTIFACT_FRAME_ANCESTORS =
  process.env.E2E_ARTIFACT_FRAME_ANCESTORS ?? "http://localhost:5173"
