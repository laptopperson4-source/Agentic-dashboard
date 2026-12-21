import React, { useEffect, useState } from 'react';
import { RotateCcw, ShieldCheck } from 'lucide-react';
import type { AgentApprovalMode, AppSettings, DashboardSnapshot } from '../../shared/types';
import { normalizeSafetyPermissions } from '../../shared/logic';
import { api } from '../../lib/api';
import { Button, CliSnippet, Field, inputClass, Panel, SectionHeading, Select, StatusLabel, Toggle } from '../ui/Primitives';

interface SettingsViewProps {
  snapshot: DashboardSnapshot;
  onSnapshot: (snapshot: DashboardSnapshot) => void;
  onOpenSetup: () => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({ snapshot, onSnapshot, onOpenSetup }) => {
  const [draft, setDraft] = useState<AppSettings>(snapshot.settings);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    setDraft(snapshot.settings);
  }, [snapshot.settings]);

  const handleSave = async () => {
    setSaving(true);
    setNotice(null);
    try {
      const res = await api.updateSettings(draft);
      onSnapshot(res.snapshot);
      setNotice({ kind: 'ok', text: 'Settings persisted to local runtime store.' });
    } catch (err) {
      setNotice({ kind: 'err', text: err instanceof Error ? err.message : 'Failed to save settings.' });
    } finally {
      setSaving(false);
    }
  };

  const handleReopenSetup = async () => {
    try {
      const next = await api.resetOnboarding();
      onSnapshot(next);
      onOpenSetup();
    } catch (err) {
      setNotice({ kind: 'err', text: err instanceof Error ? err.message : 'Could not open setup.' });
    }
  };

  return (
    <div className="space-y-6 max-w-4xl">
      <SectionHeading
        title="Runtime & dashboard settings"
        description="Configure Agentic Systems preferences, concurrency ceilings, security posture, project permissions, startup behaviour, and logging."
        action={
          <>
            <Button variant="secondary" size="sm" onClick={handleReopenSetup}>
              <RotateCcw className="w-3.5 h-3.5" />
              Re-open setup
            </Button>
            <Button variant="primary" size="sm" onClick={handleSave} disabled={saving}>
              {saving ? 'Saving...' : 'Save changes'}
            </Button>
          </>
        }
      />

      {notice && (
        <div
          className={`px-4 py-2.5 rounded-md border text-xs ${
            notice.kind === 'ok'
              ? 'bg-canvas border-border-strong text-ink-primary'
              : 'bg-[#2A1417] border-[#59242B] text-[#FCA5A5]'
          }`}
        >
          {notice.text}
        </div>
      )}

      {/* General */}
      <Panel className="p-5 space-y-4">
        <h3 className="text-sm font-semibold text-ink-primary">General preferences</h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Field label="Workspace name" htmlFor="set-ws">
            <input
              id="set-ws"
              type="text"
              value={draft.workspaceName}
              onChange={(e) => setDraft((d) => ({ ...d, workspaceName: e.target.value }))}
              className={inputClass}
            />
          </Field>
          <Field
            label="Target local dashboard port"
            htmlFor="set-port"
            hint={`Active server currently bound to ${snapshot.environment.boundHost}:${snapshot.environment.boundPort}.`}
          >
            <input
              id="set-port"
              type="number"
              min={1024}
              max={65535}
              value={draft.defaultLocalPort}
              onChange={(e) => setDraft((d) => ({ ...d, defaultLocalPort: Number(e.target.value) || 7331 }))}
              className={`${inputClass} font-mono tabular-nums`}
            />
          </Field>
        </div>
        <Field label="Project root path" htmlFor="set-root">
          <input
            id="set-root"
            type="text"
            value={draft.projectRootPath}
            onChange={(e) => setDraft((d) => ({ ...d, projectRootPath: e.target.value }))}
            className={`${inputClass} font-mono`}
          />
        </Field>
        <CliSnippet label="Full CLI" command="npm run agentic -- help" />
      </Panel>

      {/* Workforce limits & Runtime configuration */}
      <Panel className="p-5 space-y-4">
        <h3 className="text-sm font-semibold text-ink-primary">Workforce limits & runtime configuration</h3>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <Field label="Max concurrent agents" htmlFor="set-max-agents">
            <input
              id="set-max-agents"
              type="number"
              min={1}
              max={256}
              value={draft.runtime.maxConcurrentAgents}
              onChange={(e) =>
                setDraft((d) => ({
                  ...d,
                  runtime: { ...d.runtime, maxConcurrentAgents: Math.max(1, Number(e.target.value) || 1) },
                }))
              }
              className={`${inputClass} font-mono tabular-nums`}
            />
          </Field>
          <Field label="Max instances per model" htmlFor="set-max-model">
            <input
              id="set-max-model"
              type="number"
              min={1}
              max={128}
              value={draft.runtime.maxInstancesPerModel}
              onChange={(e) =>
                setDraft((d) => ({
                  ...d,
                  runtime: { ...d.runtime, maxInstancesPerModel: Math.max(1, Number(e.target.value) || 1) },
                }))
              }
              className={`${inputClass} font-mono tabular-nums`}
            />
          </Field>
          <Field label="Request timeout (sec)" htmlFor="set-timeout">
            <input
              id="set-timeout"
              type="number"
              min={5}
              max={600}
              value={draft.runtime.requestTimeoutSeconds}
              onChange={(e) =>
                setDraft((d) => ({
                  ...d,
                  runtime: { ...d.runtime, requestTimeoutSeconds: Math.max(5, Number(e.target.value) || 60) },
                }))
              }
              className={`${inputClass} font-mono tabular-nums`}
            />
          </Field>
        </div>
        <div className="divide-y divide-border-subtle border-t border-border-subtle pt-1">
          <Toggle
            label="Automatic agent spawning"
            checked={draft.runtime.autoSpawn}
            onChange={(autoSpawn) => setDraft((d) => ({ ...d, runtime: { ...d.runtime, autoSpawn } }))}
          />
          <Toggle
            label="Automatic role switching"
            checked={draft.runtime.autoRoleSwitch}
            onChange={(autoRoleSwitch) => setDraft((d) => ({ ...d, runtime: { ...d.runtime, autoRoleSwitch } }))}
          />
          <Toggle
            label="Persistent task recovery"
            checked={draft.runtime.persistentRecovery}
            onChange={(persistentRecovery) =>
              setDraft((d) => ({ ...d, runtime: { ...d.runtime, persistentRecovery } }))
            }
          />
          <Toggle
            label="Idle agent retirement"
            checked={draft.runtime.idleRetirement}
            onChange={(idleRetirement) => setDraft((d) => ({ ...d, runtime: { ...d.runtime, idleRetirement } }))}
          />
        </div>
      </Panel>

      {/* Security & Credential storage */}
      <Panel className="p-5 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-sm font-semibold text-ink-primary">Security & credential storage</h3>
          <StatusLabel label={snapshot.environment.credentialStorageBackend} tone="green" />
        </div>
        <div className="flex items-start gap-2.5 px-3.5 py-2.5 bg-canvas border border-border-subtle rounded-md text-xs text-ink-secondary">
          <ShieldCheck className="w-4 h-4 text-accent-hover shrink-0 mt-0.5" />
          <span>{snapshot.environment.credentialStorageLabel}</span>
        </div>
        <div className="divide-y divide-border-subtle">
          <Toggle
            label="Bind localhost only by default"
            description="Applies to local CLI runtime launches (http://localhost:7331)."
            checked={draft.security.bindLocalhostOnly}
            onChange={(bindLocalhostOnly) => setDraft((d) => ({ ...d, security: { ...d.security, bindLocalhostOnly } }))}
          />
          <Toggle
            label="Require confirmation before deleting credentials"
            checked={draft.security.requireConfirmOnDelete}
            onChange={(requireConfirmOnDelete) =>
              setDraft((d) => ({ ...d, security: { ...d.security, requireConfirmOnDelete } }))
            }
          />
          <Toggle
            label="Allow custom loopback provider endpoints"
            description="Permit http://localhost or 127.0.0.1 URLs for local model servers (e.g. Ollama / vLLM). Private RFC1918 and cloud metadata IPs remain blocked."
            checked={draft.security.allowCustomLoopbackEndpoints}
            onChange={(allowCustomLoopbackEndpoints) =>
              setDraft((d) => ({ ...d, security: { ...d.security, allowCustomLoopbackEndpoints } }))
            }
          />
        </div>
      </Panel>

      {/* Project permissions */}
      <Panel className="p-5 space-y-4">
        <h3 className="text-sm font-semibold text-ink-primary">Project permissions & safety</h3>
        <Field label="Agent approval policy" htmlFor="set-approval-mode">
          <Select
            id="set-approval-mode"
            value={draft.projectPermissions.approvalMode}
            onChange={(next) =>
              setDraft((d) => ({
                ...d,
                projectPermissions: normalizeSafetyPermissions(d.projectPermissions, {
                  approvalMode: next as AgentApprovalMode,
                }),
              }))
            }
            options={[
              {
                value: 'always',
                label: 'Always require user approval',
                description: 'Ask before reads, writes, installs, and commands.',
              },
              {
                value: 'destructive-only',
                label: 'Only require approval for destructive work',
                description: 'Allow read-only inspection; prompt for writes and commands.',
              },
              {
                value: 'autonomous',
                label: 'Run destructive commands without approval',
                description: 'Execute permitted writes, installs, and commands autonomously.',
              },
            ]}
          />
        </Field>
        <div className="divide-y divide-border-subtle border-t border-border-subtle pt-1">
          <Toggle
            label="Run destructive commands without approval"
            description="Execute file writes, dependency installs, and build commands without waiting for user confirmation."
            checked={draft.projectPermissions.allowDestructiveWithoutApproval}
            onChange={(allowDestructiveWithoutApproval) =>
              setDraft((d) => ({
                ...d,
                projectPermissions: normalizeSafetyPermissions(d.projectPermissions, {
                  allowDestructiveWithoutApproval,
                }),
              }))
            }
          />
          <Toggle
            label="Allow file reads"
            checked={draft.projectPermissions.allowFileReads}
            onChange={(allowFileReads) =>
              setDraft((d) => ({ ...d, projectPermissions: { ...d.projectPermissions, allowFileReads } }))
            }
          />
          <Toggle
            label="Allow file writes"
            checked={draft.projectPermissions.allowFileWrites}
            onChange={(allowFileWrites) =>
              setDraft((d) => ({ ...d, projectPermissions: { ...d.projectPermissions, allowFileWrites } }))
            }
          />
          <Toggle
            label="Allow command execution"
            checked={draft.projectPermissions.allowCommandExecution}
            onChange={(allowCommandExecution) =>
              setDraft((d) => ({ ...d, projectPermissions: { ...d.projectPermissions, allowCommandExecution } }))
            }
          />
          <Toggle
            label="Allow dependency installation"
            checked={draft.projectPermissions.allowDependencyInstall}
            onChange={(allowDependencyInstall) =>
              setDraft((d) => ({ ...d, projectPermissions: { ...d.projectPermissions, allowDependencyInstall } }))
            }
          />
          <Toggle
            label="Allow Git operations"
            checked={draft.projectPermissions.allowGitOperations}
            onChange={(allowGitOperations) =>
              setDraft((d) => ({ ...d, projectPermissions: { ...d.projectPermissions, allowGitOperations } }))
            }
          />
        </div>
      </Panel>

      {/* Startup behaviour (explicit honest Windows status) */}
      <Panel className="p-5 space-y-3">
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-sm font-semibold text-ink-primary">Startup behaviour</h3>
          <StatusLabel
            label={
              snapshot.settings.startup.windowsStartupConfigured
                ? 'Windows startup configured'
                : 'Windows startup not configured'
            }
            tone={snapshot.settings.startup.windowsStartupConfigured ? 'green' : 'amber'}
          />
        </div>
        <div className="px-3.5 py-2.5 bg-canvas border border-border-subtle rounded-md text-xs text-ink-secondary leading-relaxed">
          {snapshot.environment.windowsStartupSupported
            ? 'Windows host detected. Startup integration must be explicitly registered by the Agentic CLI installer.'
            : `Current host platform is "${snapshot.environment.platform}". Windows automatic startup integration is not configured on this runtime, so the controller will not automatically survive computer restarts until installed on Windows.`}
        </div>
        <div className="divide-y divide-border-subtle">
          <Toggle
            label="Enable automatic startup with Windows"
            description="Records your preference for the Windows Agentic installer; does not claim persistence until OS registration succeeds."
            checked={draft.startup.startWithWindows}
            onChange={(startWithWindows) => setDraft((d) => ({ ...d, startup: { ...d.startup, startWithWindows } }))}
          />
          <Toggle
            label="Automatically open dashboard in default browser"
            checked={draft.startup.autoOpenBrowser}
            onChange={(autoOpenBrowser) => setDraft((d) => ({ ...d, startup: { ...d.startup, autoOpenBrowser } }))}
          />
          <Toggle
            label="Resume persisted tasks on launch"
            checked={draft.startup.resumeTasksOnLaunch}
            onChange={(resumeTasksOnLaunch) =>
              setDraft((d) => ({ ...d, startup: { ...d.startup, resumeTasksOnLaunch } }))
            }
          />
        </div>
      </Panel>

      {/* Logging, Dashboard & Updates */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <Panel className="p-5 space-y-4">
          <h3 className="text-sm font-semibold text-ink-primary">Logging</h3>
          <Field label="Log level" htmlFor="set-log-level">
            <Select
              id="set-log-level"
              value={draft.logging.level}
              onChange={(next) =>
                setDraft((d) => ({
                  ...d,
                  logging: { ...d.logging, level: next as AppSettings['logging']['level'] },
                }))
              }
              options={[
                { value: 'error', label: 'Error' },
                { value: 'warn', label: 'Warning' },
                { value: 'info', label: 'Info' },
                { value: 'debug', label: 'Debug' },
              ]}
            />
          </Field>
          <Field label="Retention days" htmlFor="set-log-days">
            <input
              id="set-log-days"
              type="number"
              min={1}
              max={365}
              value={draft.logging.retainDays}
              onChange={(e) =>
                setDraft((d) => ({
                  ...d,
                  logging: { ...d.logging, retainDays: Math.max(1, Number(e.target.value) || 30) },
                }))
              }
              className={`${inputClass} font-mono tabular-nums`}
            />
          </Field>
          <Toggle
            label="Include provider metadata"
            checked={draft.logging.includeProviderMetadata}
            onChange={(includeProviderMetadata) =>
              setDraft((d) => ({ ...d, logging: { ...d.logging, includeProviderMetadata } }))
            }
          />
        </Panel>

        <Panel className="p-5 space-y-4">
          <h3 className="text-sm font-semibold text-ink-primary">Dashboard & updates</h3>
          <div className="divide-y divide-border-subtle">
            <Toggle
              label="Relative timestamps"
              checked={draft.dashboard.relativeTimestamps}
              onChange={(relativeTimestamps) =>
                setDraft((d) => ({ ...d, dashboard: { ...d.dashboard, relativeTimestamps } }))
              }
            />
            <Toggle
              label="Compact table density"
              checked={draft.dashboard.compactDensity}
              onChange={(compactDensity) =>
                setDraft((d) => ({ ...d, dashboard: { ...d.dashboard, compactDensity } }))
              }
            />
            <Toggle
              label="Pause stream when tab hidden"
              checked={draft.dashboard.pauseLiveStreamWhenHidden}
              onChange={(pauseLiveStreamWhenHidden) =>
                setDraft((d) => ({ ...d, dashboard: { ...d.dashboard, pauseLiveStreamWhenHidden } }))
              }
            />
          </div>
          <div className="pt-2 border-t border-border-subtle space-y-2 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-ink-secondary">CLI version</span>
              <span className="font-mono text-ink-primary">{snapshot.environment.cliVersion}</span>
            </div>
            <div className="flex items-center justify-between gap-4">
              <span className="text-ink-secondary">Update channel</span>
              <div className="w-28">
                <Select
                  ariaLabel="Update channel"
                  size="sm"
                  value={draft.updates.channel}
                  onChange={(next) =>
                    setDraft((d) => ({
                      ...d,
                      updates: { ...d.updates, channel: next as 'stable' | 'beta' },
                    }))
                  }
                  options={[
                    { value: 'stable', label: 'Stable' },
                    { value: 'beta', label: 'Beta' },
                  ]}
                />
              </div>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-ink-secondary">Persistence file</span>
              <span className="font-mono text-[11px] text-ink-muted">{snapshot.environment.persistencePath}</span>
            </div>
          </div>
        </Panel>
      </div>
    </div>
  );
};
