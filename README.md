# Agentic Systems

Agentic Systems is a local-first multi-agent development workspace with a browser dashboard, task runtime, provider/model configuration, guarded project tools, and a command-line interface.

## Requirements

- Node.js 22.12+ or later
- npm
- Git (optional for Agentic startup; required for Git-backed skill imports and Git project commands)
- Video tools are installed automatically with the CLI; no separate FFmpeg, FFprobe or yt-dlp installation is required
- Python is optional for Agentic itself and is only needed by Python-based projects or skills

## Development

Install Agentic and its dependencies:

```bash
npm install
```

After npm finishes installing the dashboard/provider libraries, Electron terminal stack, Electron desktop binary, and verified video tools, Agentic automatically opens its desktop terminal. The terminal starts the local dashboard service and prints a clickable `Setup your dashboard` link; Ctrl+click the link to open the dashboard in your browser. The dashboard service remains available while the terminal is running. You do not need to start a separate dashboard command or run `npm run dev` for normal use. Set `AGENTIC_NO_AUTOSTART=1` to suppress the automatic terminal launch when installing for development or automation.

During `npm install`, npm installs every dependency declared in `package.json`, including the dashboard/provider libraries and the Electron terminal stack (Electron, electron-vite, xterm.js, the web-links addon and the PTY backend). Because Electron 42+ no longer downloads its desktop binary during npm's package-install lifecycle, Agentic explicitly invokes the `install-electron` entry point bundled inside the already-installed Electron package. It downloads and verifies the matching Electron binary for the current OS/CPU architecture as part of Agentic's own post-install setup; users do not need to run `npx install-electron` themselves. The same check runs again before the desktop terminal launches if the binary is missing. Agentic then detects optional system tools and downloads and verifies the matching yt-dlp, FFmpeg and FFprobe binaries for the current operating system and CPU architecture. They are stored under `~/.agentic/tools/video` and do not require administrator privileges or system PATH changes. If package install scripts were disabled, or the download was unavailable, Agentic retries the installation automatically before the first video-processing task. The tools are SHA-256 checked before installation.

Git is detected but is not installed or modified by Agentic's post-install script; this avoids silently invoking OS package managers or requesting elevated privileges. Python is not a global Agentic prerequisite: Python projects and skills are expected to use their own project-local environment. The system `tar` utility is used to unpack the verified FFmpeg archive.

The dashboard and local API are served at `http://127.0.0.1:7331` by default. Agentic starts this service automatically before opening the terminal.

## Production

Build the dashboard assets with `npm run build`. The Agentic Terminal launcher owns local dashboard startup during normal desktop use; `npm start` remains available for deployment and backend-only diagnostics.

## CLI

The CLI uses the same local API as the dashboard:

```bash
npm run agentic -- --help
npm run agentic -- status
npm run agentic -- runtime info
npm run agentic -- runtime restart
npm run agentic -- web search "official Node.js documentation" --limit 8
npm run agentic -- web open https://nodejs.org/en/docs
npm run agentic -- web download https://example.com/archive.zip
npm run agentic -- backup --output agentic-backup.json
npm run agentic -- restore agentic-backup.json
npm run agentic -- restore agentic-backup.json --apply
npm run agentic -- project files list
npm run agentic -- project open <project-path>
npm run agentic -- project scan
npm run agentic -- project init
npm run agentic -- run "Implement the requested feature" --background
npm run agentic -- work resume <objective-or-task-id>
npm run agentic -- work cancel <objective-or-task-id>
npm run agentic -- work follow <objective-or-task-id>
npm run agentic -- skills list
npm run agentic -- skills read <skill-name>
npm run agentic -- files search "function createTask" --glob "*.ts"
npm run agentic -- build
npm run agentic -- test
npm run agentic -- lint
npm run agentic -- doctor --deep
npm run agentic -- diagnostics --output agentic-diagnostics.json --redact
npm run agentic -- export report --output agentic-report.md --format markdown
npm run agentic -- media image <image-path> "Describe the interface"
npm run agentic -- media video <video-path> "Summarize the sequence"
npm run agentic -- media audio <audio-path> "Transcribe the speech"
npm run agentic -- chat
npm run agentic -- chat resume <session-id>
npm run agentic -- ask "Explain this stack trace"
npm run agentic -- review
npm run agentic -- debug "Investigate the startup failure" --path server.ts
npm run agentic -- resource list
npm run agentic -- work list
```

Set `AGENTIC_URL` to use a different server URL. `AGENTIC_API_TOKEN` is automatically sent by the CLI when configured.

### Interactive Agentic Terminal

When the desktop terminal opens, use these commands inside the Agentic Terminal (not in the parent PowerShell window):

| Command | Purpose |
|---|---|
| \`/chat <agent-id\|name\|role> <message>\` | Message one configured agent using its assigned model |
| \`/team <message>\` | Ask one available agent per core role |
| \`/history <agent-id>\` | Read the saved direct conversation with an agent |
| \`/inject <agent-id> <message>\` | Queue a directive for an active agent's next model turn |
| \`/pause\` / \`/resume\` | Pause or resume queued-task dispatch |
| \`/cancel <task-id>\` | Request safe cancellation of a queued or running task |
| \`/artifacts [folder]\` | Browse the hidden \`.agentic/artifacts\` workspace |
| \`/preview <file>\` | Preview supported text, source-code, Markdown and Mermaid source files |
| \`/shell restart\` | Restart the primary shell after it exits |

Direct conversations use the selected agent's assigned model and are stored in a separate terminal thread. They do not alter agent roles, model assignments or task priorities. Team messages are routed to one available agent per core role. Cancellation is runtime-confirmed; an active provider request is aborted and the runtime reports completion only after its cancellation boundary has unwound. Artifact browsing is read-only and restricted to \`.agentic/artifacts\`.



### Web search provider

For higher-relevance agent research, set `TAVILY_API_KEY` in the project-root `.env` file. Tavily's free Researcher plan currently includes 1,000 API credits per month and does not require a credit card. Agentic uses the basic search depth by default and does not request generated answers or full-page extraction. Without this key, search falls back to DuckDuckGo HTML and Bing RSS; those public endpoints may be rate-limited, and Agentic now rejects weak matches rather than returning unrelated pages. Never commit the real `.env` file or API key.

Agent tasks can use the same research pipeline directly: search the public web, open public HTTPS source pages, and watch online videos. For `watch_video`, Agentic uses the local `yt-dlp` executable to retrieve a supported public video, then FFmpeg/FFprobe extract up to 12 timestamped frames across the full clip and up to 20 minutes of mono audio. A configured vision-capable model analyzes the frames; a configured transcription model such as Whisper transcribes the audio. Gemini is not required.

The initial source allowlist includes YouTube, Vimeo, Dailymotion, Twitch, TikTok, Instagram, Facebook, X, Reddit, Streamable and Bilibili. Processing is bounded to videos up to 20 minutes and 150 MB. Videos requiring sign-in, DRM, or access-control circumvention are not supported. The downloaded yt-dlp standalone binaries include the EJS challenge scripts and Agentic configures them to use its existing Node.js 22.12+ runtime; Python is not required. FFmpeg/FFprobe are LGPL-only builds, and their license and build-provenance files are retained alongside the installed binaries. The Linux builds are static to avoid additional system package requirements. Only retrieve and process videos where you have the right and the platform permits it; Agentic does not bypass access controls.

### Automatically installed video tools and notices

The CLI install lifecycle provisions the required tools for Windows x64/ARM64, macOS Intel/Apple Silicon, and glibc-based Linux x64/ARM64. Windows ARM64 currently uses the x64 FFmpeg build under Windows' x64 emulation. Alpine/musl Linux is not currently a supported automatic-install target. The binaries are installed per user under `~/.agentic/tools/video`; no Python runtime, administrator privileges, Homebrew or system PATH changes are needed. If the install lifecycle is skipped (for example, with `npm install --ignore-scripts`), the first `watch_video` request performs the same setup automatically. CI skips the large binary downloads.

- yt-dlp standalone release: [2026.12.12](https://github.com/yt-dlp/yt-dlp/releases/tag/2026.12.12). Its SHA-256 is checked against the pinned official release asset digest before execution. The standalone release includes the EJS components required for supported YouTube extraction.
- FFmpeg/FFprobe: LGPL-only builds. Windows/macOS use [serversideup/ffmpeg-lgpl-builds](https://github.com/serversideup/ffmpeg-lgpl-builds); Linux uses the LGPL-only static build from [FFmpeg-Builds](https://github.com/FFmpeg-Builds/FFmpeg-Builds). Installed archives retain their licence/provenance files. FFmpeg source releases are available from [ffmpeg.org](https://ffmpeg.org/releases/).

The installer is version-pinned and verifies SHA-256 hashes before extracting or executing any downloaded binary. Updating the bundled toolchain versions requires updating the pinned assets and hashes in `scripts/install-video-tools.mjs`.

## Collaborative multi-agent orchestration

Objectives are executed through a dedicated Coordinator task. The Coordinator delegates bounded subtasks to specialist roles, can request independent Helper-pool executions, and queues a final synthesis task that waits for delegated work to finish.

- Agent findings, questions, status updates, and task results are persisted as objective-scoped messages.
- Completed dependency results and relevant shared messages are injected into downstream task context.
- Delegated task dependencies are validated; self-dependencies, missing cross-objective dependencies, duplicates, and cycles are rejected.
- Helper-pool tasks are independent task executions that prefer models assigned the shared Helper role. Normal role selection and model failover remain available.
- Project writes acquire per-file task leases. A different task cannot overwrite a leased file until the owning task completes or fails. Build, lint, test, and dependency-install commands acquire a workspace-wide mutation lease so they cannot race with file edits. Leases are released on task termination and cleared after runtime recovery.
- Provider execution uses the configured retry budget, bounded backoff, and model fallback. Known non-retryable client errors are not repeatedly sent to the same model.
- Tasks whose dependencies fail are marked blocked instead of remaining queued indefinitely. Final synthesis waits until delegated tasks are terminal, including failed/blocked tasks, and reports incomplete work rather than silently hanging.
- On restart, interrupted tasks are returned to the queue when persistent recovery is enabled; stale agents and file leases are reset.

Agent communication history is available in the dashboard snapshot and through `GET /api/objectives/:id/messages` and `GET /api/tasks/:id/messages`.

The Coordinator, delegation tools, and shared-context flow are model-driven. A provider that repeatedly ignores tool instructions can still fail; Agentic records that failure rather than marking the objective complete. Full end-to-end provider/runtime HTTP integration tests remain a separate validation target.

## Security configuration

- The server binds to `127.0.0.1` by default.
- `HOST` cannot override localhost-only binding. To permit a non-loopback bind, explicitly disable `bindLocalhostOnly` in application settings.
- A non-loopback bind requires `AGENTIC_API_TOKEN` with at least 32 characters. Remote API requests must send it as `Authorization: Bearer <token>` or `x-agentic-token`. The health endpoint is exempt. The browser dashboard does not yet include a token-entry flow, so remote browser dashboard use is not supported; authenticated remote access is currently intended for API clients such as the CLI.
- `AGENTIC_VAULT_KEY`, when supplied, must be exactly 64 hexadecimal characters (32 bytes). Keep it outside the repository and back it up securely. If it is not supplied, Agentic uses the local key file under the ignored `data/` directory.
- Skill imports require `AGENTIC_TRUSTED_SKILL_REPOS` containing comma-separated `owner/repository` entries. `AGENTIC_ALLOW_UNTRUSTED_SKILLS=true` explicitly disables that allowlist check; do not enable it on an exposed server. Node dependency installation for skills disables npm lifecycle scripts by default.
- Never commit `.env`, vault files, API keys, or provider credentials.
- Terminal chat history is stored as local JSON under `~/.agentic/sessions`. It is not encrypted; treat those files as sensitive conversation data.
- Web commands accept public HTTPS destinations only. They reject private/reserved IPs, revalidate redirects, limit page responses to 2 MB and downloads to 25 MB, and store downloads under `.agentic/resources/downloads` without overwriting existing files.
- `runtime restart` gracefully restarts the Agentic server process and waits for the health endpoint to return. It refuses to run while agent executions are active.
- Backups contain application state and credential metadata, but never provider secret values or vault key material. Restore previews by default; `--apply` commits it. Credentials are restored only if matching secret entries already exist in the current local vault, so a backup is not a substitute for separately securing the vault key and vault file.

## Validation

```bash
npm run lint
npm test
npm run build
```

The test command runs shared logic, vault failure-mode, project-executor path/symlink, web safety, and collaboration regression suites. Full HTTP server-route/provider integration coverage remains outstanding.


## Model capability routing and runtime diagnostics

- Discovered model capabilities combine provider metadata with conservative model-family classification for chat, transcription, audio generation, classification, and embeddings.
- Agent roles route only to chat-capable models. Models with missing provider metadata remain eligible as chat candidates unless their model family is known to be non-chat; role-specific capability scoring improves specialist selection.
- Fallback candidates are filtered by role compatibility. Authentication failures suppress other models using the same credential for that task, incompatible models are skipped, and rate-limited/transient models receive cooldowns instead of repeated immediate requests.
- Coordinator finalization requires specialist delegation and, for multi-workstream objectives, an independent Helper-pool cross-check. The Coordinator task cannot complete on a prose-only response when those requirements or final synthesis are missing.
- Queued tasks expose a dispatch reason and emit a transition-only activity event when waiting on dependencies, compatible models, credentials, model capacity, or agent availability.
