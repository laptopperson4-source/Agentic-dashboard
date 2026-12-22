# Workstream D — HTTP integration reliability

## Branch
`groks-pushes`

## Root cause
`server/http-integration.test.ts` spawns `server.ts` with:
- `cwd` = temporary empty project directory
- `NODE_ENV=development`
- `AGENTIC_NO_AUTOSTART=1`

`startServer()` always entered the Vite middleware path when `dist/index.html` was absent. Vite then resolved config from the empty temp `cwd`, failed, the process exited, and `waitForHealth` reported `fetch failed`.

PR #52 (`fix/http-integration-startup-diagnostics`) improved diagnostics only.

## Required server.ts change
Near the end of `startServer()`, replace the Vite/static block with logic that skips frontend middleware when `AGENTIC_NO_AUTOSTART=1` or `AGENTIC_API_ONLY=1`.

See local commit on this branch once `server.ts` is restored from main and patched.

## Test improvements
Merge diagnostics from `fix/http-integration-startup-diagnostics` so failures include server stdout/stderr.
