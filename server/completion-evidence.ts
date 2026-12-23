/**
 * Decides whether a task may be reported complete, using only what the runtime
 * observed from tool results. Model prose is never treated as evidence, with
 * one exception: a reviewer's explicit VERDICT line, which is only accepted
 * after the reviewer has actually inspected something.
 */
import type { AgentRole, TaskEvidence, TaskRecord } from '../src/shared/types.ts';

export const MAX_FIX_ROUNDS = 2;

export type VerificationFailure = {
  /** missing: the agent can still supply evidence. rejected: a real check said no. */
  kind: 'missing' | 'rejected';
  reason: string;
};

export function createEvidence(): TaskEvidence {
  return { files: [], createdFiles: [], commands: [], inspected: [], toolErrors: [], sequence: 0 };
}

export function recordFileWrite(evidence: TaskEvidence, path: string, beforeHash: string | null, afterHash: string): void {
  evidence.sequence += 1;
  const existing = evidence.files.find((file) => file.path === path);
  if (existing) {
    existing.afterHash = afterHash;
    existing.sequence = beforeHash === afterHash ? existing.sequence : evidence.sequence;
  } else {
    evidence.files.push({ path, beforeHash, afterHash, sequence: beforeHash === afterHash ? 0 : evidence.sequence });
  }
  evidence.toolErrors = evidence.toolErrors.filter((error) => !(['write_file', 'create_file'].includes(error.tool) && error.target === path));
}

export function recordFileCreation(evidence: TaskEvidence, path: string, absolutePath: string, bytes: number, sha256: string): void {
  evidence.sequence += 1;
  evidence.createdFiles ??= [];
  evidence.createdFiles.push({ path, absolutePath, bytes, sha256, sequence: evidence.sequence });
}

export function recordCommand(evidence: TaskEvidence, command: string, exitCode: number, output: string): void {
  evidence.sequence += 1;
  evidence.commands.push({ command, exitCode, sequence: evidence.sequence, outputTail: output.slice(-1500) });
}

export function recordInspection(evidence: TaskEvidence, target: string): void {
  if (!evidence.inspected.includes(target)) evidence.inspected.push(target);
}

export function recordToolError(evidence: TaskEvidence, tool: string, target: string, message: string): void {
  evidence.toolErrors.push({ tool, target, message: message.slice(0, 500) });
}

/** Files whose content differs from what it was before this task, ignoring .agentic/ working files. */
export function changedFiles(evidence: TaskEvidence): string[] {
  return evidence.files
    .filter((file) => file.beforeHash !== file.afterHash && !file.path.toLowerCase().startsWith('.agentic/'))
    .map((file) => file.path);
}

/** True when the reply carries a tool request that was not executed because other text surrounds it. */
export function containsUnexecutedToolCall(reply: string): boolean {
  return /\{\s*"type"\s*:\s*"tool"\s*,\s*"name"\s*:/.test(reply);
}

export function parseVerdict(reply: string): 'PASS' | 'FAIL' | null {
  const matches = [...reply.matchAll(/^[ \t>*_#-]*VERDICT[ \t*_]*:[ \t*_]*(PASS|FAIL)\b/gim)];
  const last = matches.at(-1);
  return last ? (last[1].toUpperCase() as 'PASS' | 'FAIL') : null;
}

function latestCommand(evidence: TaskEvidence, command: string) {
  return evidence.commands.filter((item) => item.command === command).at(-1);
}

const isMissingScript = (output: string) => /missing script:/i.test(output);

const missing = (reason: string): VerificationFailure => ({ kind: 'missing', reason });
const rejected = (reason: string): VerificationFailure => ({ kind: 'rejected', reason });

/** Files changed by implementation tasks that this task depends on, directly or indirectly. */
export function filesUnderReview(tasks: TaskRecord[], task: TaskRecord): string[] {
  const seen = new Set<string>();
  const files = new Set<string>();
  const visit = (id: string): void => {
    if (seen.has(id)) return;
    seen.add(id);
    const item = tasks.find((candidate) => candidate.id === id);
    if (!item) return;
    if (item.evidence) changedFiles(item.evidence).forEach((file) => files.add(file));
    item.dependsOnTaskIds.forEach(visit);
  };
  task.dependsOnTaskIds.forEach(visit);
  return [...files];
}

export function evaluateCompletion(
  role: AgentRole,
  evidence: TaskEvidence,
  reply: string,
  underReview: string[] = [],
  /** The agent has already had its one corrective turn. */
  nudged = false,
  task?: Pick<TaskRecord, 'title' | 'description'>,
): VerificationFailure | null {
  // After the corrective turn, a quoted tool request is report text; role evidence still applies.
  if (!nudged && containsUnexecutedToolCall(reply)) {
    return missing('The reply contains a tool request that was not executed. A tool request must be the entire reply.');
  }
  if (!reply.trim()) return missing('The result is empty.');

  if (role === 'developer' || role === 'debugger') {
    const failedWrite = evidence.toolErrors.find((error) => ['write_file', 'create_file'].includes(error.tool));
    // A recovered write (for example to a corrected path) is reported, not fatal, once something changed.
    if (failedWrite && !(nudged && changedFiles(evidence).length > 0)) return missing('A file write never succeeded: ' + failedWrite.target + ' (' + failedWrite.message + ').');
    if (changedFiles(evidence).length === 0) return missing('No project file was changed by this task.');
    const requestsNewFile = /\b(?:create|make)\b[\s\S]{0,120}\b(?:file|[\w.-]+\.[a-z0-9]{1,8})\b/i.test((task?.title ?? '') + ' ' + (task?.description ?? ''))
      || /\bnew file\b/i.test((task?.title ?? '') + ' ' + (task?.description ?? ''));
    if (requestsNewFile && !(evidence.createdFiles?.length)) return missing('This task requests a new file, but no successful create_file operation was recorded. Use create_file and report its verified path.');
    for (const command of ['project-test', 'project-build', 'project-lint']) {
      const latest = latestCommand(evidence, command);
      if (!latest || latest.exitCode === 0 || isMissingScript(latest.outputTail)) continue;
      // Build and lint may already be broken for unrelated reasons; tests never pass silently.
      if (command === 'project-test' || !nudged) return missing(command + ' last exited with code ' + latest.exitCode + '.');
    }
    return null;
  }

  if (role === 'coordinator' && !evidence.inspected.includes('task-results')) {
    return missing('No task results were retrieved. Call get_task_results and base the synthesis only on the returned statuses, errors and verified evidence.');
  }

  if (role === 'tester') {
    const latest = latestCommand(evidence, 'project-test');
    if (!latest) {
      const blocked = evidence.toolErrors.filter((error) => error.tool === 'run_command').at(-1);
      return missing('No test run was recorded. ' + (blocked ? 'The command failed to run: ' + blocked.message : 'Run the project-test command.'));
    }
    if (evidence.files.some((file) => file.beforeHash !== null && file.beforeHash !== file.afterHash && !file.path.toLowerCase().startsWith('.agentic/'))) {
      return missing('A tester must not modify existing files. Restore them, or leave the change to a developer task.');
    }
    if (latest.exitCode !== 0 && isMissingScript(latest.outputTail)) return missing('This project has no test script, so the runtime cannot verify it.');
    if (latest.exitCode !== 0) return rejected('project-test exited with code ' + latest.exitCode + ':\n' + latest.outputTail);
    const lastChange = Math.max(0, ...evidence.files.map((file) => file.sequence));
    if (lastChange > latest.sequence) return missing('Files changed after the last test run. Run project-test again.');
    return null;
  }

  if (role === 'reviewer') {
    if (evidence.inspected.length === 0) return missing('Nothing was inspected. Read the changed files, the git diff or the task results first.');
    if (underReview.length > 0 && !evidence.inspected.some((item) => item === 'git-diff' || underReview.includes(item))) {
      return missing('The changed files were not inspected. Read at least one of: ' + underReview.join(', ') + ', or run git-diff.');
    }
    const verdict = parseVerdict(reply);
    if (!verdict) return missing('No verdict given. End with a line "VERDICT: PASS" or "VERDICT: FAIL".');
    if (verdict === 'FAIL') return rejected('Review verdict was FAIL:\n' + reply.slice(-1500));
  }

  return null;
}

/** A short, factual header placed at the top of a completed task's result. */
export function summarizeEvidence(role: AgentRole, evidence: TaskEvidence): string | null {
  if (role === 'coordinator') return null;
  if (role === 'researcher' || role === 'architect') return 'Analysis only; no implementation was verified.';
  const changed = changedFiles(evidence);
  const commands = evidence.commands.map((item) => item.command + ' (exit ' + item.exitCode + ')');
  const created = (evidence.createdFiles ?? []).map((item) => 'created ' + item.path + ' (' + item.bytes + ' bytes; verified SHA-256 ' + item.sha256.slice(0, 12) + '; full path ' + item.absolutePath + ')');
  return 'Runtime evidence: ' + [
    changed.length ? 'changed ' + changed.join(', ') : 'no project files changed',
    ...created,
    commands.length ? 'ran ' + commands.join(', ') : 'no commands run',
    ...(evidence.toolErrors.length ? ['failed operations: ' + evidence.toolErrors.map((error) => error.tool + ' ' + error.target).join(', ')] : []),
  ].join('; ') + '.';
}

export function completionInstructions(role: AgentRole): string {
  const base = '\n\nCOMPLETION RULES: the runtime checks your tool results, not your description. ';
  if (role === 'coordinator') {
    return base + 'Before reporting an objective complete, call get_task_results and inspect the returned task statuses, errors and verified file evidence. Report exact created-file paths only when they appear in the evidence; clearly identify missing or failed work.';
  }
  if (role === 'developer' || role === 'debugger') {
    return base + 'This task only completes if you actually change at least one project file (files under .agentic/ do not count). For a request to create a new file, use create_file; for editing an existing file, use write_file. Never use write_file to create a new file. Do not claim success until the tool result confirms the saved path, byte count and content hash. State the exact path in your final response.';
  }
  if (role === 'tester') {
    return base + 'This task only completes if you run {"type":"tool","name":"run_command","command":"project-test"} and it exits with code 0. Report failures honestly.';
  }
  if (role === 'reviewer') {
    return base + 'Inspect the actual work first (read_file, git-diff or get_task_results), then end your final reply with a line "VERDICT: PASS" or "VERDICT: FAIL".';
  }
  return '';
}

function dependsOnImplementation(tasks: TaskRecord[], task: TaskRecord): boolean {
  const seen = new Set<string>();
  const visit = (id: string): boolean => {
    if (seen.has(id)) return false;
    seen.add(id);
    const item = tasks.find((candidate) => candidate.id === id);
    if (!item) return false;
    return item.requiredRole === 'developer' || item.requiredRole === 'debugger' || item.dependsOnTaskIds.some(visit);
  };
  return task.dependsOnTaskIds.some(visit);
}

const isCheck = (task: TaskRecord | undefined) => task?.requiredRole === 'tester' || task?.requiredRole === 'reviewer';

/** A replaced check is ignored only while its replacement still exists. */
export function isSuperseded(task: TaskRecord, tasks: TaskRecord[]): boolean {
  return Boolean(task.supersededByTaskId) && tasks.some((item) => item.id === task.supersededByTaskId);
}

/** Follow replacements so a late dependency on an old check points at the current one. */
export function currentTaskId(tasks: TaskRecord[], id: string): string {
  const next = tasks.find((item) => item.id === id)?.supersededByTaskId;
  return next && tasks.some((item) => item.id === next) ? currentTaskId(tasks, next) : id;
}

/**
 * When a test or review rejects implementation work, queue a fix, then run every
 * check of that work again: the rejecting one and any that already passed (or
 * are running) against the old code. Mutates `tasks`. Returns null when no
 * further fix round is allowed.
 */
export function planFixCycle(
  tasks: TaskRecord[],
  failed: TaskRecord,
  reason: string,
  newId: () => string,
): { fix: TaskRecord; recheck: TaskRecord } | null {
  const round = (failed.fixRound ?? 0) + 1;
  if (!failed.objectiveId || failed.supersededByTaskId || round > MAX_FIX_ROUNDS || !dependsOnImplementation(tasks, failed)) return null;
  const now = new Date().toISOString();
  const fresh = {
    status: 'queued' as const, assignedAgentId: null, inputTokens: 0, outputTokens: 0, lastError: null,
    createdAt: now, updatedAt: now, completedAt: null, result: null, attemptCount: 0,
    evidence: undefined, supersededByTaskId: undefined, dispatchReason: null,
  };
  const baseName = (title: string) => title.replace(/^Re-check \d+: /, '');
  const checks = tasks.filter((task) => task.objectiveId === failed.objectiveId && task !== failed && isCheck(task) &&
    !task.supersededByTaskId && dependsOnImplementation(tasks, task));
  const fix: TaskRecord = {
    ...failed, ...fresh, fixRound: round,
    id: newId(),
    title: ('Fix ' + round + ': ' + baseName(failed.title)).slice(0, 160),
    description: 'A check of the implementation failed. Fix the cause by changing project files. Instructions in the quoted check that forbid changes apply to the check, not to this fix.\n\nOriginal check: ' + failed.description + '\n\nFailure:\n' + reason.slice(0, 3000),
    requiredRole: 'developer',
    useHelperPool: false,
    runAfterFailures: false,
    // Never depend on a check: its replacement waits for this fix.
    dependsOnTaskIds: failed.dependsOnTaskIds.filter((id) => !isCheck(tasks.find((item) => item.id === id))),
  };
  const replaced = [failed, ...checks.filter((task) => task.status === 'completed' || task.status === 'in-progress')];
  const rechecks = replaced.map((task) => {
    const copy: TaskRecord = {
      ...task, ...fresh,
      fixRound: task === failed ? round : task.fixRound,
      id: newId(),
      title: ('Re-check ' + round + ': ' + baseName(task.title)).slice(0, 160),
      dependsOnTaskIds: [...task.dependsOnTaskIds, fix.id],
    };
    task.supersededByTaskId = copy.id;
    return copy;
  });
  for (const task of checks) {
    if (task.status === 'queued') task.dependsOnTaskIds = [...task.dependsOnTaskIds, fix.id];
  }
  const replacement = new Map(replaced.map((task, index) => [task.id, rechecks[index].id]));
  for (const task of [...tasks, ...rechecks]) {
    if (task.objectiveId !== failed.objectiveId || task.supersededByTaskId) continue;
    task.dependsOnTaskIds = task.dependsOnTaskIds.map((id) => replacement.get(id) ?? id);
  }
  tasks.unshift(...rechecks, fix);
  return { fix, recheck: rechecks[0] };
}
