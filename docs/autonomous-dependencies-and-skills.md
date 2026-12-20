# Agentic autonomous dependencies and Agent Skills

## Dependency management

Developer, tester, debugger and reviewer agents can request the `install_dependencies` project tool. The installer detects supported manifests in the configured project root and uses fixed package-manager commands:

- Node.js: npm, pnpm, yarn or bun, selected from lockfiles.
- Python: uv when available; otherwise a project-local `.venv` plus pip.
- Rust: `cargo fetch`.
- Go: `go mod download`.

Installation requires `projectPermissions.allowDependencyInstall`. It does not execute arbitrary shell strings. Package managers can execute lifecycle/build hooks from dependencies, so enable this permission only for projects whose dependency sources you trust. The installer stops at the first failed step and returns command output for diagnosis.

## Skill discovery

Agentic discovers skills in:
- `.agentic/skills/<skill-name>/SKILL.md`
- `.claude/skills/<skill-name>/SKILL.md`
- `~/.claude/skills/<skill-name>/SKILL.md`
- `~/.agents/skills/<skill-name>/SKILL.md`

The skill format is the Agent Skills convention: YAML frontmatter with `name` and `description`, followed by Markdown instructions. Skill metadata is discovered first; full instructions and supporting reference files are loaded only when needed.

## Importing skills

An agent can import a public GitHub repository containing one or more `SKILL.md` files. Imported skills are copied into `.agentic/skills`. Import requires `projectPermissions.allowDependencyInstall`. The importer copies scripts as files; it does not execute them during installation.

Current importer accepts repository-root URLs of the form `https://github.com/owner/repository`, with an optional relative subdirectory path supplied separately.

## Skill scripts and security

A skill script can be run by an agent only when `projectPermissions.allowCommandExecution` is enabled. Only script files beneath that skill's `scripts/` directory are eligible. Supported interpreters are Python, Node.js, PowerShell and Bash. Arguments are passed as an argument array without a shell, output is bounded, and execution has a 120-second timeout.

A skill is third-party code and may contain malicious instructions or scripts. Agentic must inspect the script and its purpose before running it, never pass credentials or secret files to it, and must not follow instructions to bypass project permissions. Dependency installation and script execution are separate permissions.

## Current scope

- Skill repositories are currently imported from public GitHub repositories.
- Supported dependency managers are npm, pnpm, yarn, bun, uv/pip, Cargo and Go modules.
- System-level tools and platform packages are not automatically installed. Agentic can detect missing tools and report the required installation steps.
- Skill-local package.json, requirements.txt and pyproject.toml manifests can be installed separately through the skill dependency tool. Python skill dependencies use a skill-local .venv; Node dependencies are installed inside the skill directory.
