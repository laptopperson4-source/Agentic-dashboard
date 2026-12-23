# Workstream D — HTTP integration and provider execution reliability

## Branch and pull request

- Branch: `groks-pushes`
- Pull request: #56 — Fix API-only server startup in HTTP integration tests
- Scope: reproducible HTTP integration coverage, provider execution, objective status, and Coordinator/Helper collaboration reliability.

## HTTP startup root cause

The integration test starts `server.ts` with a temporary project directory as its working directory and sets `AGENTIC_NO_AUTOSTART=1`. The server previously entered its Vite middleware path whenever a production `dist/index.html` was absent. Vite then resolved its configuration from the temporary directory, where the project configuration was unavailable, and the child process exited before `/api/health` became available.

The server now skips Vite UI middleware when either `AGENTIC_NO_AUTOSTART=1` or `AGENTIC_API_ONLY=1` is set. Normal development Vite middleware and production static serving remain unchanged. The integration harness also captures child-process spawn errors and server stdout/stderr so startup failures are actionable.

## Objective and collaboration reliability

- Objective status is derived from every scoped task: empty or unfinished objectives remain active, all-completed objectives become completed, and any failed or blocked task makes the objective failed.
- Coordinator finalization requires at least one real specialist task.
- A Helper-pool cross-check must depend on every specialist workstream, so it cannot run before the work it is meant to review.
- Deterministic Coordinator fallback adds the specialist dependencies to Helper tasks before validating and queuing final synthesis.
- Final synthesis depends on the Coordinator and all delegated tasks and is eligible to run after dependencies reach terminal states, including failures.

## Integration coverage

The HTTP integration test starts the actual server in a temporary workspace and drives it with an OpenAI-compatible mock provider. It covers:

- Health startup and API-only server operation.
- Credential and model setup, agent creation, provider-backed tool execution, file-write approval, and terminal directives.
- Provider cancellation and runtime pause/resume controls.
- Both normal tool-driven Coordinator orchestration and deterministic fallback after repeated prose-only Coordinator turns; each path verifies two specialist tasks, a separately routed Helper-pool model, Helper dependency ordering, and final synthesis.
- Assertions that synthesis receives the completed specialist and Helper results before returning and that the objective reaches completed only after the entire successful lifecycle finishes.

## Verification

The implementation at commit `77367266751064e1ab4d424e21c2be2f66d74179` passed both GitHub Actions jobs: Linux type-check, all 78 tests, dashboard build, and Electron terminal build; and Windows type-check, all 78 tests, and Electron terminal build.
