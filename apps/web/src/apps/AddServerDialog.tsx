import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react"
import type { CreatedMcpServer, McpServerTools } from "@openchat/contracts"
import { api } from "../api/client"
import { useT } from "../i18n/provider"
import { AddServerForm, type AddServerTextField } from "./AddServerForm"
import type { McpAdminCapability, McpAdminCapabilities } from "./capabilities"
import {
  createServerError,
  isUnsupported,
  probeActionError,
  probeResultError,
  type AppNotice,
} from "./errors"
import {
  buildCreateRequest,
  validateAddServer,
  type AddAuthMode,
  type AddServerDraft,
  type AddServerErrors,
  type AddServerField,
} from "./validation"

import {
  AddServerCreatedPhase,
  type ToolsState,
  type ToolPreview,
} from "./AddServerCreatedPhase"

/**
 * The add-server dialog (#70, spec 09). A modal `dialog`: focus starts on
 * the name field, `Tab` wraps inside, `Escape` cancels except while a
 * request runs, and the page restores focus to the Add button on close.
 * The credential lives only in this form's state until the create submit
 * answers; it is cleared on success and never rendered back, logged, or
 * copied into an error message (server errors map by fixed code only).
 * After creation the same dialog previews the discovered tools read-only
 * and runs the probe test; per-tool enablement is the #71 wave's surface.
 */
export function AddServerDialog({
  capabilities,
  onClose,
  onCreated,
  onMutationStart,
  onRefresh,
  onUnsupported,
}: {
  capabilities: McpAdminCapabilities
  onClose(): void
  /**
   * The server was stored; the parent re-reads the list.
   */
  onCreated(created: CreatedMcpServer): void
  /** Clears a settled Google recheck when this dialog starts a mutation. */
  onMutationStart(): void
  /** A probe answered; the parent re-reads the host's new status (true = read ok). */
  onRefresh(): Promise<boolean>
  /** The host answered `unsupported` for one capability; stop offering it. */
  onUnsupported(capability: McpAdminCapability): void
}) {
  const t = useT()
  const dialogRef = useRef<HTMLDivElement>(null)
  const nameRef = useRef<HTMLInputElement>(null)
  const [name, setName] = useState("")
  const [description, setDescription] = useState("")
  const [url, setUrl] = useState("")
  const [authMode, setAuthMode] = useState<AddAuthMode>("none")
  const [headerName, setHeaderName] = useState("")
  const [authValue, setAuthValue] = useState("")
  const [acknowledged, setAcknowledged] = useState(false)
  const [errors, setErrors] = useState<AddServerErrors>({})
  const [serverError, setServerError] = useState<AppNotice | null>(null)
  const [creating, setCreating] = useState(false)
  const [created, setCreated] = useState<CreatedMcpServer | null>(null)
  const [tools, setTools] = useState<ToolPreview[] | null>(null)
  const [toolsState, setToolsState] = useState<ToolsState>("loading")
  const [testing, setTesting] = useState(false)
  /** Text for the always-mounted created-phase live region (tools/test outcomes). */
  const [statusText, setStatusText] = useState<string | null>(null)
  const [testFailure, setTestFailure] = useState<string | null>(null)
  const [testError, setTestError] = useState<AppNotice | null>(null)
  const [testUnsupported, setTestUnsupported] = useState(false)
  const [toolsUnsupported, setToolsUnsupported] = useState(false)
  /** Monotonic loadTools sequence: stale resolutions are dropped whole. */
  const toolsSeqRef = useRef(0)

  const busy = creating || testing
  const draft: AddServerDraft = { name, description, url, authMode, headerName, authValue }

  useEffect(() => {
    nameRef.current?.focus()
  }, [])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || busy) return
      event.preventDefault()
      onClose()
    }
    document.addEventListener("keydown", onKeyDown)
    return () => document.removeEventListener("keydown", onKeyDown)
  }, [onClose, busy])

  // While a request runs, the activating control disables and focus would
  // drop to <body> with the trap unreachable; park it on the dialog itself.
  useEffect(() => {
    if (busy) dialogRef.current?.focus()
  }, [busy])

  /**
   * Controls focus can actually land on right now: the `disabled` property
   * (which also reflects a disabled fieldset) plus an explicit fieldset
   * check, since an attribute selector misses fieldset-disabled controls.
   */
  const focusableControls = () =>
    Array.from(
      dialogRef.current?.querySelectorAll<HTMLElement>(
        "input, select, textarea, button",
      ) ?? [],
    ).filter(
      (element) =>
        !(element as HTMLInputElement).disabled &&
        element.closest("fieldset[disabled]") === null,
    )

  // A modal dialog owns Tab: from the first/last control — or from anywhere
  // outside the set (the container, the created-phase heading) — Tab wraps
  // to the first control and Shift+Tab to the last.
  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Tab") return
    const focusable = focusableControls()
    const first = focusable[0]
    const last = focusable[focusable.length - 1]
    if (first === undefined || last === undefined) {
      event.preventDefault()
      dialogRef.current?.focus()
      return
    }
    const index = focusable.indexOf(document.activeElement as HTMLElement)
    if (event.shiftKey) {
      if (index <= 0) {
        event.preventDefault()
        last.focus()
      }
    } else if (index === -1 || index === focusable.length - 1) {
      event.preventDefault()
      first.focus()
    }
  }

  const clearError = (field: AddServerField) => {
    setErrors((current) =>
      current[field] === undefined ? current : { ...current, [field]: undefined },
    )
  }

  const setField = (field: AddServerTextField, value: string) => {
    if (field === "name") setName(value)
    else if (field === "description") setDescription(value)
    else if (field === "url") setUrl(value)
    else if (field === "headerName") setHeaderName(value)
    else setAuthValue(value)
    clearError(field)
  }

  /**
   * (Re)loads the discovered-tools preview. After a connect the inventory
   * is re-read because some hosts sync tools only then; when that read is
   * empty (or unavailable) but the probe already named tools, those names
   * are the honest fallback preview.
   */
  const loadTools = async (serverName: string, fallbackNames: readonly string[] = []) => {
    const seq = ++toolsSeqRef.current
    const stale = () => seq !== toolsSeqRef.current
    const fallback: ToolPreview[] = fallbackNames.map((name) => ({
      name,
      classification: "unknown",
    }))
    if (!capabilities.listTools) {
      if (fallback.length > 0) {
        setTools(fallback)
        setToolsState("ready")
      } else {
        setToolsState("unavailable")
      }
      return
    }
    setToolsState("loading")
    try {
      const detail: McpServerTools = await api.listMcpTools(serverName)
      if (stale()) return
      const items = detail.tools.map((tool) => ({
        name: tool.name,
        classification: tool.classification,
      }))
      setTools(items.length > 0 ? items : fallback)
      setToolsState("ready")
      setStatusText(t("apps.add.toolsLoaded", { count: items.length > 0 ? items.length : fallback.length }))
    } catch (error) {
      if (stale()) return
      if (fallback.length > 0) {
        setTools(fallback)
        setToolsState("ready")
        setStatusText(t("apps.add.toolsLoaded", { count: fallback.length }))
        if (isUnsupported(error)) {
          setToolsUnsupported(true)
          onUnsupported("listTools")
        }
      } else if (isUnsupported(error)) {
        setToolsUnsupported(true)
        setToolsState("unavailable")
        onUnsupported("listTools")
      } else {
        setToolsState("failed")
      }
    }
  }

  const submit = async () => {
    if (creating || !acknowledged || !capabilities.create) return
    const fieldErrors = validateAddServer(draft)
    setErrors(fieldErrors)
    const firstField = (Object.keys(fieldErrors) as AddServerField[])[0]
    if (firstField !== undefined) {
      document.getElementById(`apps-add-${firstField}`)?.focus()
      return
    }
    onMutationStart()
    setCreating(true)
    setServerError(null)
    try {
      const createdServer = await api.createMcpServer(buildCreateRequest(draft))
      setCreated(createdServer)
      onCreated(createdServer)
      void loadTools(createdServer.name)
    } catch (error) {
      if (isUnsupported(error)) onUnsupported("create")
      setServerError(createServerError(error))
    } finally {
      // The credential is dropped on success and failure alike (the
      // ProviderKeyForm pattern): it landed server-side or nowhere, and
      // must never sit retained in the dialog after a submit.
      setAuthValue("")
      setCreating(false)
    }
  }

  const runTest = async () => {
    if (created === null || testing) return
    onMutationStart()
    setTesting(true)
    setTestFailure(null)
    setTestError(null)
    try {
      const result = await api.testMcpServer(created.name)
      if (result.status !== "ready") {
        setTestFailure(t(probeResultError(result.error)))
        await onRefresh()
        return
      }
      // The probe proved reachability; connect makes it the row's status
      // (and invalidates the BFF snapshot, which a probe alone does not).
      // "Connected" is announced only after that connect AND a successful
      // re-read — never from the probe alone.
      try {
        await api.connectApp(created.name)
      } catch (connectError) {
        if (isUnsupported(connectError)) {
          setTestUnsupported(true)
          onUnsupported("test")
        } else {
          setTestError(probeActionError(connectError))
        }
        await onRefresh()
        return
      }
      const refreshed = await onRefresh()
      // Tools sync on connect on some hosts: re-read the inventory now and
      // fall back to the probe's tool names when the read stays empty. The
      // ready sentence lands last in the shared live region so it is the
      // final announcement of the step.
      await loadTools(created.name, result.tools)
      if (refreshed) {
        setStatusText(t("apps.add.testReady"))
      } else {
        setTestError({ key: "apps.error.host" })
      }
    } catch (error) {
      if (isUnsupported(error)) {
        setTestUnsupported(true)
        onUnsupported("test")
      } else {
        setTestError(probeActionError(error))
      }
    } finally {
      setTesting(false)
    }
  }

  const toolsOffered = capabilities.listTools && !toolsUnsupported
  const testOffered = capabilities.test && !testUnsupported

  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby="apps-add-title"
      tabIndex={-1}
      onKeyDown={onKeyDown}
      data-testid="apps-add-dialog"
      className="fixed inset-0 z-50 flex items-center justify-center bg-app/70 ps-[max(1rem,env(safe-area-inset-left))] pe-[max(1rem,env(safe-area-inset-right))] pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))]"
    >
      <div className="flex max-h-[calc(100dvh-2rem)] w-full max-w-md flex-col gap-3 overflow-y-auto rounded-card border border-subtle bg-elevated p-4">
        <h2 id="apps-add-title" className="text-base font-semibold">
          {t("apps.add.title")}
        </h2>

        {created === null ? (
          <AddServerForm
            draft={draft}
            errors={errors}
            acknowledged={acknowledged}
            creating={creating}
            submitDisabled={!capabilities.create}
            serverError={serverError}
            nameRef={nameRef}
            onChange={setField}
            onAuthMode={setAuthMode}
            onAck={setAcknowledged}
            onSubmit={() => void submit()}
            onCancel={onClose}
          />
        ) : (
          <AddServerCreatedPhase
            created={created}
            statusText={statusText}
            tools={tools}
            toolsState={toolsState}
            toolsOffered={toolsOffered}
            testOffered={testOffered}
            testing={testing}
            testFailure={testFailure}
            testError={testError}
            onTest={() => void runTest()}
            onClose={onClose}
          />
        )}
      </div>
    </div>
  )
}
