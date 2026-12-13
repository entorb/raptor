import { describe, expect, it } from "vitest"
import { captureInstallPrompt, hasInstallPrompt, installPlatform, promptInstall } from "./pwa.ts"

class FakeInstallPrompt extends Event {
  prompted = false
  outcome: "accepted" | "dismissed" = "accepted"
  prompt(): Promise<void> {
    this.prompted = true
    return Promise.resolve()
  }
  get userChoice(): Promise<{ outcome: "accepted" | "dismissed" }> {
    return Promise.resolve({ outcome: this.outcome })
  }
}

function setup(outcome: "accepted" | "dismissed" = "accepted") {
  const target = new EventTarget()
  captureInstallPrompt(target)
  const event = new FakeInstallPrompt("beforeinstallprompt", {
    cancelable: true,
  })
  event.outcome = outcome
  return { target, event }
}

describe("install prompt", () => {
  it("reports no prompt before the browser fires one", async () => {
    captureInstallPrompt(new EventTarget())
    expect(hasInstallPrompt()).toBe(false)
    await expect(promptInstall()).resolves.toBe(false)
  })

  it("captures the event and resolves true when accepted", async () => {
    const { target, event } = setup("accepted")
    target.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
    expect(hasInstallPrompt()).toBe(true)
    await expect(promptInstall()).resolves.toBe(true)
    expect(event.prompted).toBe(true)
    expect(hasInstallPrompt()).toBe(false)
  })

  it("resolves false when dismissed", async () => {
    const { target, event } = setup("dismissed")
    target.dispatchEvent(event)
    await expect(promptInstall()).resolves.toBe(false)
  })
})

describe("installPlatform", () => {
  it("maps user agents to install hints", () => {
    expect(installPlatform("Mozilla/5.0 (Linux; Android 14; Pixel 8)", 5)).toBe("android")
    expect(installPlatform("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)", 5)).toBe("ios")
    expect(installPlatform("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", 5)).toBe("ios") // iPadOS
    expect(installPlatform("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", 0)).toBe("mac")
    expect(installPlatform("Mozilla/5.0 (Windows NT 10.0; Win64; x64)", 0)).toBe("desktop")
  })
})
