import React, { useEffect, useMemo, useState } from 'react';
import { ExternalLink, Heart } from 'lucide-react';
import {
  DONATE_CURRENCIES,
  type DashboardSnapshot,
  type DonateConfig,
  type DonateCurrency,
} from '../../shared/types';
import {
  computeOverviewMetrics,
  formatDonateAmount,
  formatTokens,
  toPaystackMinorUnits,
  validatePaystackUrl,
} from '../../shared/logic';
import { api } from '../../lib/api';
import { Button, Field, inputClass, Select } from '../ui/Primitives';

interface DonateViewProps {
  snapshot: DashboardSnapshot;
}

const plural = (n: number, one: string, many: string) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

const LINK_CLASS =
  'w-full inline-flex items-center justify-center gap-2 px-5 py-3.5 rounded-lg text-sm font-medium bg-accent border border-accent text-white hover:bg-accent-pressed transition-colors';

export const DonateView: React.FC<DonateViewProps> = ({ snapshot }) => {
  const usage = useMemo(() => computeOverviewMetrics(snapshot), [snapshot]);
  const [config, setConfig] = useState<DonateConfig | null>(null);
  const [configError, setConfigError] = useState<string | null>(null);
  const [currency, setCurrency] = useState<DonateCurrency>('NGN');
  const [amountText, setAmountText] = useState<string>('5000');
  const [email, setEmail] = useState<string>('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [checkoutUrl, setCheckoutUrl] = useState<string | null>(null);
  const [checkoutRef, setCheckoutRef] = useState<string | null>(null);
  const [verificationState, setVerificationState] = useState<'idle' | 'checking' | 'success' | 'not-paid' | 'error'>('idle');
  const [verifiedDonation, setVerifiedDonation] = useState<{
    amount: number;
    currency: DonateCurrency;
    paidAt?: string | null;
    channel?: string | null;
  } | null>(null);
  const [verificationMessage, setVerificationMessage] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    api
      .getDonateConfig()
      .then((data) => {
        if (!active) return;
        setConfig(data);
        setConfigError(null);
      })
      .catch((err) => {
        if (!active) return;
        setConfigError(err instanceof Error ? err.message : 'Unable to load Paystack configuration.');
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const reference = params.get('reference') || params.get('trxref');
    if (!reference) return;

    let active = true;
    setVerificationState('checking');
    setVerificationMessage(null);
    api.verifyPaystackDonation(reference)
      .then((result) => {
        if (!active) return;
        if (result.verified && result.amount !== undefined && result.currency) {
          setVerifiedDonation({
            amount: result.amount,
            currency: result.currency,
            paidAt: result.paidAt,
            channel: result.channel,
          });
          setVerificationState('success');
        } else {
          setVerificationState('not-paid');
          setVerificationMessage('Paystack has not confirmed this donation as successful. If you completed payment, wait a moment and try refreshing this page.');
        }
      })
      .catch((err) => {
        if (!active) return;
        setVerificationState('error');
        setVerificationMessage(err instanceof Error ? err.message : 'Could not verify your donation yet.');
      })
      .finally(() => {
        if (!active) return;
        const cleanUrl = new URL(window.location.href);
        cleanUrl.searchParams.delete('reference');
        cleanUrl.searchParams.delete('trxref');
        cleanUrl.searchParams.delete('donation_return');
        window.history.replaceState(null, '', `${cleanUrl.pathname}${cleanUrl.search}#donate`);
      });

    return () => { active = false; };
  }, []);

  const currencyMeta = useMemo(
    () => DONATE_CURRENCIES.find((c) => c.code === currency) ?? DONATE_CURRENCIES[0],
    [currency],
  );

  const parsedAmount = useMemo(() => {
    const cleaned = amountText.replace(/,/g, '').trim();
    if (!cleaned) return Number.NaN;
    return Number(cleaned);
  }, [amountText]);

  const amountValidation = useMemo(() => {
    if (!amountText.trim()) return { valid: false as const, error: 'Enter any amount you would like to donate.' };
    return toPaystackMinorUnits(parsedAmount, currency);
  }, [amountText, parsedAmount, currency]);

  const safePaymentUrl = useMemo(() => {
    if (!config?.paymentUrl) return null;
    const check = validatePaystackUrl(config.paymentUrl);
    return check.valid ? check.normalized : null;
  }, [config]);

  const safeCheckoutUrl = useMemo(() => {
    if (!checkoutUrl) return null;
    const check = validatePaystackUrl(checkoutUrl);
    return check.valid ? check.normalized : null;
  }, [checkoutUrl]);

  const handleCurrencyChange = (next: string) => {
    const nextCurrency = next as DonateCurrency;
    setCurrency(nextCurrency);
    const meta = DONATE_CURRENCIES.find((c) => c.code === nextCurrency);
    if (meta) {
      setAmountText(String(meta.presets[1] ?? meta.presets[0]));
    }
    setCheckoutUrl(null);
    setCheckoutRef(null);
    setError(null);
  };

  const handlePresetClick = (preset: number) => {
    setAmountText(String(preset));
    setCheckoutUrl(null);
    setCheckoutRef(null);
    setError(null);
  };

  const handleInitializeApiCheckout = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setCheckoutUrl(null);
    setCheckoutRef(null);

    if (!amountValidation.valid) {
      setError(amountValidation.error);
      return;
    }

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setError('Enter a valid email address for your Paystack receipt.');
      return;
    }

    setSubmitting(true);
    try {
      const result = await api.initPaystackDonation({
        amount: parsedAmount,
        currency,
        email: trimmedEmail,
      });
      const check = validatePaystackUrl(result.authorizationUrl);
      if (!check.valid) {
        setError('Paystack returned an unexpected checkout URL.');
        return;
      }
      setCheckoutUrl(check.normalized);
      setCheckoutRef(result.reference);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to start Paystack checkout.');
    } finally {
      setSubmitting(false);
    }
  };

  const formattedCtaAmount =
    amountValidation.valid ? formatDonateAmount(parsedAmount, currency) : '';

  // Personal headline, built only from what this workspace has actually recorded.
  const headline =
    usage.completedTasks > 0
      ? `Your agents have finished ${plural(usage.completedTasks, 'task', 'tasks')}. Help us keep Agentic moving.`
      : usage.totalRequests > 0
        ? `You have sent ${plural(usage.totalRequests, 'request', 'requests')} through Agentic. Help us keep making it better.`
        : 'Agentic is just getting started on your machine. Help us make it better.';

  const ledger = [
    { label: 'Agents spawned', value: snapshot.agents.length.toLocaleString() },
    { label: 'Tasks completed', value: usage.completedTasks.toLocaleString() },
    { label: 'Requests sent', value: usage.totalRequests.toLocaleString() },
    { label: 'Tokens used', value: formatTokens(usage.totalTokensConsumed) },
  ];

  const resetCheckout = () => {
    setCheckoutUrl(null);
    setCheckoutRef(null);
    setError(null);
  };

  return (
    <div className="space-y-6">
      {verificationState === 'checking' && (
        <div role="status" aria-live="polite" className="p-6 rounded-2xl bg-panel border border-border-strong">
          <div className="text-base font-semibold text-ink-primary">Verifying your donation</div>
          <p className="mt-1 text-sm text-ink-secondary">
            Checking the transaction directly with Paystack. This may take a moment.
          </p>
        </div>
      )}

      {verificationState === 'success' && verifiedDonation && (
        <div
          role="status"
          aria-live="polite"
          className="p-8 sm:p-10 rounded-2xl border border-[#276749] bg-[#10251D] flex flex-col lg:flex-row lg:items-end lg:justify-between gap-6"
        >
          <div className="space-y-3 min-w-0">
            <div className="text-4xl sm:text-5xl font-semibold tracking-tight text-[#D1FAE5]">Thank you.</div>
            <p className="text-base text-[#A7F3D0] max-w-xl">
              Paystack confirmed your donation. It goes straight into building Agentic Systems and the agentic CLI.
            </p>
            <div className="text-xs text-[#A7F3D0] space-x-4">
              {verifiedDonation.paidAt && <span>Paid {new Date(verifiedDonation.paidAt).toLocaleString()}</span>}
              {verifiedDonation.channel && <span>Via {verifiedDonation.channel}</span>}
            </div>
          </div>
          <div className="font-mono text-5xl sm:text-6xl font-medium tracking-tighter tabular-nums text-[#86EFAC]">
            {formatDonateAmount(verifiedDonation.amount, verifiedDonation.currency)}
          </div>
        </div>
      )}

      {(verificationState === 'not-paid' || verificationState === 'error') && verificationMessage && (
        <div
          role="status"
          aria-live="polite"
          className="p-5 rounded-2xl bg-[#2A1417] border border-[#59242B] text-sm text-[#FCA5A5]"
        >
          {verificationMessage}
        </div>
      )}

      {/* Hero: personal headline beside the user's own usage ledger */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <section
          aria-label="Support Agentic Systems"
          className="lg:col-span-7 rounded-2xl border border-border-subtle bg-panel p-8 lg:p-10 flex flex-col justify-between gap-12 min-h-[340px]"
        >
          <div className="space-y-6">
            <div className="flex items-center gap-2.5 text-sm text-ink-secondary">
              <Heart className="w-4 h-4 text-accent-hover shrink-0" aria-hidden="true" />
              <span>Are you enjoying Agentic Systems?</span>
            </div>
            <h1 className="text-4xl lg:text-5xl font-semibold tracking-tight text-ink-primary leading-[1.1] max-w-2xl">
              {headline}
            </h1>
          </div>
          <div className="space-y-4">
            <p className="text-base text-ink-secondary leading-relaxed max-w-xl">
              Donate to encourage us to do more. Every contribution goes directly through Paystack and helps fund
              ongoing development of Agentic Systems and the{' '}
              <span className="font-mono text-ink-primary">agentic</span> CLI.
            </p>
            <p className="text-sm text-ink-muted">From everyone at NexaPulse</p>
          </div>
        </section>

        <section
          aria-label="Your Agentic so far"
          className="lg:col-span-5 rounded-2xl border border-border-subtle bg-panel p-8 flex flex-col"
        >
          <h2 className="text-lg font-semibold tracking-tight text-ink-primary">Your Agentic so far</h2>
          <p className="mt-1 text-sm text-ink-muted">Counted from this workspace&apos;s own records.</p>
          <dl className="mt-6 flex-1 flex flex-col justify-end">
            {ledger.map((row, idx) => (
              <div
                key={row.label}
                className={`flex items-baseline justify-between gap-4 py-4 ${
                  idx > 0 ? 'border-t border-dashed border-border-strong' : ''
                }`}
              >
                <dt className="text-sm text-ink-secondary">{row.label}</dt>
                <dd className="font-mono tabular-nums tracking-tighter text-3xl font-medium text-ink-primary">
                  {row.value}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      </div>

      {configError && (
        <div className="p-4 rounded-2xl bg-[#2A1417] border border-[#59242B] text-sm text-[#FCA5A5]">{configError}</div>
      )}

      {/* Amount + checkout */}
      <form onSubmit={handleInitializeApiCheckout} className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <section className="lg:col-span-7 rounded-2xl border border-border-subtle bg-panel p-8 lg:p-10 space-y-8">
          <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-5">
            <div>
              <h2 className="text-lg font-semibold tracking-tight text-ink-primary">Choose your amount</h2>
              <p className="mt-1 text-sm text-ink-muted">Any amount helps. Minimum {formatDonateAmount(currencyMeta.minAmount, currency)}.</p>
            </div>
            <div className="sm:w-56">
              <Field label="Currency">
                <Select
                  ariaLabel="Donation currency"
                  value={currency}
                  onChange={handleCurrencyChange}
                  options={DONATE_CURRENCIES.map((c) => ({ value: c.code, label: c.label }))}
                />
              </Field>
            </div>
          </div>

          <div>
            <label htmlFor="donate-amount" className="text-sm text-ink-secondary">
              Amount ({currencyMeta.symbol})
            </label>
            <div className="mt-2 flex items-baseline gap-3 border-b-2 border-border-strong focus-within:border-accent transition-colors pb-3">
              <span aria-hidden="true" className="font-mono text-4xl sm:text-5xl text-ink-muted">
                {currencyMeta.symbol}
              </span>
              <input
                id="donate-amount"
                type="number"
                inputMode="decimal"
                step="any"
                min={currencyMeta.minAmount}
                value={amountText}
                onChange={(e) => {
                  setAmountText(e.target.value);
                  resetCheckout();
                }}
                placeholder={String(currencyMeta.presets[1])}
                className="w-full min-w-0 bg-transparent font-mono tabular-nums tracking-tighter text-5xl sm:text-7xl font-medium text-ink-primary placeholder:text-ink-muted outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3" role="group" aria-label="Quick amounts">
            {currencyMeta.presets.map((preset) => {
              const selected = amountValidation.valid && Math.abs(parsedAmount - preset) < 0.001;
              return (
                <button
                  key={preset}
                  type="button"
                  onClick={() => handlePresetClick(preset)}
                  aria-pressed={selected}
                  className={`py-4 rounded-xl border text-base font-mono tabular-nums transition-all cursor-pointer ${
                    selected
                      ? 'bg-canvas border-accent text-ink-primary shadow-glow'
                      : 'bg-transparent border-border-subtle text-ink-secondary hover:text-ink-primary hover:border-border-strong'
                  }`}
                >
                  {formatDonateAmount(preset, currency)}
                </button>
              );
            })}
          </div>
        </section>

        <section className="lg:col-span-5 rounded-2xl border border-border-strong bg-surface p-8 lg:p-10 flex flex-col justify-between gap-8">
          <div className="space-y-6">
            <div>
              <h2 className="text-lg font-semibold tracking-tight text-ink-primary">Your donation</h2>
              <div className="mt-4 font-mono tabular-nums tracking-tighter text-4xl sm:text-5xl font-medium text-ink-primary break-words">
                {formattedCtaAmount || '—'}
              </div>
              <p className="mt-2 text-sm text-ink-muted">
                {config
                  ? config.mode === 'api'
                    ? 'Paystack checkout is ready.'
                    : config.mode === 'link'
                      ? 'Paystack payment link is ready.'
                      : 'Paystack is not configured on this workspace.'
                  : 'Loading checkout options...'}
              </p>
            </div>

            {config?.mode === 'api' && (
              <Field
                label="Email address"
                htmlFor="donate-email"
                hint="Paystack requires an email to send your payment receipt."
              >
                <input
                  id="donate-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    setCheckoutUrl(null);
                    setError(null);
                  }}
                  placeholder="you@example.com"
                  autoComplete="email"
                  className={inputClass}
                />
              </Field>
            )}

            {error && (
              <div className="p-3.5 rounded-xl bg-[#2A1417] border border-[#59242B] text-xs text-[#FCA5A5]">{error}</div>
            )}
          </div>

          <div className="space-y-4">
            {safeCheckoutUrl && (
              <div className="space-y-3">
                <div className="text-sm text-ink-primary">Your secure Paystack checkout link is ready.</div>
                {checkoutRef && <div className="text-xs font-mono text-ink-muted break-all">Reference: {checkoutRef}</div>}
                <a href={safeCheckoutUrl} target="_blank" rel="noopener noreferrer" className={LINK_CLASS}>
                  <span>Continue to Paystack{formattedCtaAmount ? ` (${formattedCtaAmount})` : ''}</span>
                  <ExternalLink className="w-4 h-4 shrink-0" />
                </a>
              </div>
            )}

            {config?.mode === 'api' && !safeCheckoutUrl && (
              <Button
                type="submit"
                variant="primary"
                className="w-full py-3.5"
                disabled={submitting || !amountValidation.valid}
              >
                <Heart className="w-4 h-4 shrink-0" />
                <span>
                  {submitting
                    ? 'Preparing Paystack checkout...'
                    : formattedCtaAmount
                      ? `Donate ${formattedCtaAmount}`
                      : 'Donate with Paystack'}
                </span>
              </Button>
            )}

            {config?.mode === 'link' && safePaymentUrl && (
              <div className="space-y-2.5">
                <a href={safePaymentUrl} target="_blank" rel="noopener noreferrer" className={LINK_CLASS}>
                  <Heart className="w-4 h-4 shrink-0" />
                  <span>{formattedCtaAmount ? `Donate ${formattedCtaAmount} on Paystack` : 'Donate on Paystack'}</span>
                  <ExternalLink className="w-4 h-4 shrink-0" />
                </a>
                <p className="text-xs text-ink-muted">
                  You can enter {formattedCtaAmount || 'any amount'} directly on the hosted Paystack payment page.
                </p>
              </div>
            )}

            {config?.mode === 'unconfigured' && (
              <div className="space-y-2.5">
                <a href="https://paystack.com" target="_blank" rel="noopener noreferrer" className={LINK_CLASS}>
                  <Heart className="w-4 h-4 shrink-0" />
                  <span>{formattedCtaAmount ? `Donate ${formattedCtaAmount} with Paystack` : 'Donate with Paystack'}</span>
                  <ExternalLink className="w-4 h-4 shrink-0" />
                </a>
                <p className="text-xs text-ink-muted">Complete your donation securely on Paystack.</p>
              </div>
            )}

            <p className="text-xs text-ink-muted leading-relaxed">
              Payment happens on Paystack&apos;s own checkout page, not inside this app.
            </p>
          </div>
        </section>
      </form>

      {/* Where it goes */}
      <section aria-label="Where your donation goes" className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="rounded-2xl border border-border-subtle bg-panel p-8">
          <h2 className="text-lg font-semibold tracking-tight text-ink-primary">Agentic Systems</h2>
          <p className="mt-2 text-sm text-ink-secondary leading-relaxed">
            The dashboard you are using right now: your workforce, tasks, models and usage, all in one place.
          </p>
        </div>
        <div className="rounded-2xl border border-border-subtle bg-panel p-8">
          <h2 className="text-lg font-semibold tracking-tight text-ink-primary">
            The <span className="font-mono">agentic</span> CLI
          </h2>
          <p className="mt-2 text-sm text-ink-secondary leading-relaxed">
            Spawn agents and submit objectives straight from the terminal, alongside this dashboard.
          </p>
        </div>
      </section>
    </div>
  );
};
