import { lazy, Suspense, type ComponentProps } from "react"
import type { ChatMenu } from "./ChatMenu"

/**
 * The session menu is only needed after a click on its trigger, so it rides its
 * own chunk. `ChatPage` uses this slot to keep the menu out of externally
 * managed (Companion) sessions, whose lifecycle belongs to `CompanionProfile`.
 */
const LazyChatMenu = lazy(() =>
  import("./ChatMenu").then((module) => ({ default: module.ChatMenu })),
)
const LazyShareChatButton = lazy(() =>
  import("./ShareChatButton").then((module) => ({ default: module.ShareChatButton })),
)

type ChatMenuProps = ComponentProps<typeof ChatMenu>

export function ChatMenuSlot({ shareSessionID, ...props }: ChatMenuProps & { shareSessionID?: string }) {
  return (
    <>
      {shareSessionID ? (
        <Suspense fallback={null}>
          <LazyShareChatButton sessionID={shareSessionID} />
        </Suspense>
      ) : null}
      <Suspense fallback={null}>
        <LazyChatMenu {...props} />
      </Suspense>
    </>
  )
}
