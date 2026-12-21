import React, { useState } from 'react';
import { ArrowLeft, ArrowRight, RefreshCw, Trash2 } from 'lucide-react';
import {
  ALL_CAPABILITIES,
  PROVIDER_CATALOG,
  type DashboardSnapshot,
  type ProviderKind,
  type RuntimeSettings,
} from '../shared/types';
import { AgenticWordmark } from './AgenticWordmark';
import { Button, Field, inputClass, Select, StatusLabel, Toggle } from './ui/Primitives';
import { api } from '../lib/api';

interface SetupWizardProps {
  snapshot: DashboardSnapshot;
  onSnapshot: (snapshot: DashboardSnapshot) => void;
  onComplete: () => void;
}

const TOTAL_STEPS = 5;

export const SetupWizard: React.FC<SetupWizardProps> = ({ snapshot, onSnapshot, onComplete }) => {
  const [step, setStep] = useState(1);

  // Step 2: add provider credential form
  const [provider, setProvider] = useState<ProviderKind>('openai-compatible');
  const [credName, setCredName] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [baseUrl, setBaseUrl] = useState(
    PROVIDER_CATALOG.find((p) => p.kind === 'openai-compatible')?.defaultBaseUrl ?? '',
  );
  const [submittingCred, setSubmittingCred] = useState(false);
  const [credError, setCredError] = useState<string | null>(null);
  const [credNotice, setCredNotice] = useState<string | null>(null);
  const [verifyingId, setVerifyingId] = useState<string | null>(null);

  // Step 4: runtime defaults
  const [runtime, setRuntime] = useState<RuntimeSettings>({
    maxConcurrentAgents: snapshot.settings.runtime.maxConcurrentAgents,
    maxInstancesPerModel: snapshot.settings.runtime.maxInstancesPerModel,
    autoSpawn: snapshot.settings.runtime.autoSpawn,
    autoRoleSwitch: snapshot.settings.runtime.autoRoleSwitch,
    persistentRecovery: snapshot.settings.runtime.persistentRecovery,
    idleRetirement: snapshot.settings.runtime.idleRetirement,
    idleTimeoutMinutes: snapshot.settings.runtime.idleTimeoutMinutes,
    requestTimeoutSeconds: snapshot.settings.runtime.requestTimeoutSeconds,
    retryMaxAttempts: snapshot.settings.runtime.retryMaxAttempts,
  });

  const [completing, setCompleting] = useState(false);
  const [completeError, setCompleteError] = useState<string | null>(null);

  const selectedMeta = PROVIDER_CATALOG.find((p) => p.kind === provider);

  const handleProviderChange = (next: ProviderKind) => {
    setProvider(next);
    const meta = PROVIDER_CATALOG.find((p) => p.kind === next);
    setBaseUrl(meta?.defaultBaseUrl ?? '');
    setCredError(null);
  };

  const handleAddCredential = async (e: React.FormEvent) => {
    e.preventDefault();
    setCredError(null);
    setCredNotice(null);
    if (!credName.trim()) {
      setCredError('Enter a name for this credential.');
      return;
    }
    if (!apiKey.trim()) {
      setCredError('Enter an API key.');
      return;
    }
    if (selectedMeta?.requiresBaseUrl && !baseUrl.trim()) {
      setCredError('This provider requires an explicit API base URL.');
      return;
    }
    setSubmittingCred(true);
    try {
      const res = await api.createCredential({
        provider,
        name: credName.trim(),
        apiKey: apiKey.trim(),
        baseUrl: baseUrl.trim(),
        verifyNow: true,
      });
      onSnapshot(res.snapshot);
      setCredName('');
      setApiKey('');
      if (res.verification?.ok) {
        setCredNotice(
          `Connected in ${res.verification.latencyMs}ms · ${res.verification.modelsAdded} new model(s) discovered.`,
        );
      } else {
        setCredNotice(
          `Saved securely, verification failed: ${res.verification?.error ?? 'Unreachable endpoint.'}`,
        );
      }
    } catch (err) {
      setCredError(err instanceof Error ? err.message : 'Failed to save credential.');
    } finally {
      setSubmittingCred(false);
    }
  };

  const handleVerify = async (id: string) => {
    setVerifyingId(id);
    setCredError(null);
    setCredNotice(null);
    try {
      const res = await api.verifyCredential(id);
      onSnapshot(res.snapshot);
      if (res.ok) {
        setCredNotice(`Verified in ${res.latencyMs}ms (${res.modelsReturned} models returned).`);
      } else {
        setCredError(res.error ?? 'Verification failed.');
      }
    } catch (err) {
      setCredError(err instanceof Error ? err.message : 'Verification failed.');
    } finally {
      setVerifyingId(null);
    }
  };

  const handleDeleteCred = async (id: string) => {
    try {
      const res = await api.deleteCredential(id);
      onSnapshot(res.snapshot);
    } catch (err) {
      setCredError(err instanceof Error ? err.message : 'Delete failed.');
    }
  };

  const handleToggleModel = async (id: string, enabled: boolean) => {
    try {
      const res = await api.updateModel(id, { enabled });
      onSnapshot(res.snapshot);
    } catch {
      // handled cleanly by server state
    }
  };

  const handleFinish = async () => {
    setCompleting(true);
    setCompleteError(null);
    try {
      const updated = await api.completeOnboarding(runtime);
      onSnapshot(updated);
      onComplete();
    } catch (err) {
      setCompleteError(err instanceof Error ? err.message : 'Could not complete setup.');
    } finally {
      setCompleting(false);
    }
  };

  const enabledModelsCount = snapshot.models.filter((m) => m.enabled).length;
  const connectedCount = snapshot.credentials.filter((c) => c.status === 'connected').length;
  const progressFraction = step / TOTAL_STEPS;

  return (
    <div className="min-h-screen bg-canvas text-ink-primary flex flex-col justify-between">
      {/* Hairline progress rail at very top edge */}
      <div className="w-full h-[2px] bg-border-subtle">
        <div
          className="h-full bg-ink-primary transition-transform duration-300 origin-left"
          style={{ transform: `scaleX(${progressFraction})` }}
        />
      </div>

      {/* Centered editorial setup canvas */}
      <main className="flex-1 flex flex-col justify-center px-6 py-12">
        <div className={`w-full mx-auto ${step === 1 ? 'max-w-xl text-center' : 'max-w-xl'}`}>
          {step === 1 && (
            <section className="flex flex-col items-center space-y-7">
              <AgenticWordmark size="lg" />
              <div className="space-y-3">
                <h1 className="text-3xl sm:text-4xl font-medium text-ink-primary text-balance leading-tight">
                  Your autonomous development workforce starts here.
                </h1>
                <p className="text-sm sm:text-base text-ink-secondary max-w-md mx-auto leading-relaxed">
                  Connect intelligence providers, choose available models, and set runtime limits.
                </p>
              </div>
              <Button variant="primary" onClick={() => setStep(2)}>
                Begin setup
                <ArrowRight className="w-4 h-4" />
              </Button>
            </section>
          )}

          {step === 2 && (
            <section className="space-y-7">
              <div className="space-y-2">
                <div className="text-xs font-mono tabular-nums text-ink-muted">01 / Intelligence</div>
                <h1 className="text-3xl font-medium text-ink-primary">Connect a provider</h1>
                <p className="text-sm text-ink-secondary">
                  Add credentials now or skip and configure them later.
                </p>
              </div>

              <form onSubmit={handleAddCredential} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <Field label="Provider" htmlFor="setup-provider">
                    <Select
                      id="setup-provider"
                      value={provider}
                      onChange={(next) => handleProviderChange(next as ProviderKind)}
                      options={PROVIDER_CATALOG.map((p) => ({ value: p.kind, label: p.label }))}
                    />
                  </Field>
                  <Field label="Credential name" htmlFor="setup-cred-name">
                    <input
                      id="setup-cred-name"
                      type="text"
                      value={credName}
                      onChange={(e) => setCredName(e.target.value)}
                      placeholder="Primary key"
                      className={inputClass}
                    />
                  </Field>
                </div>

                <Field label="API key" htmlFor="setup-api-key">
                  <input
                    id="setup-api-key"
                    type="password"
                    autoComplete="off"
                    value={apiKey}
                    onChange={(e) => setApiKey(e.target.value)}
                    placeholder="Paste API key"
                    className={`${inputClass} font-mono`}
                  />
                </Field>

                <Field
                  label={selectedMeta?.requiresBaseUrl ? 'API base URL (required)' : 'Custom base URL (optional)'}
                  htmlFor="setup-base-url"
                >
                  <input
                    id="setup-base-url"
                    type="url"
                    value={baseUrl}
                    onChange={(e) => setBaseUrl(e.target.value)}
                    placeholder="https://api.example.com/v1"
                    className={`${inputClass} font-mono`}
                  />
                </Field>

                {credError && (
                  <p className="text-xs text-[#FCA5A5]">{credError}</p>
                )}
                {credNotice && (
                  <p className="text-xs text-ink-secondary">{credNotice}</p>
                )}

                <div className="flex items-center justify-between gap-4 pt-1">
                  <span className="text-[11px] text-ink-muted">
                    Encrypted in local vault and masked permanently.
                  </span>
                  <Button type="submit" variant="secondary" size="sm" disabled={submittingCred}>
                    {submittingCred ? 'Verifying...' : 'Save & verify'}
                  </Button>
                </div>
              </form>

              {snapshot.credentials.length > 0 && (
                <div className="divide-y divide-border-subtle border-t border-border-subtle pt-2">
                  {snapshot.credentials.map((cred) => (
                    <div key={cred.id} className="py-3 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-sm text-ink-primary truncate">{cred.name}</div>
                        <div className="text-xs text-ink-muted font-mono">
                          {cred.provider} · {cred.maskedKey}
                        </div>
                      </div>
                      <div className="flex items-center gap-3 shrink-0">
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
                        <button
                          type="button"
                          aria-label={`Verify ${cred.name}`}
                          onClick={() => handleVerify(cred.id)}
                          disabled={verifyingId === cred.id}
                          className="text-ink-muted hover:text-ink-primary cursor-pointer"
                        >
                          <RefreshCw className={`w-3.5 h-3.5 ${verifyingId === cred.id ? 'animate-spin' : ''}`} />
                        </button>
                        <button
                          type="button"
                          aria-label={`Remove ${cred.name}`}
                          onClick={() => handleDeleteCred(cred.id)}
                          className="text-ink-muted hover:text-[#F87171] cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

          {step === 3 && (
            <section className="space-y-7">
              <div className="space-y-2">
                <div className="text-xs font-mono tabular-nums text-ink-muted">02 / Models</div>
                <h1 className="text-3xl font-medium text-ink-primary">Available models</h1>
                <p className="text-sm text-ink-secondary">
                  Toggle which discovered models Agentic may schedule. Capabilities are never fabricated.
                </p>
              </div>

              {snapshot.models.length === 0 ? (
                <div className="py-10 border-y border-border-subtle space-y-2">
                  <p className="text-sm text-ink-primary">No models discovered yet.</p>
                  <p className="text-xs text-ink-secondary">
                    Verify a provider credential in the previous step, or add custom models later.
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-border-subtle border-y border-border-subtle max-h-[340px] overflow-y-auto">
                  {snapshot.models.map((model) => (
                    <label
                      key={model.id}
                      className="py-3 flex items-center justify-between gap-4 cursor-pointer hover:bg-panel/40 px-1"
                    >
                      <div className="min-w-0">
                        <div className="text-sm text-ink-primary truncate">{model.displayName}</div>
                        <div className="text-xs text-ink-muted truncate">
                          {model.provider}
                          {' · '}
                          {model.capabilities.length > 0
                            ? model.capabilities
                                .map((c) => ALL_CAPABILITIES.find((x) => x.id === c)?.label ?? c)
                                .join(', ')
                            : 'Capabilities not reported'}
                        </div>
                      </div>
                      <input
                        type="checkbox"
                        aria-label={`Enable ${model.displayName}`}
                        checked={model.enabled}
                        onChange={(e) => handleToggleModel(model.id, e.target.checked)}
                        className="accent-accent w-4 h-4 shrink-0 cursor-pointer"
                      />
                    </label>
                  ))}
                </div>
              )}
            </section>
          )}

          {step === 4 && (
            <section className="space-y-7">
              <div className="space-y-2">
                <div className="text-xs font-mono tabular-nums text-ink-muted">03 / Runtime</div>
                <h1 className="text-3xl font-medium text-ink-primary">Workforce limits</h1>
                <p className="text-sm text-ink-secondary">
                  Adjust initial concurrency and autonomous lifecycle defaults.
                </p>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <Field label="Max concurrent agents" htmlFor="runtime-max-agents">
                  <input
                    id="runtime-max-agents"
                    type="number"
                    min={1}
                    max={256}
                    value={runtime.maxConcurrentAgents}
                    onChange={(e) =>
                      setRuntime((r) => ({ ...r, maxConcurrentAgents: Math.max(1, Number(e.target.value) || 1) }))
                    }
                    className={`${inputClass} font-mono tabular-nums`}
                  />
                </Field>
                <Field label="Max instances per model" htmlFor="runtime-max-per-model">
                  <input
                    id="runtime-max-per-model"
                    type="number"
                    min={1}
                    max={128}
                    value={runtime.maxInstancesPerModel}
                    onChange={(e) =>
                      setRuntime((r) => ({ ...r, maxInstancesPerModel: Math.max(1, Number(e.target.value) || 1) }))
                    }
                    className={`${inputClass} font-mono tabular-nums`}
                  />
                </Field>
              </div>

              <div className="divide-y divide-border-subtle border-y border-border-subtle">
                <Toggle
                  label="Automatic agent spawning"
                  checked={runtime.autoSpawn}
                  onChange={(autoSpawn) => setRuntime((r) => ({ ...r, autoSpawn }))}
                />
                <Toggle
                  label="Automatic role switching"
                  checked={runtime.autoRoleSwitch}
                  onChange={(autoRoleSwitch) => setRuntime((r) => ({ ...r, autoRoleSwitch }))}
                />
                <Toggle
                  label="Persistent task recovery"
                  checked={runtime.persistentRecovery}
                  onChange={(persistentRecovery) => setRuntime((r) => ({ ...r, persistentRecovery }))}
                />
                <Toggle
                  label="Idle agent retirement"
                  checked={runtime.idleRetirement}
                  onChange={(idleRetirement) => setRuntime((r) => ({ ...r, idleRetirement }))}
                />
              </div>
            </section>
          )}

          {step === 5 && (
            <section className="space-y-7">
              <div className="space-y-2">
                <div className="text-xs font-mono tabular-nums text-ink-muted">04 / Ready</div>
                <h1 className="text-3xl font-medium text-ink-primary">Setup complete</h1>
                <p className="text-sm text-ink-secondary">
                  You can modify any of these settings at any time.
                </p>
              </div>

              <div className="divide-y divide-border-subtle border-y border-border-subtle text-sm">
                <div className="py-3 flex items-center justify-between">
                  <span className="text-ink-secondary">Providers</span>
                  <span className="font-mono tabular-nums text-ink-primary">
                    {connectedCount} connected / {snapshot.credentials.length} saved
                  </span>
                </div>
                <div className="py-3 flex items-center justify-between">
                  <span className="text-ink-secondary">Models</span>
                  <span className="font-mono tabular-nums text-ink-primary">
                    {enabledModelsCount} enabled
                  </span>
                </div>
                <div className="py-3 flex items-center justify-between">
                  <span className="text-ink-secondary">Concurrency ceiling</span>
                  <span className="font-mono tabular-nums text-ink-primary">
                    {runtime.maxConcurrentAgents} agents · {runtime.maxInstancesPerModel} per model
                  </span>
                </div>
                <div className="py-3 flex items-center justify-between gap-4">
                  <span className="text-ink-secondary">Automation</span>
                  <span className="text-ink-primary text-xs text-right">
                    {[
                      runtime.autoSpawn ? 'Auto-spawn' : null,
                      runtime.autoRoleSwitch ? 'Role switching' : null,
                      runtime.persistentRecovery ? 'Recovery' : null,
                      runtime.idleRetirement ? 'Idle retirement' : null,
                    ]
                      .filter(Boolean)
                      .join(' · ') || 'Manual'}
                  </span>
                </div>
              </div>

              {completeError && (
                <p className="text-xs text-[#FCA5A5]">{completeError}</p>
              )}
            </section>
          )}
        </div>
      </main>

      {/* Quiet bottom footer bar for steps 2–5 only */}
      {step > 1 && (
        <footer className="px-6 py-6">
          <div className="max-w-xl mx-auto flex items-center justify-between gap-4">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setStep((s) => Math.max(1, s - 1))}
            >
              <ArrowLeft className="w-4 h-4" />
              Back
            </Button>
            {step < TOTAL_STEPS ? (
              <Button
                variant="primary"
                size="sm"
                onClick={() => {
                  if (step === 2 && snapshot.credentials.length === 0) {
                    void handleFinish();
                  } else {
                    setStep((s) => Math.min(TOTAL_STEPS, s + 1));
                  }
                }}
                disabled={completing}
              >
                {step === 2 && snapshot.credentials.length === 0 ? 'Skip for now' : 'Continue'}
                <ArrowRight className="w-4 h-4" />
              </Button>
            ) : (
              <Button variant="primary" size="sm" onClick={handleFinish} disabled={completing}>
                {completing ? 'Launching...' : 'Enter Agentic'}
              </Button>
            )}
          </div>
        </footer>
      )}
    </div>
  );
};
