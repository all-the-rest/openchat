import { act, cleanup } from "@testing-library/react"
import { gen, property } from "@anomaly/tear/pbt"
import { propTest } from "@anomaly/tear/pbt/vitest"
import { expect } from "vitest"
import { installRuneBridgeHost } from "../src/rune/bridge-host"
import {
  FakeMediaRecorder,
  fetchMock,
  getUserMedia,
  installMedia,
  renderComposer,
  uninstallMedia,
} from "./dictation-harness"

propTest(
  "Rune dictation start bursts request and create one recording",
  { maxRuns: 25 },
  property(gen.int({ min: 2, max: 5 }), async (burstCount) => {
    installMedia()
    fetchMock.mockReset()
    try {
      const host = installRuneBridgeHost(globalThis)
      renderComposer()

      const actions: Array<ReturnType<NonNullable<typeof host.dictationStart>>> = []
      act(() => {
        for (let count = 0; count < burstCount; count += 1) {
          const action = host.dictationStart?.()
          if (action) actions.push(action)
        }
      })

      await act(async () => {
        await Promise.all(actions)
      })

      expect(getUserMedia, "one-get-user-media-request").toHaveBeenCalledOnce()
      expect(FakeMediaRecorder.instances, "one-recorder-created").toHaveLength(1)
    } finally {
      cleanup()
      uninstallMedia()
    }
  }),
)
