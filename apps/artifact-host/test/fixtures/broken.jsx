// Historical JSX compatibility/security-test fixture, not current openchat_app_write input.
// Fixture: the app throws on mount. The shell must contain the failure; the
// viewer must not lose the frame or the chat.
function App() {
  throw new Error("fixture: this app throws on mount")
}
