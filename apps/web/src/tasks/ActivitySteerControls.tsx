import type { BackgroundJob } from "@openchat/contracts"
import { useT } from "../i18n/provider"

interface ActivitySteerControlsProps {
  job: BackgroundJob
  label: string
  confirming: boolean
  busy: boolean
  draft: string
  onDraftChange: (value: string) => void
  onStopRequest: () => void
  onStopConfirm: () => void
  onStopCancel: () => void
  onRedirectSend: () => void
  registerStop: (node: HTMLButtonElement | null) => void
  registerConfirm: (node: HTMLButtonElement | null) => void
  registerCancel: (node: HTMLButtonElement | null) => void
  registerRedirect: (node: HTMLTextAreaElement | null) => void
  registerSend: (node: HTMLButtonElement | null) => void
}

/**
 * Stop/redirect controls of one steerable task (#72): stop asks in place
 * (distinct from pausing the agent or a schedule); redirect queues a
 * follow-up prompt into the task conversation. The draft lives in the
 * parent keyed by job id, so it can never be sent to another task.
 */
export function ActivitySteerControls({
  job,
  label,
  confirming,
  busy,
  draft,
  onDraftChange,
  onStopRequest,
  onStopConfirm,
  onStopCancel,
  onRedirectSend,
  registerStop,
  registerConfirm,
  registerCancel,
  registerRedirect,
  registerSend,
}: ActivitySteerControlsProps) {
  const t = useT()
  return (
    <>
      <div className="flex flex-wrap gap-2">
        {confirming ? (
          <>
            <span className="w-full text-sm text-secondary" data-testid="tasks-activity-stop-note">
              {t("tasks.activity.stopNote", { title: label })}
            </span>
            <button
              type="button"
              data-testid="tasks-activity-stop-confirm"
              data-job-id={job.id}
              data-control="confirm"
              ref={registerConfirm}
              disabled={busy}
              onClick={onStopConfirm}
              className="btn btn-error btn-xs min-w-0 max-w-full whitespace-normal break-words pointer-coarse:min-h-11"
            >
              {t("tasks.activity.stopConfirm", { title: label })}
            </button>
            <button
              type="button"
              data-testid="tasks-activity-stop-cancel"
              data-job-id={job.id}
              data-control="cancel"
              ref={registerCancel}
              onClick={onStopCancel}
              className="btn btn-ghost btn-xs min-w-0 max-w-full whitespace-normal break-words pointer-coarse:min-h-11"
            >
              {t("tasks.activity.stopCancel", { title: label })}
            </button>
          </>
        ) : (
          <button
            type="button"
            data-testid="tasks-activity-stop"
            data-job-id={job.id}
            data-control="stop"
            ref={registerStop}
            disabled={busy}
            onClick={onStopRequest}
            className="btn btn-ghost btn-xs min-w-0 max-w-full whitespace-normal break-words pointer-coarse:min-h-11"
          >
            {t("tasks.activity.stop", { title: label })}
          </button>
        )}
      </div>

      <div className="flex flex-col gap-1">
        <label className="text-sm" htmlFor={`tasks-activity-redirect-${job.id}`}>
          {t("tasks.activity.redirectLabel", { title: label })}
        </label>
        <textarea
          id={`tasks-activity-redirect-${job.id}`}
          data-testid="tasks-activity-redirect"
          data-job-id={job.id}
          data-control="redirect"
          ref={registerRedirect}
          value={draft}
          onChange={(event) => onDraftChange(event.target.value)}
          rows={2}
          maxLength={4000}
          className="textarea textarea-sm"
        />
        <button
          type="button"
          data-testid="tasks-activity-redirect-send"
          data-job-id={job.id}
          data-control="send"
          ref={registerSend}
          disabled={busy || draft.trim().length === 0}
          onClick={onRedirectSend}
          className="btn btn-primary btn-xs min-w-0 max-w-full whitespace-normal break-words self-start pointer-coarse:min-h-11"
        >
          {t("tasks.activity.redirectSend", { title: label })}
        </button>
      </div>
    </>
  )
}
