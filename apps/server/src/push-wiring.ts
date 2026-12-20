/**
 * Push store and sender selection (#76), kept out of `app.ts` so the app
 * factory stays the wiring, not the implementation.
 */
import { join } from "node:path"
import type { EnvConfig } from "./env"
import { createPushStore, PUSH_DIR_NAME } from "./push-store"
import type { PushStore } from "./push-store"
import {
  createFakeSender,
  createNoopSender,
  createWebPushSender,
} from "./push-sender"
import type { FakePushSender, PushSender } from "./push-sender"

export interface PushWiring {
  store: PushStore
  sender: PushSender
  /** Deterministic sender in fake mode; the fake controls expose it. */
  fakeSender: FakePushSender | undefined
}

/**
 * Without VAPID a live host disables push honestly; fake mode gets an
 * in-process sender so E2E can assert deliveries.
 */
export function createPushWiring(
  config: EnvConfig,
  options: { pushStore?: PushStore; pushSender?: PushSender },
): PushWiring {
  const store =
    options.pushStore ??
    createPushStore({ dir: join(config.WORKSPACE_DIR, "chats", PUSH_DIR_NAME) })
  const fakeSender =
    !config.VAPID_PUBLIC_KEY && config.BACKEND_MODE === "fake"
      ? createFakeSender()
      : undefined
  const sender =
    options.pushSender ??
    (config.VAPID_PUBLIC_KEY
      ? createWebPushSender(config)
      : (fakeSender ?? createNoopSender()))
  return { store, sender, fakeSender }
}
