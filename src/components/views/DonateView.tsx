import React, { useEffect, useMemo, useState } from 'react';
import { ExternalLink, Heart, ShieldCheck } from 'lucide-react';
import { DONATE_CURRENCIES, type DonateConfig, type DonateCurrency } from '../../shared/types';
import { formatDonateAmount, toPaystackMinorUnits, validatePaystackUrl } from '../../shared/logic';
import { api } from '../../lib/api';
import { Button, Field, inputClass, Panel, Select, StatusLabel } from '../ui/Primitives';

export const DonateView: React.FC = () => {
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

  return (
    <div className="max-w-2xl space-y-6">
      <div className="space-y-2 pb-5 border-b border-border-subtle">
        <div className="inline-flex items-center gap-2 text-xs font-medium text-accent-hover">
          <Heart className="w-3.5 h-3.5 shrink-0" />
          <span>Support Agentic Systems</span>
        </div>
        <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-ink-primary">
          Are you enjoying Agentic Systems?
        </h1>
        <p className="text-sm text-ink-secondary leading-relaxed">
          Donate to encourage us to do more. Every contribution goes directly through Paystack and helps fund ongoing development of Agentic Systems and the <span className="font-mono text-ink-primary">agentic</span> CLI.
        </p>
      </div>

      {verificationState === 'checking' && (
        <div role="status" aria-live="polite" className="p-4 rounded-md bg-surface border border-border-strong space-y-1">
          <div className="text-sm font-semibold text-ink-primary">Verifying your donation</div>
          <p className="text-xs text-ink-secondary">Checking the transaction directly with Paystack. This may take a moment.</p>
        </div>
      )}

      {verificationState === 'success' && verifiedDonation && (
        <div role="status" aria-live="polite" className="p-4 rounded-md border border-[#276749] bg-[#10251D] space-y-2">
          <div className="flex items-center gap-2 text-sm font-semibold text-[#86EFAC]">
            <ShieldCheck className="w-4 h-4" />
            Donation confirmed
          </div>
          <p className="text-sm text-[#D1FAE5]">
            Thank you for supporting Agentic Systems. Paystack confirmed your donation of{' '}
            <strong>{formatDonateAmount(verifiedDonation.amount, verifiedDonation.currency)}</strong>.
          </p>
          {verifiedDonation.paidAt && (
            <p className="text-[11px] text-[#A7F3D0]">Paid at: {new Date(verifiedDonation.paidAt).toLocaleString()}</p>
          )}
          {verifiedDonation.channel && (
            <p className="text-[11px] text-[#A7F3D0]">Payment channel: {verifiedDonation.channel}</p>
          )}
        </div>
      )}

      {(verificationState === 'not-paid' || verificationState === 'error') && verificationMessage && (
        <div role="status" aria-live="polite" className="p-4 rounded-md bg-[#2A1417] border border-[#59242B] text-xs text-[#FCA5A5]">
          {verificationMessage}
        </div>
      )}

      <Panel className="p-6 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-ink-primary">Choose your donation amount</h2>
          {config && (
            <StatusLabel
              label={
                config.mode === 'api'
                  ? 'Paystack checkout ready'
                  : config.mode === 'link'
                    ? 'Paystack link ready'
                    : 'Paystack not configured'
              }
              tone={config.mode === 'unconfigured' ? 'amber' : 'green'}
            />
          )}
        </div>

        {configError && (
          <div className="p-3 rounded-md bg-[#2A1417] border border-[#59242B] text-xs text-[#FCA5A5]">
            {configError}
          </div>
        )}

        <form onSubmit={handleInitializeApiCheckout} className="space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Field label="Currency">
              <Select
                ariaLabel="Donation currency"
                value={currency}
                onChange={handleCurrencyChange}
                options={DONATE_CURRENCIES.map((c) => ({
                  value: c.code,
                  label: c.label,
                }))}
              />
            </Field>

            <Field
              label={`Any amount (${currencyMeta.symbol})`}
              htmlFor="donate-amount"
              hint={`Minimum ${formatDonateAmount(currencyMeta.minAmount, currency)}`}
            >
              <input
                id="donate-amount"
                type="number"
                inputMode="decimal"
                step="any"
                min={currencyMeta.minAmount}
                value={amountText}
                onChange={(e) => {
                  setAmountText(e.target.value);
                  setCheckoutUrl(null);
                  setCheckoutRef(null);
                  setError(null);
                }}
                placeholder={`e.g. ${currencyMeta.presets[1]}`}
                className={`${inputClass} font-mono tabular-nums`}
              />
            </Field>
          </div>

          <div className="space-y-2">
            <div className="text-xs text-ink-secondary">Quick amounts</div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {currencyMeta.presets.map((preset) => {
                const selected = amountValidation.valid && Math.abs(parsedAmount - preset) < 0.001;
                return (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => handlePresetClick(preset)}
                    className={`px-3 py-2 rounded-md border text-xs font-mono tabular-nums transition-colors cursor-pointer ${
                      selected
                        ? 'bg-panel-hover border-accent text-ink-primary'
                        : 'bg-surface border-border-subtle text-ink-secondary hover:text-ink-primary hover:border-border-strong'
                    }`}
                  >
                    {formatDonateAmount(preset, currency)}
                  </button>
                );
              })}
            </div>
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
            <div className="p-3 rounded-md bg-[#2A1417] border border-[#59242B] text-xs text-[#FCA5A5]">
              {error}
            </div>
          )}

          {safeCheckoutUrl && (
            <div className="p-4 rounded-md bg-surface border border-border-strong space-y-3">
              <div className="space-y-1">
                <div className="text-xs font-medium text-ink-primary">
                  Your secure Paystack checkout link is ready
                </div>
                {checkoutRef && (
                  <div className="text-[11px] font-mono text-ink-muted">
                    Reference: {checkoutRef}
                  </div>
                )}
              </div>
              <a
                href={safeCheckoutUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-md text-sm font-medium bg-accent border border-accent text-white hover:bg-accent-pressed transition-colors"
              >
                <span>Continue to Paystack{formattedCtaAmount ? ` (${formattedCtaAmount})` : ''}</span>
                <ExternalLink className="w-4 h-4 shrink-0" />
              </a>
            </div>
          )}

          {config?.mode === 'api' && !safeCheckoutUrl && (
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <Button type="submit" variant="primary" disabled={submitting || !amountValidation.valid}>
                <Heart className="w-4 h-4 shrink-0" />
                <span>
                  {submitting
                    ? 'Preparing Paystack checkout...'
                    : formattedCtaAmount
                      ? `Donate ${formattedCtaAmount} with Paystack`
                      : 'Donate with Paystack'}
                </span>
              </Button>
            </div>
          )}

          {config?.mode === 'link' && safePaymentUrl && (
            <div className="space-y-2.5 pt-1">
              <a
                href={safePaymentUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-md text-sm font-medium bg-accent border border-accent text-white hover:bg-accent-pressed transition-colors"
              >
                <Heart className="w-4 h-4 shrink-0" />
                <span>
                  {formattedCtaAmount
                    ? `Donate ${formattedCtaAmount} on Paystack`
                    : 'Donate on Paystack'}
                </span>
                <ExternalLink className="w-4 h-4 shrink-0" />
              </a>
              <p className="text-[11px] text-ink-muted">
                You can enter {formattedCtaAmount || 'any amount'} directly on the hosted Paystack payment page.
              </p>
            </div>
          )}

          {config?.mode === 'unconfigured' && (
            <div className="p-4 rounded-md bg-surface border border-border-subtle space-y-2">
              <div className="text-xs font-medium text-ink-primary">
                Paystack destination not connected yet
              </div>
              <p className="text-xs text-ink-secondary leading-relaxed">
                To accept donations into the central Agentic Systems Paystack account, deploy the Cloudflare donation service and set{' '}
                <span className="font-mono text-ink-primary">DONATION_SERVICE_URL</span>{' '}
                in the local server environment, then restart Agentic Systems. The Paystack secret belongs only in the Cloudflare Worker secret store.
              </p>
              <div className="pt-1">
                <Button type="button" variant="primary" disabled>
                  <Heart className="w-4 h-4 shrink-0" />
                  <span>
                    {formattedCtaAmount ? `Donate ${formattedCtaAmount} with Paystack` : 'Donate with Paystack'}
                  </span>
                </Button>
              </div>
            </div>
          )}
        </form>
      </Panel>

      <div className="flex items-start gap-2.5 text-xs text-ink-muted">
        <ShieldCheck className="w-4 h-4 shrink-0 text-ink-secondary mt-0.5" />
        <p className="leading-relaxed">
          Payments are handled directly on Paystack&apos;s hosted HTTPS checkout. Agentic Systems never stores card details or payment credentials.
        </p>
      </div>
    </div>
  );
};
