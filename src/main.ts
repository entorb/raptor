import * as Sentry from "@sentry/browser"
import type { Game as PhaserGame } from "phaser"
import { statsFlush } from "./game/data/stats.ts"
import { applyDocumentLang } from "./game/i18n/i18n.ts"
import { initGamepad } from "./game/input/gamepad.ts"
import StartGame from "./game/main.ts"
import { captureInstallPrompt } from "./game/pwa.ts"

// iOS < 15.4 has no svh, so #app stays 100vh (the large viewport) and the FIT
// canvas runs behind Safari's toolbar after a portrait→landscape rotation. Size
// it from the visual viewport there.
function fitViewport(game: PhaserGame): void {
  const app = document.getElementById("app")
  if (!app || CSS.supports("height", "100svh") || !window.visualViewport) return
  const apply = () => {
    app.style.height = `${window.visualViewport?.height ?? window.innerHeight}px`
    game.scale.refresh()
  }
  apply()
  game.events.once("ready", apply)
  window.visualViewport.addEventListener("resize", apply)
  globalThis.addEventListener("orientationchange", apply)
}

// Error reporting, deployed prod build only (not dev server, not local preview).
const host = location.hostname
if (!import.meta.env.DEV && host !== "localhost" && host !== "127.0.0.1") {
  Sentry.init({
    dsn: "https://37a7adea86b51bc1dd537f188ceb6598@o4507139041525760.ingest.de.sentry.io/4512197581865040",
    // No personal data: v11 defaults collect IP/user info, cookies, headers and bodies
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: { request: false, response: false },
      httpBodies: [],
      urlQueryParams: false,
    },
  })
}

document.addEventListener("DOMContentLoaded", () => {
  captureInstallPrompt()
  void statsFlush()
  applyDocumentLang()
  const game = StartGame("game-container")
  fitViewport(game)
  initGamepad()
  // Dev-only handle for browser debugging (Playwright `page.evaluate`).
  if (import.meta.env.DEV) {
    ;(globalThis as unknown as { __game: unknown }).__game = game
  }
})
