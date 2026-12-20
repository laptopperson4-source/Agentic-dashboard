import React, { useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Plus } from 'lucide-react';
import {
  buildUsageByBucket,
  evaluateSpendingAlerts,
  formatTimestamp,
  formatTokens,
  formatUsd,
} from '../../shared/logic';
import {
  PROVIDER_CATALOG,
  type DashboardSnapshot,
  type ProviderKind,
  type UsageRecord,
} from '../../shared/types';
import { api } from '../../lib/api';
import {
  Button,
  EmptyState,
  Field,
  inputClass,
  MetricTile,
  Modal,
  Panel,
  SectionHeading,
  Select,
  StatusLabel,
} from '../ui/Primitives';

interface UsageViewProps {
  snapshot: DashboardSnapshot;
  onSnapshot: (snapshot: DashboardSnapshot) => void;
}

type BreakdownLevel = 'provider' | 'credential' | 'model' | 'agent' | 'task';

interface AggRow {
  key: string;
  label: string;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  totalTokens: number;
  costUsd: number;
  hasUnpriced: boolean;
  requests: number;
  rateLimits: number;
  errors: number;
  reportedCount: number;
  estimatedCount: number;
}

export const UsageView: React.FC<UsageViewProps> = ({ snapshot, onSnapshot }) => {
  const [level, setLevel] = useState<BreakdownLevel>('provider');
  const [pricingModalOpen, setPricingModalOpen] = useState(false);
  const [limitsModalOpen, setLimitsModalOpen] = useState(false);

  // Pricing form (never invented)
  const [pProvider, setPProvider] = useState<ProviderKind>('openai-compatible');
  const [pModelId, setPModelId] = useState('');
  const [pInput, setPInput] = useState('');
  const [pOutput, setPOutput] = useState('');
  const [pCached, setPCached] = useState('');
  const [pSource, setPSource] = useState('');
  const [pError, setPError] = useState<string | null>(null);

  // Limits form
  const [dailyUsd, setDailyUsd] = useState(
    snapshot.settings.spendingLimits.dailyUsd !== null
      ? String(snapshot.settings.spendingLimits.dailyUsd)
      : '',
  );
  const [monthlyUsd, setMonthlyUsd] = useState(
    snapshot.settings.spendingLimits.monthlyUsd !== null
      ? String(snapshot.settings.spendingLimits.monthlyUsd)
      : '',
  );
  const [dailyTokens, setDailyTokens] = useState(
    snapshot.settings.spendingLimits.dailyTokens !== null
      ? String(snapshot.settings.spendingLimits.dailyTokens)
      : '',
  );
  const [alertPct, setAlertPct] = useState(String(snapshot.settings.spendingLimits.alertThresholdPercent));

  const totals = useMemo(() => {
    let input = 0;
    let output = 0;
    let cached = 0;
    let total = 0;
    let cost = 0;
    let unpriced = 0;
    let rateLimits = 0;
    let failed = 0;
    let reported = 0;
    let estimated = 0;
    for (const r of snapshot.usage) {
      input += r.inputTokens;
      output += r.outputTokens;
      cached += r.cachedTokens;
      total += r.totalTokens;
      if (r.costUsd === null) unpriced += 1;
      else cost += r.costUsd;
      if (r.status === 'rate-limited') rateLimits += 1;
      if (r.status === 'error') failed += 1;
      if (r.usageSource === 'provider-reported') reported += 1;
      else estimated += 1;
    }
    return {
      input,
      output,
      cached,
      total,
      cost,
      unpriced,
      rateLimits,
      failed,
      reported,
      estimated,
      requests: snapshot.usage.length,
    };
  }, [snapshot.usage]);

  const spending = useMemo(
    () => evaluateSpendingAlerts(snapshot.usage, snapshot.settings.spendingLimits),
    [snapshot.usage, snapshot.settings.spendingLimits],
  );

  const chartData = useMemo(() => buildUsageByBucket(snapshot.usage, 14), [snapshot.usage]);

  const aggregated = useMemo<AggRow[]>(() => {
    const map = new Map<string, AggRow>();
    const resolveKey = (r: UsageRecord): { key: string; label: string } => {
      switch (level) {
        case 'provider':
          return {
            key: r.provider,
            label: PROVIDER_CATALOG.find((p) => p.kind === r.provider)?.label ?? r.provider,
          };
        case 'credential': {
          const cred = snapshot.credentials.find((c) => c.id === r.credentialId);
          return { key: r.credentialId, label: cred ? `${cred.name} (${cred.maskedKey})` : r.credentialId };
        }
        case 'model':
          return { key: r.modelId, label: r.modelId };
        case 'agent': {
          if (!r.agentId) return { key: 'system', label: 'Runtime / Decomposition' };
          const agent = snapshot.agents.find((a) => a.id === r.agentId);
          return { key: r.agentId, label: agent ? agent.name : r.agentId };
        }
        case 'task': {
          if (!r.taskId) return { key: 'none', label: 'Unscoped / Objective call' };
          const task = snapshot.tasks.find((t) => t.id === r.taskId);
          return { key: r.taskId, label: task ? task.title : r.taskId };
        }
      }
    };
    for (const r of snapshot.usage) {
      const { key, label } = resolveKey(r);
      const row = map.get(key) ?? {
        key,
        label,
        inputTokens: 0,
        outputTokens: 0,
        cachedTokens: 0,
        totalTokens: 0,
        costUsd: 0,
        hasUnpriced: false,
        requests: 0,
        rateLimits: 0,
        errors: 0,
        reportedCount: 0,
        estimatedCount: 0,
      };
      row.inputTokens += r.inputTokens;
      row.outputTokens += r.outputTokens;
      row.cachedTokens += r.cachedTokens;
      row.totalTokens += r.totalTokens;
      if (r.costUsd === null) row.hasUnpriced = true;
      else row.costUsd += r.costUsd;
      row.requests += 1;
      if (r.status === 'rate-limited') row.rateLimits += 1;
      if (r.status === 'error') row.errors += 1;
      if (r.usageSource === 'provider-reported') row.reportedCount += 1;
      else row.estimatedCount += 1;
      map.set(key, row);
    }
    return Array.from(map.values()).sort((a, b) => b.totalTokens - a.totalTokens);
  }, [level, snapshot.usage, snapshot.credentials, snapshot.agents, snapshot.tasks]);

  const handleSavePricing = async (e: React.FormEvent) => {
    e.preventDefault();
    setPError(null);
    if (!pModelId.trim()) {
      setPError('Model ID is required.');
      return;
    }
    const inPrice = Number(pInput);
    const outPrice = Number(pOutput);
    if (Number.isNaN(inPrice) || inPrice < 0 || Number.isNaN(outPrice) || outPrice < 0) {
      setPError('Enter non-negative numeric pricing per 1M tokens.');
      return;
    }
    if (!pSource.trim()) {
      setPError('Enter a pricing source note (e.g. vendor pricing page date).');
      return;
    }
    try {
      const res = await api.upsertPricing({
        provider: pProvider,
        modelId: pModelId.trim(),
        inputPerMillionUsd: inPrice,
        outputPerMillionUsd: outPrice,
        cachedInputPerMillionUsd: pCached.trim() ? Number(pCached) : null,
        sourceNote: pSource.trim(),
      });
      onSnapshot(res.snapshot);
      setPricingModalOpen(false);
      setPModelId('');
      setPInput('');
      setPOutput('');
      setPCached('');
      setPSource('');
    } catch (err) {
      setPError(err instanceof Error ? err.message : 'Failed to save pricing.');
    }
  };

  const handleSaveLimits = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await api.updateSettings({
        spendingLimits: {
          dailyUsd: dailyUsd.trim() ? Number(dailyUsd) : null,
          monthlyUsd: monthlyUsd.trim() ? Number(monthlyUsd) : null,
          dailyTokens: dailyTokens.trim() ? Math.round(Number(dailyTokens)) : null,
          alertThresholdPercent: Math.max(1, Math.min(100, Number(alertPct) || 80)),
        },
      });
      onSnapshot(res.snapshot);
      setLimitsModalOpen(false);
    } catch {
      // handled cleanly
    }
  };

  return (
    <div className="space-y-6">
      <SectionHeading
        title="Usage & token accounting"
        description="Track provider-reported vs locally estimated usage across providers, credentials, models, agents, and tasks. Pricing is never invented."
        action={
          <>
            <Button variant="secondary" size="sm" onClick={() => setLimitsModalOpen(true)}>
              Spending limits
            </Button>
            <Button variant="primary" size="sm" onClick={() => setPricingModalOpen(true)}>
              <Plus className="w-4 h-4" />
              Add pricing version
            </Button>
          </>
        }
      />

      {spending.alerts.length > 0 && (
        <div className="space-y-1.5">
          {spending.alerts.map((alert) => (
            <div
              key={alert}
              className="px-4 py-2.5 bg-[#2B2112] border border-[#5C4118] rounded-md text-xs text-[#FCD34D]"
            >
              {alert}
            </div>
          ))}
        </div>
      )}

      {/* System totals */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <MetricTile label="Input tokens" value={formatTokens(totals.input)} />
        <MetricTile label="Output tokens" value={formatTokens(totals.output)} />
        <MetricTile label="Cached tokens" value={formatTokens(totals.cached)} />
        <MetricTile label="Total tokens" value={formatTokens(totals.total)} />
        <MetricTile
          label="Accounted cost"
          value={totals.requests > 0 && totals.unpriced === totals.requests ? 'Unpriced' : formatUsd(totals.cost)}
          subtext={totals.unpriced > 0 ? `${totals.unpriced} unpriced req` : 'From versioned pricing'}
        />
        <MetricTile
          label="Requests"
          value={totals.requests}
          subtext={`${totals.rateLimits} 429 · ${totals.failed} failed`}
        />
      </div>

      {/* Historical chart */}
      <Panel className="p-5 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-ink-primary">14-day token consumption</h3>
            <p className="text-xs text-ink-muted">
              Source breakdown: {totals.reported} provider-reported · {totals.estimated} locally estimated
            </p>
          </div>
          <div className="text-xs text-ink-secondary font-mono tabular-nums">
            Daily limit: {snapshot.settings.spendingLimits.dailyUsd !== null ? `$${snapshot.settings.spendingLimits.dailyUsd}` : 'Not set'}
            {' · '}
            Monthly: {snapshot.settings.spendingLimits.monthlyUsd !== null ? `$${snapshot.settings.spendingLimits.monthlyUsd}` : 'Not set'}
          </div>
        </div>
        <div className="h-64 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={chartData} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
              <CartesianGrid stroke="#282828" strokeDasharray="3 3" vertical={false} />
              <XAxis
                dataKey="date"
                stroke="#737373"
                tick={{ fontSize: 11, fill: '#737373' }}
                tickFormatter={(v: string) => v.slice(5)}
              />
              <YAxis
                stroke="#737373"
                tick={{ fontSize: 11, fill: '#737373' }}
                tickFormatter={(v: number) => formatTokens(v)}
                width={52}
              />
              <Tooltip
                contentStyle={{
                  backgroundColor: '#171717',
                  borderColor: '#363636',
                  borderRadius: '6px',
                  fontSize: '12px',
                  color: '#ECECEC',
                }}
              />
              <Area
                type="monotone"
                dataKey="inputTokens"
                name="Input tokens"
                stackId="1"
                stroke="#3B82F6"
                fill="rgba(59,130,246,0.22)"
                strokeWidth={1.5}
              />
              <Area
                type="monotone"
                dataKey="outputTokens"
                name="Output tokens"
                stackId="1"
                stroke="#93C5FD"
                fill="rgba(147,197,253,0.14)"
                strokeWidth={1.5}
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </Panel>

      {/* Multi-level breakdown */}
      <div className="space-y-3">
        <div className="flex items-center gap-1 flex-wrap">
          {(['provider', 'credential', 'model', 'agent', 'task'] as BreakdownLevel[]).map((item) => (
            <button
              key={item}
              type="button"
              onClick={() => setLevel(item)}
              className={`px-3 py-1.5 text-xs rounded-md border transition-colors capitalize cursor-pointer ${
                level === item
                  ? 'bg-accent/15 border-accent/60 text-ink-primary font-medium'
                  : 'bg-transparent border-border-subtle text-ink-secondary hover:text-ink-primary'
              }`}
            >
              By {item}
            </button>
          ))}
        </div>

        {aggregated.length === 0 ? (
          <EmptyState
            title="No usage recorded yet"
            description="Token accounting rows appear automatically as Agentic makes real calls against connected providers (for example objective decomposition or agent requests)."
          />
        ) : (
          <Panel className="overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-border-subtle text-xs text-ink-muted">
                    <th className="py-2.5 px-4 font-medium capitalize">{level}</th>
                    <th className="py-2.5 px-4 font-medium text-right">Input</th>
                    <th className="py-2.5 px-4 font-medium text-right">Output</th>
                    <th className="py-2.5 px-4 font-medium text-right">Cached</th>
                    <th className="py-2.5 px-4 font-medium text-right">Total</th>
                    <th className="py-2.5 px-4 font-medium text-right">Cost</th>
                    <th className="py-2.5 px-4 font-medium">Source</th>
                    <th className="py-2.5 px-4 font-medium text-right">Req / 429 / Err</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-subtle text-xs font-mono tabular-nums">
                  {aggregated.map((row) => (
                    <tr key={row.key} className="hover:bg-panel-hover">
                      <td className="py-2.5 px-4 font-sans text-ink-primary font-medium">{row.label}</td>
                      <td className="py-2.5 px-4 text-right text-ink-secondary">{formatTokens(row.inputTokens)}</td>
                      <td className="py-2.5 px-4 text-right text-ink-secondary">{formatTokens(row.outputTokens)}</td>
                      <td className="py-2.5 px-4 text-right text-ink-secondary">{formatTokens(row.cachedTokens)}</td>
                      <td className="py-2.5 px-4 text-right text-ink-primary">{formatTokens(row.totalTokens)}</td>
                      <td className="py-2.5 px-4 text-right text-ink-primary">
                        {row.hasUnpriced && row.costUsd === 0 ? 'Unpriced' : formatUsd(row.costUsd)}
                      </td>
                      <td className="py-2.5 px-4 font-sans text-ink-secondary">
                        {row.reportedCount > 0 && row.estimatedCount > 0
                          ? `Mixed (${row.reportedCount} rep / ${row.estimatedCount} est)`
                          : row.reportedCount > 0
                            ? 'Provider-reported'
                            : 'Locally estimated'}
                      </td>
                      <td className="py-2.5 px-4 text-right text-ink-secondary">
                        {row.requests} / {row.rateLimits} / {row.errors}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>
        )}
      </div>

      {/* Versioned pricing table */}
      <div className="space-y-3">
        <SectionHeading
          title="Versioned provider pricing"
          description="Only pricing explicitly entered by you is applied to cost calculations. Updating a model creates a new immutable version."
        />
        {snapshot.pricing.length === 0 ? (
          <div className="px-5 py-6 bg-panel border border-border-subtle rounded-lg text-xs text-ink-muted">
            No pricing tables configured yet. Usage remains tracked in tokens and marked as Unpriced until you enter provider pricing.
          </div>
        ) : (
          <Panel className="overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-border-subtle text-xs text-ink-muted">
                    <th className="py-2.5 px-4 font-medium">Model</th>
                    <th className="py-2.5 px-4 font-medium">Provider</th>
                    <th className="py-2.5 px-4 font-medium text-right">Version</th>
                    <th className="py-2.5 px-4 font-medium text-right">Input / 1M</th>
                    <th className="py-2.5 px-4 font-medium text-right">Output / 1M</th>
                    <th className="py-2.5 px-4 font-medium text-right">Cached / 1M</th>
                    <th className="py-2.5 px-4 font-medium">Source note</th>
                    <th className="py-2.5 px-4 font-medium text-right">Effective</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-subtle text-xs">
                  {snapshot.pricing.map((p) => (
                    <tr key={p.id} className="hover:bg-panel-hover">
                      <td className="py-2.5 px-4 font-mono text-ink-primary">{p.modelId}</td>
                      <td className="py-2.5 px-4 text-ink-secondary">{p.provider}</td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-ink-primary">
                        v{p.version}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-ink-primary">
                        ${p.inputPerMillionUsd.toFixed(4)}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-ink-primary">
                        ${p.outputPerMillionUsd.toFixed(4)}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-ink-secondary">
                        {p.cachedInputPerMillionUsd !== null ? `$${p.cachedInputPerMillionUsd.toFixed(4)}` : '—'}
                      </td>
                      <td className="py-2.5 px-4 text-ink-secondary">{p.sourceNote}</td>
                      <td className="py-2.5 px-4 text-right text-ink-muted font-mono text-[11px]">
                        <StatusLabel label={formatTimestamp(p.effectiveFrom, false)} tone="neutral" />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>
        )}
      </div>

      {/* Add pricing version modal */}
      <Modal
        open={pricingModalOpen}
        title="Add pricing version"
        description="Creates a new versioned USD per-1M-tokens entry without overwriting historical records."
        onClose={() => setPricingModalOpen(false)}
      >
        <form onSubmit={handleSavePricing} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Field label="Provider" htmlFor="prc-provider">
              <Select
                id="prc-provider"
                value={pProvider}
                onChange={(next) => setPProvider(next as ProviderKind)}
                options={PROVIDER_CATALOG.map((p) => ({ value: p.kind, label: p.label }))}
              />
            </Field>
            <Field label="Model ID" htmlFor="prc-model">
              <input
                id="prc-model"
                type="text"
                value={pModelId}
                onChange={(e) => setPModelId(e.target.value)}
                placeholder="exact-model-id"
                className={`${inputClass} font-mono`}
              />
            </Field>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <Field label="Input USD / 1M" htmlFor="prc-in">
              <input
                id="prc-in"
                type="number"
                step="0.0001"
                min="0"
                value={pInput}
                onChange={(e) => setPInput(e.target.value)}
                className={`${inputClass} font-mono tabular-nums`}
              />
            </Field>
            <Field label="Output USD / 1M" htmlFor="prc-out">
              <input
                id="prc-out"
                type="number"
                step="0.0001"
                min="0"
                value={pOutput}
                onChange={(e) => setPOutput(e.target.value)}
                className={`${inputClass} font-mono tabular-nums`}
              />
            </Field>
            <Field label="Cached USD / 1M" htmlFor="prc-cached">
              <input
                id="prc-cached"
                type="number"
                step="0.0001"
                min="0"
                value={pCached}
                onChange={(e) => setPCached(e.target.value)}
                placeholder="Optional"
                className={`${inputClass} font-mono tabular-nums`}
              />
            </Field>
          </div>
          <Field label="Source note" htmlFor="prc-source">
            <input
              id="prc-source"
              type="text"
              value={pSource}
              onChange={(e) => setPSource(e.target.value)}
              placeholder="e.g. Official vendor rate card, Dec 2026"
              className={inputClass}
            />
          </Field>
          {pError && (
            <div className="text-xs text-[#FCA5A5] bg-[#2A1417] border border-[#59242B] rounded-md px-3 py-2">
              {pError}
            </div>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" size="sm" onClick={() => setPricingModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" size="sm">
              Save version
            </Button>
          </div>
        </form>
      </Modal>

      {/* Spending limits modal */}
      <Modal
        open={limitsModalOpen}
        title="Configure spending limits"
        description="Leave a field blank to disable that ceiling."
        onClose={() => setLimitsModalOpen(false)}
      >
        <form onSubmit={handleSaveLimits} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Field label="Daily USD limit" htmlFor="lim-daily">
              <input
                id="lim-daily"
                type="number"
                step="0.01"
                min="0"
                value={dailyUsd}
                onChange={(e) => setDailyUsd(e.target.value)}
                placeholder="No limit"
                className={`${inputClass} font-mono tabular-nums`}
              />
            </Field>
            <Field label="Monthly USD limit" htmlFor="lim-monthly">
              <input
                id="lim-monthly"
                type="number"
                step="0.01"
                min="0"
                value={monthlyUsd}
                onChange={(e) => setMonthlyUsd(e.target.value)}
                placeholder="No limit"
                className={`${inputClass} font-mono tabular-nums`}
              />
            </Field>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Field label="Daily token limit" htmlFor="lim-tokens">
              <input
                id="lim-tokens"
                type="number"
                min="0"
                value={dailyTokens}
                onChange={(e) => setDailyTokens(e.target.value)}
                placeholder="No limit"
                className={`${inputClass} font-mono tabular-nums`}
              />
            </Field>
            <Field label="Alert threshold (%)" htmlFor="lim-pct">
              <input
                id="lim-pct"
                type="number"
                min="1"
                max="100"
                value={alertPct}
                onChange={(e) => setAlertPct(e.target.value)}
                className={`${inputClass} font-mono tabular-nums`}
              />
            </Field>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" size="sm" onClick={() => setLimitsModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" size="sm">
              Save limits
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
