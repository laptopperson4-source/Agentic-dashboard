import React, { useState } from 'react';
import { Plus, RefreshCw, Trash2 } from 'lucide-react';
import { formatTokens, sortModelsByPriority } from '../../shared/logic';
import {
  ALL_AGENT_ROLES,
  ALL_CAPABILITIES,
  PROVIDER_CATALOG,
  type AgentRole,
  type DashboardSnapshot,
  type ModelCapability,
  type ModelRecord,
  type NavSection,
} from '../../shared/types';
import { api } from '../../lib/api';
import { getModelRoleIncompatibility, isModelEligibleForRole } from '../../shared/model-role-eligibility';
import {
  Button,
  EmptyState,
  Field,
  inputClass,
  Modal,
  Panel,
  SectionHeading,
  Select,
  StatusLabel,
} from '../ui/Primitives';
import { isModelEligibleForRole } from '../../../server/model-routing';

interface ModelsViewProps {
  snapshot: DashboardSnapshot;
  onSnapshot: (snapshot: DashboardSnapshot) => void;
  onNavigate: (section: NavSection) => void;
}

export const ModelsView: React.FC<ModelsViewProps> = ({ snapshot, onSnapshot, onNavigate }) => {
  const [addOpen, setAddOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<ModelRecord | null>(null);
  const [discovering, setDiscovering] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [search, setSearch] = useState('');

  // Add custom model state
  const [credentialId, setCredentialId] = useState(snapshot.credentials[0]?.id ?? '');
  const [modelId, setModelId] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [priority, setPriority] = useState(10);
  const [contextWindow, setContextWindow] = useState('');
  const [capabilities, setCapabilities] = useState<ModelCapability[]>([]);
  const [preferredRoles, setPreferredRoles] = useState<AgentRole[]>([]);
  const [fallbackModelId, setFallbackModelId] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  // Edit model state
  const [editPriority, setEditPriority] = useState(10);
  const [editFallback, setEditFallback] = useState('');
  const [editCaps, setEditCaps] = useState<ModelCapability[]>([]);
  const [editRoles, setEditRoles] = useState<AgentRole[]>([]);
  const [editAssignedRole, setEditAssignedRole] = useState<ModelRecord['assignedRole']>('helper');
  const [replacementRole, setReplacementRole] = useState<ModelRecord['assignedRole']>(null);
  const [replacementModelId, setReplacementModelId] = useState('');
  const [assigningReplacement, setAssigningReplacement] = useState(false);

  const usageByModel = new Map<string, { tokens: number; requests: number; errors: number }>();
  for (const row of snapshot.usage) {
    const prev = usageByModel.get(row.modelId) ?? { tokens: 0, requests: 0, errors: 0 };
    prev.tokens += row.totalTokens;
    prev.requests += 1;
    if (row.status !== 'ok') prev.errors += 1;
    usageByModel.set(row.modelId, prev);
  }

  const filtered = sortModelsByPriority(snapshot.models).filter((m) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return `${m.displayName} ${m.modelId} ${m.provider}`.toLowerCase().includes(q);
  });

  const handleDiscoverAll = async () => {
    if (snapshot.credentials.length === 0) return;
    setDiscovering(true);
    setFeedback(null);
    let totalAdded = 0;
    let failed = 0;
    for (const cred of snapshot.credentials.filter((c) => c.enabled)) {
      try {
        const res = await api.verifyCredential(cred.id);
        onSnapshot(res.snapshot);
        if (res.ok) totalAdded += res.modelsAdded;
        else failed += 1;
      } catch {
        failed += 1;
      }
    }
    setDiscovering(false);
    setFeedback(`Discovery finished: ${totalAdded} new model(s) added${failed > 0 ? `, ${failed} credential(s) failed` : ''}.`);
  };

  const toggleItem = <T extends string>(list: T[], item: T, setter: (next: T[]) => void) => {
    setter(list.includes(item) ? list.filter((x) => x !== item) : [...list, item]);
  };

  const handleCreateCustom = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const cred = snapshot.credentials.find((c) => c.id === credentialId);
    if (!cred) {
      setFormError('Select a connected credential first.');
      return;
    }
    if (!modelId.trim()) {
      setFormError('Model ID is required.');
      return;
    }
    try {
      const res = await api.createModel({
        modelId: modelId.trim(),
        displayName: displayName.trim() || modelId.trim(),
        provider: cred.provider,
        credentialId: cred.id,
        capabilities,
        preferredRoles,
        priority,
        contextWindow: contextWindow.trim() ? Number(contextWindow) || null : null,
        fallbackModelId: fallbackModelId || null,
      });
      onSnapshot(res.snapshot);
      setAddOpen(false);
      setModelId('');
      setDisplayName('');
      setCapabilities([]);
      setPreferredRoles([]);
      setFallbackModelId('');
      setContextWindow('');
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Could not add model.');
    }
  };

  const openEdit = (model: ModelRecord) => {
    setEditTarget(model);
    setEditPriority(model.priority);
    setEditFallback(model.fallbackModelId ?? '');
    setEditCaps(model.capabilities);
    setEditRoles(model.preferredRoles);
    setEditAssignedRole(model.assignedRole);
    setReplacementRole(null);
    setReplacementModelId('');
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTarget) return;
    if (editAssignedRole) {
      const incompatibility = getModelRoleIncompatibility({ modelId: editTarget.modelId, capabilities: editCaps }, editAssignedRole);
      if (incompatibility) {
        const alternatives = snapshot.models.filter((candidate) =>
          candidate.id !== editTarget.id && candidate.enabled && candidate.available &&
          isModelEligibleForRole(candidate, editAssignedRole),
        );
        setReplacementRole(editAssignedRole);
        setReplacementModelId(alternatives[0]?.id ?? '');
        return;
      }
    }
    try {
      const res = await api.updateModel(editTarget.id, {
        priority: editPriority,
        fallbackModelId: editFallback || null,
        capabilities: editCaps,
        preferredRoles: editRoles,
        assignedRole: editAssignedRole,
      });
      onSnapshot(res.snapshot);
      setEditTarget(null);
      setReplacementRole(null);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Update failed.');
    }
  };

  const handleAssignReplacement = async () => {
    if (!editTarget || !replacementRole || !replacementModelId) return;
    setAssigningReplacement(true);
    try {
      const source = await api.updateModel(editTarget.id, {
        priority: editPriority,
        fallbackModelId: editFallback || null,
        capabilities: editCaps,
        preferredRoles: editRoles,
        assignedRole: null,
      });
      const replacement = await api.updateModel(replacementModelId, { assignedRole: replacementRole });
      onSnapshot(replacement.snapshot ?? source.snapshot);
      setEditTarget(null);
      setReplacementRole(null);
      setFeedback(`${replacementRole} role assigned to ${replacement.model.displayName}; ${editTarget.displayName} remains available for its supported task type.`);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Could not assign a compatible replacement model.');
    } finally {
      setAssigningReplacement(false);
    }
  };

  const handleToggleEnabled = async (model: ModelRecord) => {
    try {
      const res = await api.updateModel(model.id, { enabled: !model.enabled });
      onSnapshot(res.snapshot);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Update failed.');
    }
  };

  const handleDelete = async (model: ModelRecord) => {
    try {
      const res = await api.deleteModel(model.id);
      onSnapshot(res.snapshot);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Delete failed.');
    }
  };

  return (
    <div className="space-y-6">
      <SectionHeading
        title="Model registry"
        description="Discovered and custom models across stored credentials. Capabilities combine provider metadata with inferred model-family classifications; inferred values are labelled separately."
        action={
          <>
            <Button
              variant="secondary"
              size="sm"
              onClick={handleDiscoverAll}
              disabled={discovering || snapshot.credentials.length === 0}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${discovering ? 'animate-spin' : ''}`} />
              Discover models
            </Button>
            <Button
              variant="primary"
              size="sm"
              onClick={() => {
                setCredentialId(snapshot.credentials[0]?.id ?? '');
                setAddOpen(true);
              }}
              disabled={snapshot.credentials.length === 0}
            >
              <Plus className="w-4 h-4" />
              Add custom model
            </Button>
          </>
        }
      />

      {feedback && (
        <div className="px-4 py-2.5 bg-canvas border border-border-strong rounded-md text-xs text-ink-primary">
          {feedback}
        </div>
      )}

      {snapshot.models.length > 0 && (
        <div className="max-w-sm">
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter by model name, ID, or provider..."
            className={inputClass}
          />
        </div>
      )}

      {snapshot.credentials.length === 0 ? (
        <EmptyState
          title="Connect a provider credential first"
          description="Models are bound to real provider credentials. Add a credential in Intelligence before discovering or registering models."
          action={
            <Button variant="primary" size="sm" onClick={() => onNavigate('intelligence')}>
              Go to Intelligence
            </Button>
          }
        />
      ) : filtered.length === 0 ? (
        <EmptyState
          title="No models registered"
          description="Run model discovery against your enabled credentials or add a custom model ID manually."
          action={
            <Button variant="primary" size="sm" onClick={() => { setCredentialId(snapshot.credentials[0]?.id ?? ''); setAddOpen(true); }}>
              <Plus className="w-4 h-4" />
              Add custom model
            </Button>
          }
        />
      ) : (
        <Panel className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-border-subtle text-xs text-ink-muted">
                  <th className="py-2.5 px-4 font-medium">Model</th>
                  <th className="py-2.5 px-4 font-medium">Provider</th>
                  <th className="py-2.5 px-4 font-medium">Capabilities</th>
                  <th className="py-2.5 px-4 font-medium">Assigned role / Fallback</th>
                  <th className="py-2.5 px-4 font-medium text-right">Priority</th>
                  <th className="py-2.5 px-4 font-medium">Health</th>
                  <th className="py-2.5 px-4 font-medium text-right">Usage</th>
                  <th className="py-2.5 px-4 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-subtle text-xs">
                {filtered.map((model) => {
                  const usage = usageByModel.get(model.modelId);
                  const fallback = model.fallbackModelId
                    ? snapshot.models.find((m) => m.id === model.fallbackModelId)?.displayName
                    : null;
                  return (
                    <tr key={model.id} className="hover:bg-panel-hover align-top">
                      <td className="py-3 px-4">
                        <div className="font-medium text-ink-primary">{model.displayName}</div>
                        <div className="font-mono text-[11px] text-ink-muted">
                          {model.modelId}
                          {model.contextWindow ? ` · ${formatTokens(model.contextWindow)} ctx` : ''}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-ink-secondary">
                        {PROVIDER_CATALOG.find((p) => p.kind === model.provider)?.label ?? model.provider}
                      </td>
                      <td className="py-3 px-4 text-ink-secondary max-w-xs">
                        {model.capabilities.length > 0
                          ? model.capabilities
                              .map((c) => ALL_CAPABILITIES.find((x) => x.id === c)?.label ?? c)
                              .join(' · ')
                          : 'Not reported'}
                        <div className="text-[11px] text-ink-muted mt-0.5">{model.capabilitiesSource}</div>
                      </td>
                      <td className="py-3 px-4 text-ink-secondary">
                        <div className="font-medium text-ink-primary">{model.assignedRole ? (model.assignedRole === 'helper' ? 'Helper' : ALL_AGENT_ROLES.find((r) => r.id === model.assignedRole)?.label ?? model.assignedRole) : 'Unassigned'}</div>
                        <div className="text-[11px] text-ink-muted mt-0.5">{model.preferredRoles.length ? `Preferences: ${model.preferredRoles.join(', ')}` : 'No role preferences'}</div>
                        {fallback && (
                          <div className="text-[11px] text-ink-muted mt-0.5">
                            Fallback: {fallback}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-ink-primary">
                        {model.priority}
                      </td>
                      <td className="py-3 px-4">
                        <StatusLabel
                          label={model.enabled ? model.healthStatus : 'disabled'}
                          tone={
                            !model.enabled
                              ? 'neutral'
                              : model.healthStatus === 'healthy'
                                ? 'green'
                                : model.healthStatus === 'degraded'
                                  ? 'amber'
                                  : model.healthStatus === 'unreachable'
                                    ? 'red'
                                    : 'neutral'
                          }
                        />
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums">
                        <div className="text-ink-primary">{formatTokens(usage?.tokens ?? 0)}</div>
                        <div className="text-[11px] text-ink-muted">{usage?.requests ?? 0} req</div>
                      </td>
                      <td className="py-3 px-4">
                        <div className="flex items-center justify-end gap-1.5">
                          <Button variant="ghost" size="sm" onClick={() => openEdit(model)}>
                            Configure
                          </Button>
                          <Button variant="secondary" size="sm" onClick={() => handleToggleEnabled(model)}>
                            {model.enabled ? 'Disable' : 'Enable'}
                          </Button>
                          <Button
                            variant="danger"
                            size="sm"
                            aria-label={`Remove ${model.displayName}`}
                            onClick={() => handleDelete(model)}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </Button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Panel>
      )}

      {/* Add custom model modal */}
      <Modal
        open={addOpen}
        title="Add custom model"
        description="Register a model ID manually when a provider endpoint does not expose automatic discovery."
        onClose={() => setAddOpen(false)}
      >
        <form onSubmit={handleCreateCustom} className="space-y-4">
          <Field label="Credential" htmlFor="mdl-cred">
            <Select
              id="mdl-cred"
              value={credentialId}
              onChange={setCredentialId}
              options={snapshot.credentials.map((c) => ({
                value: c.id,
                label: `${c.name} (${c.provider})`,
              }))}
            />
          </Field>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Field label="Model ID" htmlFor="mdl-id">
              <input
                id="mdl-id"
                type="text"
                value={modelId}
                onChange={(e) => setModelId(e.target.value)}
                placeholder="exact-provider-model-id"
                className={`${inputClass} font-mono`}
              />
            </Field>
            <Field label="Display name" htmlFor="mdl-name">
              <input
                id="mdl-name"
                type="text"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Optional friendly label"
                className={inputClass}
              />
            </Field>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Field label="Priority" htmlFor="mdl-priority">
              <input
                id="mdl-priority"
                type="number"
                min={1}
                max={1000}
                value={priority}
                onChange={(e) => setPriority(Number(e.target.value) || 10)}
                className={`${inputClass} font-mono tabular-nums`}
              />
            </Field>
            <Field label="Context window (optional)" htmlFor="mdl-ctx">
              <input
                id="mdl-ctx"
                type="number"
                min={1}
                value={contextWindow}
                onChange={(e) => setContextWindow(e.target.value)}
                placeholder="e.g. 128000"
                className={`${inputClass} font-mono tabular-nums`}
              />
            </Field>
          </div>
          <Field label="Declared capabilities (leave unchecked if unknown)">
            <div className="grid grid-cols-2 gap-2 pt-1">
              {ALL_CAPABILITIES.map((cap) => (
                <label key={cap.id} className="flex items-center gap-2 text-xs text-ink-secondary cursor-pointer">
                  <input
                    type="checkbox"
                    checked={capabilities.includes(cap.id)}
                    onChange={() => toggleItem(capabilities, cap.id, setCapabilities)}
                    className="accent-accent"
                  />
                  {cap.label}
                </label>
              ))}
            </div>
          </Field>
          <Field label="Preferred roles">
            <div className="grid grid-cols-3 gap-2 pt-1">
              {ALL_AGENT_ROLES.map((role) => (
                <label key={role.id} className="flex items-center gap-2 text-xs text-ink-secondary cursor-pointer">
                  <input
                    type="checkbox"
                    checked={preferredRoles.includes(role.id)}
                    onChange={() => toggleItem(preferredRoles, role.id, setPreferredRoles)}
                    className="accent-accent"
                  />
                  {role.label}
                </label>
              ))}
            </div>
          </Field>
          {formError && (
            <div className="text-xs text-[#FCA5A5] bg-[#2A1417] border border-[#59242B] rounded-md px-3 py-2">
              {formError}
            </div>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" size="sm" onClick={() => setAddOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" size="sm">
              Add model
            </Button>
          </div>
        </form>
      </Modal>

      {/* Configure existing model */}
      <Modal
        open={Boolean(editTarget)}
        title={`Configure ${editTarget?.displayName ?? 'model'}`}
        onClose={() => setEditTarget(null)}
      >
        <form onSubmit={handleSaveEdit} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Field label="Priority" htmlFor="edit-mdl-priority">
              <input
                id="edit-mdl-priority"
                type="number"
                min={1}
                max={1000}
                value={editPriority}
                onChange={(e) => setEditPriority(Number(e.target.value) || 10)}
                className={`${inputClass} font-mono tabular-nums`}
              />
            </Field>
            <Field label="Fallback model" htmlFor="edit-mdl-fallback">
              <Select
                id="edit-mdl-fallback"
                value={editFallback}
                onChange={setEditFallback}
                options={[
                  { value: '', label: 'None' },
                  ...snapshot.models
                    .filter((m) => m.id !== editTarget?.id)
                    .map((m) => ({
                      value: m.id,
                      label: `${m.displayName} (${m.provider})`,
                    })),
                ]}
              />
            </Field>
          </div>
          <Field label="Capabilities override">
            <div className="grid grid-cols-2 gap-2 pt-1">
              {ALL_CAPABILITIES.map((cap) => (
                <label key={cap.id} className="flex items-center gap-2 text-xs text-ink-secondary cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editCaps.includes(cap.id)}
                    onChange={() => toggleItem(editCaps, cap.id, setEditCaps)}
                    className="accent-accent"
                  />
                  {cap.label}
                </label>
              ))}
            </div>
          </Field>
          <Field label="Exclusive agent role (occupied roles swap assignments)">
            <Select value={editAssignedRole ?? 'unassigned'} onChange={(value) => setEditAssignedRole(value === 'unassigned' ? null : value as ModelRecord['assignedRole'])} options={[
              ...(editTarget && isModelEligibleForRole(editTarget, 'developer') ? ALL_AGENT_ROLES : []).map((role) => { const owner = snapshot.models.find((candidate) => candidate.id !== editTarget?.id && candidate.assignedRole === role.id); return { value: role.id, label: owner ? `${role.label} — swap with ${owner.displayName}` : role.label }; }),
              ...(editTarget && isModelEligibleForRole(editTarget, 'developer') ? [{ value: 'helper', label: 'Helper (shared role)' }] : []),
              { value: 'unassigned', label: 'Unassigned (general fallback)' },
            ]} />
          </Field>
          {replacementRole && (
            <div className="rounded-md border border-border-strong bg-canvas p-3 space-y-3">
              <div>
                <p className="text-sm font-medium text-ink-primary">Choose a compatible model for {ALL_AGENT_ROLES.find((role) => role.id === replacementRole)?.label ?? 'Helper'}</p>
                <p className="text-xs text-ink-muted mt-1">{getModelRoleIncompatibility({ modelId: editTarget?.modelId ?? '', capabilities: editCaps }, replacementRole)} The current model will remain in the registry but will not occupy an agent role.</p>
              </div>
              <Field label="Replacement model" htmlFor="replacement-model">
                <Select
                  id="replacement-model"
                  value={replacementModelId}
                  onChange={setReplacementModelId}
                  options={snapshot.models.filter((candidate) =>
                    candidate.id !== editTarget?.id && candidate.enabled && candidate.available &&
                    isModelEligibleForRole(candidate, replacementRole),
                  ).map((candidate) => ({
                    value: candidate.id,
                    label: `${candidate.displayName} · ${candidate.provider}${candidate.assignedRole && candidate.assignedRole !== 'helper' ? ` · currently ${candidate.assignedRole}` : ''}`,
                  }))}
                />
              </Field>
              {!snapshot.models.some((candidate) => candidate.id !== editTarget?.id && candidate.enabled && candidate.available && isModelEligibleForRole(candidate, replacementRole)) && (
                <p className="text-xs text-amber-300">No enabled, available chat model is currently eligible. Discover or enable another model first.</p>
              )}
              <div className="flex justify-end gap-2">
                <Button variant="ghost" size="sm" onClick={() => setReplacementRole(null)}>Back</Button>
                <Button type="button" variant="primary" size="sm" disabled={!replacementModelId || assigningReplacement} onClick={() => void handleAssignReplacement()}>
                  {assigningReplacement ? 'Assigning…' : 'Assign role to selected model'}
                </Button>
              </div>
            </div>
          )}
          <Field label="Preferred agent roles (legacy routing hints)">
            <div className="grid grid-cols-3 gap-2 pt-1">
              {ALL_AGENT_ROLES.map((role) => (
                <label key={role.id} className="flex items-center gap-2 text-xs text-ink-secondary cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editRoles.includes(role.id)}
                    onChange={() => toggleItem(editRoles, role.id, setEditRoles)}
                    className="accent-accent"
                  />
                  {role.label}
                </label>
              ))}
            </div>
          </Field>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" size="sm" onClick={() => setEditTarget(null)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" size="sm">
              Save configuration
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
