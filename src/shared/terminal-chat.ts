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
