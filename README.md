# Agentic Systems

Agentic Systems is a local-first multi-agent development workspace with a browser dashboard, task runtime, provider/model configuration, guarded project tools, and a command-line interface.

## Requirements

- Node.js 22 or later
- npm
- Git (required for Git-backed skill imports and Git project commands)
- FFmpeg (required for video frame and audio extraction)

## Development

Install dependencies and start the local development server:

```bash
npm install
npm run dev
```

The dashboard and local API are served at `http://127.0.0.1:7331` by default.

## Production

Build the dashboard and start the TypeScript server:

```bash
npm install
npm run build
npm start
```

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

The test command runs the shared logic suite plus vault failure-mode and project-executor path/symlink regression tests. Full HTTP server-route integration coverage remains outstanding.
