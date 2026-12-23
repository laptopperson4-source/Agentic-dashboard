const ROLE_TARGETS = new Set(['team', 'architect', 'researcher', 'developer', 'reviewer', 'tester', 'debugger', 'coordinator']);

export interface AddressedChatInput {
  agentId: string;
  message: string;
}

function parseRoleAddress(input: string): AddressedChatInput | null {
  const match = input.trim().match(/^@([^\s]+)\s+([\s\S]+)$/);
  if (!match) return null;
  const agentId = match[1].trim().toLowerCase();
  const message = match[2].trim();
  return ROLE_TARGETS.has(agentId) && message ? { agentId, message } : null;
}

export function parseAddressedChatInput(input: string): AddressedChatInput | null {
  return parseRoleAddress(input);
}

export interface AddressedTaskInput {
  target: string;
  task: string;
}

export function parseAddressedTaskInput(input: string): AddressedTaskInput | null {
  const match = input.trim().match(/^@([^\s]+)\s+([\s\S]+)$/);
  if (!match) return null;
  const target = match[1].trim().toLowerCase();
  const task = match[2].trim();
  return ROLE_TARGETS.has(target) && task ? { target, task } : null;
}

export function parseDirectChatInput(input: string): AddressedChatInput | null {
  const match = input.trim().match(/^\/chat\s+@?([^\s]+)\s+([\s\S]+)$/);
  if (!match) return null;
  return parseRoleAddress('@' + match[1].trim() + ' ' + match[2].trim());
}
