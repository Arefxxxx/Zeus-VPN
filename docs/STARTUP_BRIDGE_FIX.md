# Startup and bridge readiness

The frontend now waits for the actual `App.GetSnapshot` binding and event runtime, rather than starting merely because the `window.go.main` namespace exists. A missing native bridge and an unresponsive initial snapshot produce a visible, localized error instead of waiting indefinitely. Retry requests a fresh snapshot; late answers from older attempts cannot overwrite it. The frontend keeps checking for a late bridge and resumes automatically when it becomes available. A normal browser without a native bridge cannot connect to a VPN and is not given fabricated state.

The existing logged-out account gate, backend methods, native bridges and network behavior are unchanged. Dashboard navigation and connection state continue to depend on actual backend responses/events.

Run `NODE_PATH=/path/to/jsdom/node_modules node tests/startup-flow.test.cjs` for synthetic startup, retry, desktop navigation and Android/iOS bridge-contract fixtures. These do not prove that a native application has been built, installed or run, and they do not exercise actual account sign-in or VPN connections. A native build and reproduction on the affected device are still required to confirm the user's particular issue is resolved.
