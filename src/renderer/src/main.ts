import './style.css';

const root = document.querySelector<HTMLDivElement>('#app');
if (!root) throw new Error('Terminal root element is missing.');

root.innerHTML = `
<main class="app-shell">
  <header class="topbar">
    <div class="brand">
      <div class="brand-mark">A</div>
      <div class="brand-copy"><strong>Agentic</strong><span>AGENTIC SYSTEMS</span></div>
    </div>
    <div class="topbar-center"><span class="session-dot"></span><span>New agent session</span></div>
    <div class="topbar-right"><span class="workspace-icon">⌘</span><span id="workspace-label">Workspace</span><button class="icon-button" id="menu-button" aria-label="Session options">···</button></div>
  </header>

  <section class="session">
    <div class="conversation" id="conversation">
      <div class="welcome">
        <div class="welcome-symbol">A</div>
        <h1>Welcome to Agentic</h1>
        <p>Your multi-agent development workspace.</p>
        <div class="welcome-meta">
          <span><kbd>/</kbd> commands</span>
          <span><kbd>@</kbd> address an agent</span>
          <span><kbd>↑</kbd> history</span>
        </div>
      </div>

      <div class="starter">
        <div class="starter-heading">WHAT YOU CAN DO</div>
        <div class="starter-grid">
          <div class="starter-item"><span class="starter-icon">⌘</span><div><strong>Build and refactor</strong><p>Delegate coding tasks across your agent team.</p></div></div>
          <div class="starter-item"><span class="starter-icon">⌕</span><div><strong>Research and inspect</strong><p>Explore code, documentation and technical issues.</p></div></div>
          <div class="starter-item"><span class="starter-icon">▷</span><div><strong>Run and verify</strong><p>Execute commands, tests and development tools.</p></div></div>
          <div class="starter-item"><span class="starter-icon">⇄</span><div><strong>Collaborate</strong><p>Talk to one agent or coordinate the whole team.</p></div></div>
        </div>
      </div>
    </div>

    <div class="composer-wrap">
      <div class="composer">
        <textarea id="prompt-input" rows="1" placeholder="Ask Agentic to build, explain, debug, or research…" aria-label="Message Agentic"></textarea>
        <div class="composer-bottom">
          <div class="composer-tools">
            <button class="tool-button" id="agent-button"><span class="tool-symbol">@</span> <span>Agent or team</span><span class="chevron">⌄</span></button>
            <span class="composer-hint">Enter to send · Shift + Enter for new line</span>
          </div>
          <button class="send-button" id="send-button" aria-label="Send message" disabled>↑</button>
        </div>
      </div>
      <div class="composer-footnote">Agentic can make changes and run tools in your workspace. Review actions and results as they happen.</div>
    </div>
  </section>

  <footer class="statusbar">
    <div class="status-left"><span class="status-indicator"></span><span>Local workspace</span><span class="status-separator">/</span><span id="footer-workspace">Ready for a task</span></div>
    <div class="status-right"><span>Agentic Systems</span><span class="status-separator">·</span><span>Local session</span></div>
  </footer>
</main>`;

const prompt = document.querySelector<HTMLTextAreaElement>('#prompt-input')!;
const send = document.querySelector<HTMLButtonElement>('#send-button')!;
const workspaceLabel = document.querySelector<HTMLSpanElement>('#workspace-label')!;
const footerWorkspace = document.querySelector<HTMLSpanElement>('#footer-workspace')!;

function resizePrompt(): void {
  prompt.style.height = 'auto';
  prompt.style.height = Math.min(prompt.scrollHeight, 180) + 'px';
  send.disabled = prompt.value.trim().length === 0;
}
prompt.addEventListener('input', resizePrompt);
prompt.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault();
    // The conversation/runtime bridge is intentionally not wired in this UI milestone.
  }
});
send.addEventListener('click', () => {
  // The conversation/runtime bridge is intentionally not wired in this UI milestone.
});
const terminalBridge = window.agenticTerminal;
if (!terminalBridge || typeof terminalBridge.getShells !== 'function') {
  workspaceLabel.textContent = 'Terminal bridge unavailable';
  footerWorkspace.textContent = 'Preload failed to initialize · rebuild Agentic Terminal';
  const warning = document.createElement('div');
  warning.style.cssText = 'margin:16px auto;padding:12px 16px;max-width:590px;border:1px solid #704747;border-radius:8px;background:#291b1d;color:#ffb8b8;font:12px/1.5 "Segoe UI",sans-serif';
  warning.textContent = 'The Agentic preload bridge did not initialize. The terminal interface loaded, but secure communication with the desktop process is unavailable.';
  document.querySelector('#conversation')?.append(warning);
} else {
  void terminalBridge.getShells().then((shells) => {
  const preferred = shells.find((shell) => shell.id === 'pwsh')
    ?? shells.find((shell) => shell.id === 'powershell')
    ?? shells[0];
  if (preferred) {
    workspaceLabel.textContent = 'Workspace session';
    footerWorkspace.textContent = 'Shells detected · ' + shells.length + ' available';
  } else {
    workspaceLabel.textContent = 'Workspace not detected';
    footerWorkspace.textContent = 'No supported shell detected';
  }
}).catch(() => {
  workspaceLabel.textContent = 'Workspace session';
  footerWorkspace.textContent = 'Agentic terminal';
  });
}
