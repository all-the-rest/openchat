import { useSyncExternalStore } from "react"
import { getStreamActive, setStreamActive, subscribeStreamActive } from "./stream-signal"

export { getStreamActive, setStreamActive, subscribeStreamActive }

export function useStreamActive(): boolean {
  return useSyncExternalStore(subscribeStreamActive, getStreamActive, () => false)
}
