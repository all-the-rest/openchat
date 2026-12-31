import { act, fireEvent, render } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, describe, expect, it } from "vitest"
import { PET_STATE_FRAMES, PET_STATE_ROWS, PET_STATES } from "../src/companion/pet-atlas"
import { PetSprite, type PetSpriteProps } from "../src/companion/PetSprite"
import { MOTION_STORAGE_KEY, MotionProvider } from "../src/theme/motion"

const SHEET = "/pets/cat-spritesheet.png"

function wrap(props: PetSpriteProps): ReactNode {
  return (
    <MotionProvider>
      <PetSprite {...props} />
    </MotionProvider>
  )
}

function renderSprite(props: Partial<PetSpriteProps> = {}) {
  const complete: PetSpriteProps = { sheet: SHEET, state: "idle", size: 32, ...props }
  const result = render(wrap(complete))
  return { ...result, element: result.container.querySelector(".pet-sprite") as HTMLElement }
}

function variable(element: HTMLElement, name: string): string {
  return element.style.getPropertyValue(name)
}

/** jsdom has no IntersectionObserver; install a tiny one and drive it. */
function installIntersectionObserver() {
  let callback: IntersectionObserverCallback | undefined
  class StubObserver {
    constructor(cb: IntersectionObserverCallback) {
      callback = cb
    }
    observe() {}
    unobserve() {}
    disconnect() {}
    takeRecords() {
      return []
    }
    root = null
    rootMargin = ""
    thresholds: number[] = []
  }
  const original = globalThis.IntersectionObserver
  Reflect.set(globalThis, "IntersectionObserver", StubObserver)
  return {
    emit(isIntersecting: boolean) {
      act(() => {
        callback?.(
          [{ isIntersecting } as IntersectionObserverEntry],
          {} as IntersectionObserver,
        )
      })
    },
    restore() {
      if (original === undefined) Reflect.deleteProperty(globalThis, "IntersectionObserver")
      else Reflect.set(globalThis, "IntersectionObserver", original)
    },
  }
}

function setTabHidden(hidden: boolean) {
  Object.defineProperty(document, "hidden", { configurable: true, value: hidden })
  act(() => {
    document.dispatchEvent(new Event("visibilitychange"))
  })
}

afterEach(() => {
  Reflect.deleteProperty(document, "hidden")
  document.documentElement.removeAttribute("data-motion")
})

describe("PetSprite rendering", () => {
  it("is a decorative, fixed-aspect CSS sprite with the documented API", () => {
    const { element } = renderSprite({ size: 40, className: "Small" })

    expect(element).toHaveAttribute("aria-hidden", "true")
    expect(element).toHaveClass("pet-sprite", "Small")
    expect(element.style.backgroundImage).toContain(SHEET)
    expect(variable(element, "--pet-size")).toBe("40px")
    expect(variable(element, "--pet-cols")).toBe("8")
    expect(variable(element, "--pet-rows")).toBe("11")
    expect(element).toHaveAttribute("data-animation", "loop")
    expect(element).toHaveAttribute("data-state", "idle")
    // No IntersectionObserver in jsdom: degrade honestly as on-screen.
    expect(element).toHaveAttribute("data-paused", "false")
  })

  it("pins the row and frame count of every state", () => {
    for (const state of PET_STATES) {
      const { element, unmount } = renderSprite({ state })
      expect(element).toHaveAttribute("data-state", state)
      expect(variable(element, "--pet-row")).toBe(String(PET_STATE_ROWS[state]))
      expect(variable(element, "--pet-frames")).toBe(String(PET_STATE_FRAMES[state]))
      expect(variable(element, "--pet-col")).toBe("0")
      expect(element).toHaveAttribute(
        "data-animation",
        state === "jumping" || state === "waving" || state === "failed" ? "once" : "loop",
      )
      unmount()
    }
  })

  it("uses nine rows for v1 and eleven for v2", () => {
    const v1 = renderSprite({ spriteVersion: 1 })
    expect(variable(v1.element, "--pet-rows")).toBe("9")
    v1.unmount()

    const v2 = renderSprite({ spriteVersion: 2 })
    expect(variable(v2.element, "--pet-rows")).toBe("11")
  })

  it("renders look directions as a static cell and maps v1 back to idle", () => {
    const look = renderSprite({ state: "running", lookDirection: 10 })
    expect(look.element).toHaveAttribute("data-state", "look")
    expect(variable(look.element, "--pet-row")).toBe("10")
    expect(variable(look.element, "--pet-col")).toBe("2")
    expect(variable(look.element, "--pet-frames")).toBe("1")
    expect(look.element).toHaveAttribute("data-animation", "none")
    look.unmount()

    const legacy = renderSprite({ lookDirection: 7, spriteVersion: 1 })
    expect(variable(legacy.element, "--pet-row")).toBe(String(PET_STATE_ROWS.idle))
    expect(variable(legacy.element, "--pet-col")).toBe("0")
    expect(legacy.element).toHaveAttribute("data-animation", "none")
  })

  it("freezes frame 0 when reduced motion is requested", () => {
    window.localStorage.setItem(MOTION_STORAGE_KEY, "reduce")
    const { element } = renderSprite({ state: "running" })

    expect(element).toHaveAttribute("data-animation", "none")
    expect(variable(element, "--pet-row")).toBe(String(PET_STATE_ROWS.running))
    expect(variable(element, "--pet-col")).toBe("0")
    fireEvent.animationEnd(element)
    expect(element).toHaveAttribute("data-state", "running")
  })
})

describe("PetSprite one-shot playback", () => {
  it("plays jumping once and returns to idle on animationend", () => {
    const { element } = renderSprite({ state: "jumping" })
    expect(variable(element, "--pet-row")).toBe(String(PET_STATE_ROWS.jumping))
    expect(element).toHaveAttribute("data-animation", "once")

    fireEvent.animationEnd(element)

    expect(variable(element, "--pet-row")).toBe(String(PET_STATE_ROWS.idle))
    expect(variable(element, "--pet-frames")).toBe(String(PET_STATE_FRAMES.idle))
    expect(element).toHaveAttribute("data-animation", "none")
  })

  it("plays waving once and returns to idle on animationend", () => {
    const { element } = renderSprite({ state: "waving" })
    expect(variable(element, "--pet-row")).toBe(String(PET_STATE_ROWS.waving))

    fireEvent.animationEnd(element)

    expect(variable(element, "--pet-row")).toBe(String(PET_STATE_ROWS.idle))
    expect(element).toHaveAttribute("data-animation", "none")
  })

  it("holds the last failed frame while the error state persists", () => {
    const { element } = renderSprite({ state: "failed" })
    expect(variable(element, "--pet-row")).toBe(String(PET_STATE_ROWS.failed))

    fireEvent.animationEnd(element)

    expect(element).toHaveAttribute("data-state", "failed")
    expect(element).toHaveAttribute("data-animation", "none")
    expect(variable(element, "--pet-row")).toBe(String(PET_STATE_ROWS.failed))
    expect(variable(element, "--pet-col")).toBe(String(PET_STATE_FRAMES.failed - 1))
  })

  it("re-arms a one-shot after the state changes away and back", () => {
    const props: PetSpriteProps = { sheet: SHEET, state: "jumping", size: 32 }
    const result = render(wrap(props))
    const element = result.container.querySelector(".pet-sprite") as HTMLElement
    fireEvent.animationEnd(element)
    expect(variable(element, "--pet-row")).toBe(String(PET_STATE_ROWS.idle))

    result.rerender(wrap({ ...props, state: "idle" }))
    expect(result.container.querySelector(".pet-sprite")).toHaveAttribute(
      "data-animation",
      "loop",
    )

    result.rerender(wrap({ ...props, state: "jumping" }))
    const replayed = result.container.querySelector(".pet-sprite") as HTMLElement
    expect(variable(replayed, "--pet-row")).toBe(String(PET_STATE_ROWS.jumping))
    expect(replayed).toHaveAttribute("data-animation", "once")
  })
})

describe("PetSprite pausing", () => {
  it("pauses when IntersectionObserver reports the sprite off-screen", () => {
    const observer = installIntersectionObserver()
    try {
      const { element } = renderSprite({ state: "running" })
      expect(element).toHaveAttribute("data-paused", "false")

      observer.emit(false)
      expect(element).toHaveAttribute("data-paused", "true")

      observer.emit(true)
      expect(element).toHaveAttribute("data-paused", "false")
    } finally {
      observer.restore()
    }
  })

  it("pauses when the tab is hidden and resumes when it is visible", () => {
    const { element } = renderSprite({ state: "running" })
    expect(element).toHaveAttribute("data-paused", "false")

    setTabHidden(true)
    expect(element).toHaveAttribute("data-paused", "true")

    setTabHidden(false)
    expect(element).toHaveAttribute("data-paused", "false")
  })

  it("stays paused while either condition holds", () => {
    const observer = installIntersectionObserver()
    try {
      const { element } = renderSprite({ state: "running" })
      observer.emit(false)
      setTabHidden(true)
      expect(element).toHaveAttribute("data-paused", "true")

      observer.emit(true)
      expect(element).toHaveAttribute("data-paused", "true")

      setTabHidden(false)
      expect(element).toHaveAttribute("data-paused", "false")
    } finally {
      observer.restore()
    }
  })
})
