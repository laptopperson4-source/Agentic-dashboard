import './style.css';
import '@xterm/xterm/css/xterm.css';
import { Terminal } from '@xterm/xterm';
import { parseAddressedChatInput } from '../../shared/terminal-chat.ts';
import { FitAddon } from '@xterm/addon-fit';
import { WebLinksAddon } from '@xterm/addon-web-links';

// See full redesign content — loading from rebuild note.
// TEMP: if you see this message, full main.ts push is still in progress.
const root = document.querySelector<HTMLDivElement>('#app');
if (root) {
  root.innerHTML = '<div style="padding:24px;color:#F5A623;font:14px Cascadia Code,monospace">Agentic Terminal redesign files are being updated. Pull latest main.ts.</div>';
}
