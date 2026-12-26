import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import { BrowserRouter } from "react-router-dom"
import App from "./App"
import { readLastUser } from "./auth/last-user"
import { registerServiceWorker } from "./pwa/register"
import { setStorageScope } from "./storage/scope"
import { installRuneBridgeHost } from "./rune/bridge-host"
import { applyInitialMotion } from "./theme/motion"
import { applyInitialTheme } from "./theme/provider"
import "./styles.css"
import "./styles/highlight.css"
import "./styles/pet.css"
import "./styles/transcript.css"
import "katex/dist/katex.min.css"

// Legacy sessionStorage drafts are migrated lazily on first read; non-empty
// writes fall back to sessionStorage if localStorage is unavailable (doc 50).
// The last signed-in user is only a hint for which storage namespace to read
// before `/api/auth/me` answers; the cookie still decides access. Without it a
// reload would paint the default theme and locale instead of the account's.
setStorageScope(readLastUser())
installRuneBridgeHost()
applyInitialTheme()
applyInitialMotion()
registerServiceWorker()

const container = document.getElementById("root")
if (!container) throw new Error("Missing #root element")

createRoot(container).render(
  <StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </StrictMode>,
)
