import type { AgentRole } from './types.ts';

const coordinationTools = [
  'list_files', 'read_file',
  'send_message', 'get_task_results', 'list_messages', 'ack_message', 'handoff_task',
] as const;

const specialistResearchTools = [
  'inspect_media',
  'web_search', 'open_web', 'watch_video',
  'list_skills', 'read_skill', 'read_skill_resource',
] as const;

const specialistTools = [...coordinationTools, ...specialistResearchTools] as const;

const roleTools: Record<AgentRole, ReadonlySet<string>> = {
  architect: new Set(specialistTools),
  researcher: new Set(specialistTools),
  developer: new Set([...specialistTools, 'create_file', 'write_file', 'run_command', 'install_dependencies', 'install_skill', 'install_skill_dependencies', 'run_skill_script']),
  reviewer: new Set(specialistTools),
  tester: new Set([...specialistTools, 'run_command']),
  debugger: new Set([...specialistTools, 'run_command']),
  // The Coordinator reads project context and shared results but does not research or inspect media.
  coordinator: new Set([...coordinationTools, 'delegate_task', 'finalize_objective']),
};

/** Server-side allowlist. Project settings can further restrict tools, never expand this role boundary. */
export function isAgentToolAllowed(role: AgentRole, toolName: string): boolean {
  return roleTools[role].has(toolName);
}

const developerCommands = new Set([
  'node-version', 'npm-version', 'project-build', 'project-lint',
  'project-test', 'install-dependencies', 'git-status', 'git-diff',
]);
const diagnosticCommands = new Set([
  'node-version', 'npm-version', 'project-build', 'project-lint',
  'project-test', 'git-status', 'git-diff',
]);

/** Command-level restriction prevents read-only roles using run_command to reach install commands. */
export function isAgentCommandAllowed(role: AgentRole, commandId: string): boolean {
  if (role === 'developer') return developerCommands.has(commandId);
  if (role === 'tester' || role === 'debugger') return diagnosticCommands.has(commandId);
  return false;
}
