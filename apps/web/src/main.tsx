import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import { BrowserRouter } from "react-router-dom"
import App from "./App"
import { registerServiceWorker } from "./pwa/register"
import { applyInitialMotion } from "./theme/motion"
import { applyInitialTheme } from "./theme/provider"
import "./styles.css"
import "./styles/highlight.css"
import "./styles/pet.css"
import "katex/dist/katex.min.css"

// Legacy sessionStorage drafts are migrated lazily on first read; non-empty
// writes fall back to sessionStorage if localStorage is unavailable (doc 50).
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
