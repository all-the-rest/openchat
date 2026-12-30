import { useSyncExternalStore } from "react"
import { getOfflineSnapshot, subscribeOffline } from "./network"

export * from "./network"

export function useOffline(): boolean {
  return useSyncExternalStore(subscribeOffline, getOfflineSnapshot, () => false)
}
