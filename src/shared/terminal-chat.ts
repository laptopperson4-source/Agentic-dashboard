export interface AddressedChatInput {
  agentId: string;
  message: string;
}

export function parseAddressedChatInput(input: string): AddressedChatInput | null {
  const match = input.trim().match(/^@([^\s]+)\s+([\s\S]+)$/);
  if (!match) return null;
  const agentId = match[1].trim();
  const message = match[2].trim();
  return agentId && message ? { agentId, message } : null;
}

export interface AddressedTaskInput {
  target: string;
  task: string;
}

export function parseAddressedTaskInput(input: string): AddressedTaskInput | null {
  const match = input.trim().match(/^@([^\\s]+)\\s+([\\s\\S]+)$/);
  if (!match) return null;
  const target = match[1].trim();
  const task = match[2].trim();
  return target && task ? { target, task } : null;
}

export function parseDirectChatInput(input: string): AddressedChatInput | null {
  const match = input.trim().match(/^\\/chat\\s+@?([^\\s]+)\\s+([\\s\\S]+)$/);
  if (!match) return null;
  const agentId = match[1].trim();
  const message = match[2].trim();
  return agentId && message ? { agentId, message } : null;
}
