import React, { useState } from 'react';
import { Pencil, Plus, RefreshCw, Trash2 } from 'lucide-react';
import {
  formatTimestamp,
  formatTokens,
  sortCredentialsByPriority,
} from '../../shared/logic';
import {
  PROVIDER_CATALOG,
  type DashboardSnapshot,
  type ProviderCredential,
  type ProviderKind,
} from '../../shared/types';
import { api } from '../../lib/api';
import {
  Button,
  CliSnippet,
  EmptyState,
  Field,
  inputClass,
  Modal,
  Panel,
  SectionHeading,
  Select,
  StatusLabel,
} from '../ui/Primitives';

interface IntelligenceViewProps {
  snapshot: DashboardSnapshot;
  onSnapshot: (snapshot: DashboardSnapshot) => void;
}

export const IntelligenceView: React.FC<IntelligenceViewProps> = ({ snapshot, onSnapshot }) => {
  const [addOpen, setAddOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<ProviderCredential | null>(null);
  const [verifyingId, setVerifyingId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Add form state
  const [provider, setProvider] = useState<ProviderKind>('openai-compatible');
  const [name, setName] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [baseUrl, setBaseUrl] = useState(
    PROVIDER_CATALOG.find((p) => p.kind === 'openai-compatible')?.defaultBaseUrl ?? '',
  );
  const [priority, setPriority] = useState(10);
  const [verifyNow, setVerifyNow] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Edit form state
  const [editName, setEditName] = useState('');
  const [editPriority, setEditPriority] = useState(10);
  const [editBaseUrl, setEditBaseUrl] = useState('');
  const [editNewKey, setEditNewKey] = useState('');
  const [editError, setEditError] = useState<string | null>(null);

  const sorted = sortCredentialsByPriority(snapshot.credentials);
  const selectedMeta = PROVIDER_CATALOG.find((p) => p.kind === provider);

  const usageByCred = new Map<string, { tokens: number; requests: number; errors: number }>();
  for (const row of snapshot.usage) {
    const prev = usageByCred.get(row.credentialId) ?? { tokens: 0, requests: 0, errors: 0 };
    prev.tokens += row.totalTokens;
    prev.requests += 1;
    if (row.status !== 'ok') prev.errors += 1;
    usageByCred.set(row.credentialId, prev);
  }

  const resetAddForm = () => {
    setName('');
    setApiKey('');
    setProvider('openai-compatible');
    setBaseUrl(PROVIDER_CATALOG.find((p) => p.kind === 'openai-compatible')?.defaultBaseUrl ?? '');
    setPriority(10);
    setVerifyNow(true);
    setFormError(null);
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!name.trim()) {
      setFormError('Credential name is required.');
      return;
    }
    if (!apiKey.trim()) {
      setFormError('API key is required.');
      return;
    }
    if (selectedMeta?.requiresBaseUrl && !baseUrl.trim()) {
      setFormError('This provider requires a base URL.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await api.createCredential({
        provider,
        name: name.trim(),
        apiKey: apiKey.trim(),
        baseUrl: baseUrl.trim(),
        priority,
        verifyNow,
      });
      onSnapshot(res.snapshot);
      setAddOpen(false);
      resetAddForm();
      if (res.verification && !res.verification.ok) {
        setFeedback({ kind: 'err', text: `Saved, but verification failed: ${res.verification.error}` });
      } else if (res.verification?.ok) {
        setFeedback({
          kind: 'ok',
          text: `Connected "${res.credential.name}" in ${res.verification.latencyMs}ms (${res.verification.modelsAdded} new models).`,
        });
      } else {
        setFeedback({ kind: 'ok', text: `Saved "${res.credential.name}" to encrypted vault.` });
      }
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to create credential.');
    } finally {
      setSubmitting(false);
    }
  };

  const openEdit = (cred: ProviderCredential) => {
    setEditTarget(cred);
    setEditName(cred.name);
    setEditPriority(cred.priority);
    setEditBaseUrl(cred.baseUrl);
    setEditNewKey('');
    setEditError(null);
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTarget) return;
    setEditError(null);
    try {
      const res = await api.updateCredential(editTarget.id, {
        name: editName.trim(),
        priority: editPriority,
        baseUrl: editBaseUrl.trim(),
        ...(editNewKey.trim() ? { apiKey: editNewKey.trim() } : {}),
      });
      onSnapshot(res.snapshot);
      setEditTarget(null);
      setFeedback({ kind: 'ok', text: `Updated credential "${res.credential.name}".` });
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'Failed to update credential.');
    }
  };

  const handleVerify = async (cred: ProviderCredential) => {
    setVerifyingId(cred.id);
    setFeedback(null);
    try {
      const res = await api.verifyCredential(cred.id);
      onSnapshot(res.snapshot);
      setFeedback(
        res.ok
          ? {
              kind: 'ok',
              text: `Verified "${cred.name}" in ${res.latencyMs}ms (${res.modelsReturned} models returned, ${res.modelsAdded} new).`,
            }
          : { kind: 'err', text: `Verification failed for "${cred.name}": ${res.error}` },
      );
    } catch (err) {
      setFeedback({ kind: 'err', text: err instanceof Error ? err.message : 'Verification error.' });
    } finally {
      setVerifyingId(null);
    }
  };

  const handleToggleEnabled = async (cred: ProviderCredential) => {
    try {
      const res = await api.updateCredential(cred.id, { enabled: !cred.enabled });
      onSnapshot(res.snapshot);
    } catch (err) {
      setFeedback({ kind: 'err', text: err instanceof Error ? err.message : 'Update failed.' });
    }
  };

  const handleDelete = async (cred: ProviderCredential) => {
    if (snapshot.settings.security.requireConfirmOnDelete) {
      // Inline non-blocking safeguard: double-click confirmation handled via modal below
      setDeleteTarget(cred);
      return;
    }
    try {
      const res = await api.deleteCredential(cred.id);
      onSnapshot(res.snapshot);
      setFeedback({ kind: 'ok', text: `Deleted credential "${cred.name}".` });
    } catch (err) {
      setFeedback({ kind: 'err', text: err instanceof Error ? err.message : 'Delete failed.' });
    }
  };

  const [deleteTarget, setDeleteTarget] = useState<ProviderCredential | null>(null);

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      const res = await api.deleteCredential(deleteTarget.id);
      onSnapshot(res.snapshot);
      setFeedback({ kind: 'ok', text: `Deleted credential "${deleteTarget.name}".` });
      setDeleteTarget(null);
    } catch (err) {
      setFeedback({ kind: 'err', text: err instanceof Error ? err.message : 'Delete failed.' });
    }
  };

  return (
    <div className="space-y-6">
      <SectionHeading
        title="Intelligence"
        description="Store multiple encrypted credentials per provider here or through the CLI."
        action={
          <Button variant="primary" size="sm" onClick={() => setAddOpen(true)}>
            <Plus className="w-4 h-4" />
            Add credential
          </Button>
        }
      />

      <CliSnippet
        label="Or in terminal"
        command='agentic cred add --provider openai-compatible --name "primary" --key-env OPENAI_API_KEY'
      />

      {feedback && (
        <div
          className={`px-4 py-2.5 rounded-md border text-xs ${
            feedback.kind === 'ok'
              ? 'bg-canvas border-border-strong text-ink-primary'
              : 'bg-[#2A1417] border-[#59242B] text-[#FCA5A5]'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {sorted.length === 0 ? (
        <EmptyState
          title="No API credentials configured"
          description="Connect Google Gemini, OpenAI-compatible APIs, Groq, OpenRouter, NVIDIA NIM, Cloudflare AI, or a custom endpoint to discover models and power autonomous tasks."
          action={
            <Button variant="primary" size="sm" onClick={() => setAddOpen(true)}>
              <Plus className="w-4 h-4" />
              Add first credential
            </Button>
          }
        />
      ) : (
        <Panel className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-border-subtle text-xs text-ink-muted">
                  <th className="py-2.5 px-4 font-medium">Name / Key</th>
                  <th className="py-2.5 px-4 font-medium">Provider</th>
                  <th className="py-2.5 px-4 font-medium text-right">Priority</th>
                  <th className="py-2.5 px-4 font-medium">Status</th>
                  <th className="py-2.5 px-4 font-medium">Last success</th>
                  <th className="py-2.5 px-4 font-medium text-right">Usage</th>
                  <th className="py-2.5 px-4 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-subtle text-xs">
                {sorted.map((cred) => {
                  const usage = usageByCred.get(cred.id);
                  return (
                    <tr key={cred.id} className="hover:bg-panel-hover align-top">
                      <td className="py-3 px-4">
                        <div className="font-medium text-ink-primary">{cred.name}</div>
                        <div className="font-mono text-[11px] text-ink-muted mt-0.5">{cred.maskedKey}</div>
                        {cred.lastError && (
                          <div className="text-[11px] text-[#FCA5A5] mt-1 max-w-sm break-words">
                            {cred.lastError}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 text-ink-secondary">
                        <div>{PROVIDER_CATALOG.find((p) => p.kind === cred.provider)?.label ?? cred.provider}</div>
                        <div className="font-mono text-[11px] text-ink-muted truncate max-w-[200px]">
                          {cred.baseUrl}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-ink-primary">
                        {cred.priority}
                      </td>
                      <td className="py-3 px-4">
                        <StatusLabel
                          label={cred.status}
                          tone={
                            cred.status === 'connected'
                              ? 'green'
                              : cred.status === 'rate-limited'
                                ? 'amber'
                                : cred.status === 'error'
                                  ? 'red'
                                  : 'neutral'
                          }
                        />
                      </td>
                      <td className="py-3 px-4 text-ink-secondary font-mono text-[11px]">
                        {formatTimestamp(cred.lastSuccessAt, snapshot.settings.dashboard.relativeTimestamps)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums">
                        <div className="text-ink-primary">{formatTokens(usage?.tokens ?? 0)} tok</div>
                        <div className="text-[11px] text-ink-muted">
                          {cred.requestCount} req · {cred.failedRequests} err · {cred.rateLimitHits} 429
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        <div className="flex items-center justify-end gap-1.5">
                          <Button
                            variant="ghost"
                            size="sm"
                            aria-label={`Verify ${cred.name}`}
                            onClick={() => handleVerify(cred)}
                            disabled={verifyingId === cred.id}
                          >
                            <RefreshCw className={`w-3.5 h-3.5 ${verifyingId === cred.id ? 'animate-spin' : ''}`} />
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            aria-label={`Edit ${cred.name}`}
                            onClick={() => openEdit(cred)}
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </Button>
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => handleToggleEnabled(cred)}
                          >
                            {cred.enabled ? 'Disable' : 'Enable'}
                          </Button>
                          <Button
                            variant="danger"
                            size="sm"
                            aria-label={`Delete ${cred.name}`}
                            onClick={() => handleDelete(cred)}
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

      {/* Supported provider catalog overview */}
      <div className="space-y-3">
        <h3 className="text-sm font-semibold text-ink-primary">Supported provider adapters</h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {PROVIDER_CATALOG.map((meta) => {
            const count = snapshot.credentials.filter((c) => c.provider === meta.kind).length;
            return (
              <div key={meta.kind} className="p-4 bg-panel border border-border-subtle rounded-md space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-medium text-ink-primary">{meta.label}</span>
                  <span className="text-[11px] font-mono tabular-nums text-ink-muted">
                    {count} {count === 1 ? 'key' : 'keys'}
                  </span>
                </div>
                <p className="text-xs text-ink-secondary leading-relaxed">{meta.notes}</p>
                <div className="text-[11px] text-ink-muted pt-1">
                  Model discovery: {meta.supportsDiscovery ? 'Supported' : 'Manual entry'}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Add credential modal */}
      <Modal
        open={addOpen}
        title="Add provider credential"
        description="API keys are encrypted in the local server vault and permanently masked after submission."
        onClose={() => {
          setAddOpen(false);
          resetAddForm();
        }}
      >
        <form onSubmit={handleCreate} className="space-y-4">
          <Field label="Provider" htmlFor="cred-provider">
            <Select
              id="cred-provider"
              value={provider}
              onChange={(next) => {
                setProvider(next as ProviderKind);
                setBaseUrl(PROVIDER_CATALOG.find((p) => p.kind === next)?.defaultBaseUrl ?? '');
              }}
              options={PROVIDER_CATALOG.map((p) => ({ value: p.kind, label: p.label }))}
            />
          </Field>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="sm:col-span-2">
              <Field label="Credential name" htmlFor="cred-name">
                <input
                  id="cred-name"
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Team primary key"
                  className={inputClass}
                />
              </Field>
            </div>
            <Field label="Priority" htmlFor="cred-priority" hint="Lower runs first">
              <input
                id="cred-priority"
                type="number"
                min={1}
                max={1000}
                value={priority}
                onChange={(e) => setPriority(Number(e.target.value) || 10)}
                className={`${inputClass} font-mono tabular-nums`}
              />
            </Field>
          </div>
          <Field label="API key" htmlFor="cred-key">
            <input
              id="cred-key"
              type="password"
              autoComplete="off"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder="Paste API key"
              className={`${inputClass} font-mono`}
            />
          </Field>
          <Field
            label={selectedMeta?.requiresBaseUrl ? 'Base URL (required)' : 'Custom base URL (optional)'}
            htmlFor="cred-url"
            hint={selectedMeta?.notes}
          >
            <input
              id="cred-url"
              type="url"
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              placeholder="https://api.example.com/v1"
              className={`${inputClass} font-mono`}
            />
          </Field>
          <label className="flex items-center gap-2 text-xs text-ink-secondary cursor-pointer">
            <input
              type="checkbox"
              checked={verifyNow}
              onChange={(e) => setVerifyNow(e.target.checked)}
              className="accent-accent"
            />
            Verify connection and discover available models immediately
          </label>
          {formError && (
            <div className="text-xs text-[#FCA5A5] bg-[#2A1417] border border-[#59242B] rounded-md px-3 py-2">
              {formError}
            </div>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" size="sm" onClick={() => setAddOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" size="sm" disabled={submitting}>
              {submitting ? 'Saving...' : 'Save credential'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Edit credential modal */}
      <Modal
        open={Boolean(editTarget)}
        title={`Edit ${editTarget?.name ?? 'credential'}`}
        onClose={() => setEditTarget(null)}
      >
        <form onSubmit={handleSaveEdit} className="space-y-4">
          <Field label="Credential name" htmlFor="edit-cred-name">
            <input
              id="edit-cred-name"
              type="text"
              value={editName}
              onChange={(e) => setEditName(e.target.value)}
              className={inputClass}
            />
          </Field>
          <Field label="Priority" htmlFor="edit-cred-priority">
            <input
              id="edit-cred-priority"
              type="number"
              min={1}
              max={1000}
              value={editPriority}
              onChange={(e) => setEditPriority(Number(e.target.value) || 10)}
              className={`${inputClass} font-mono tabular-nums`}
            />
          </Field>
          <Field label="Base URL" htmlFor="edit-cred-url">
            <input
              id="edit-cred-url"
              type="url"
              value={editBaseUrl}
              onChange={(e) => setEditBaseUrl(e.target.value)}
              className={`${inputClass} font-mono`}
            />
          </Field>
          <Field
            label="Replace API key (leave blank to keep existing)"
            htmlFor="edit-cred-key"
          >
            <input
              id="edit-cred-key"
              type="password"
              autoComplete="off"
              value={editNewKey}
              onChange={(e) => setEditNewKey(e.target.value)}
              placeholder={editTarget?.maskedKey}
              className={`${inputClass} font-mono`}
            />
          </Field>
          {editError && (
            <div className="text-xs text-[#FCA5A5] bg-[#2A1417] border border-[#59242B] rounded-md px-3 py-2">
              {editError}
            </div>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" size="sm" onClick={() => setEditTarget(null)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" size="sm">
              Save changes
            </Button>
          </div>
        </form>
      </Modal>

      {/* Confirm delete modal */}
      <Modal
        open={Boolean(deleteTarget)}
        title="Delete credential"
        description={`Removing "${deleteTarget?.name ?? ''}" permanently deletes its secret from the local vault and removes linked model entries.`}
        onClose={() => setDeleteTarget(null)}
        widthClass="max-w-md"
      >
        <div className="flex justify-end gap-2">
          <Button variant="ghost" size="sm" onClick={() => setDeleteTarget(null)}>
            Cancel
          </Button>
          <Button variant="danger" size="sm" onClick={confirmDelete}>
            Delete credential
          </Button>
        </div>
      </Modal>
    </div>
  );
};
