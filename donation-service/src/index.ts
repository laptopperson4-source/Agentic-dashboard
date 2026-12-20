export interface Env {
  PAYSTACK_SECRET_KEY: string;
}

const ALLOWED_CURRENCIES = new Set(["NGN", "USD", "GHS", "ZAR", "KES"]);
const MIN_AMOUNT: Record<string, number> = {
  NGN: 100,
  USD: 1,
  GHS: 5,
  ZAR: 10,
  KES: 50,
};
const MAX_AMOUNT = 10_000_000;
const JSON_HEADERS = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store",
};

function json(data: unknown, status = 200, origin = "*"): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...JSON_HEADERS, ...corsHeaders(origin) },
  });
}

function corsHeaders(origin: string): Record<string, string> {
  return {
    "Access-Control-Allow-Origin": origin || "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Vary": "Origin",
  };
}

function validEmail(value: unknown): value is string {
  return typeof value === "string" &&
    value.length <= 254 &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function validCallback(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 500) return false;
  try {
    const url = new URL(value);
    const loopback = url.hostname === "localhost" ||
      url.hostname === "127.0.0.1" ||
      url.hostname === "[::1]";
    return url.protocol === "http:" && loopback &&
      !url.username && !url.password;
  } catch {
    return false;
  }
}

async function paystackRequest<T>(
  env: Env,
  endpoint: string,
  init?: RequestInit,
): Promise<T> {
  if (!env.PAYSTACK_SECRET_KEY?.startsWith("sk_")) {
    throw new Error("Donation payments are not configured.");
  }
  const response = await fetch(`https://api.paystack.co${endpoint}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${env.PAYSTACK_SECRET_KEY}`,
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
  const payload = await response.json() as {
    status?: boolean;
    message?: string;
    data?: T;
  };
  if (!response.ok || payload.status !== true || payload.data === undefined) {
    throw new Error(payload.message || "Paystack request failed.");
  }
  return payload.data;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const origin = request.headers.get("Origin") || "*";
    const url = new URL(request.url);

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }

    if (url.pathname === "/health" && request.method === "GET") {
      return json({ ok: true, service: "agentic-systems-donations" }, 200, origin);
    }

    if (url.pathname === "/v1/donations/initialize" && request.method === "POST") {
      let body: unknown;
      try {
        body = await request.json();
      } catch {
        return json({ error: "A valid JSON body is required." }, 400, origin);
      }
      if (!body || typeof body !== "object") {
        return json({ error: "Invalid donation details." }, 400, origin);
      }
      const input = body as Record<string, unknown>;
      const amount = input.amount;
      const currency = typeof input.currency === "string" ? input.currency.toUpperCase() : "";
      const email = input.email;
      if (!ALLOWED_CURRENCIES.has(currency)) {
        return json({ error: "Unsupported donation currency." }, 400, origin);
      }
      const minimum = MIN_AMOUNT[currency];
      if (typeof amount !== "number" || !Number.isFinite(amount) ||
          amount < minimum || amount > MAX_AMOUNT ||
          Math.round(amount * 100) !== amount * 100) {
        return json({ error: `Donation amount must be between ${minimum} and ${MAX_AMOUNT} with at most two decimal places for ${currency}.` }, 400, origin);
      }
      if (!validEmail(email)) {
        return json({ error: "A valid receipt email is required." }, 400, origin);
      }
      if (input.callbackUrl !== undefined && !validCallback(input.callbackUrl)) {
        return json({ error: "Callback URL must point to this device's localhost Agentic dashboard." }, 400, origin);
      }

      const reference = `agentic_${crypto.randomUUID().replaceAll("-", "")}`;
      const callbackUrl = typeof input.callbackUrl === "string"
        ? input.callbackUrl
        : undefined;
      const amountMinor = Math.round(amount * 100);

      try {
        const checkout = await paystackRequest<{
          authorization_url: string;
          access_code: string;
          reference: string;
        }>(env, "/transaction/initialize", {
          method: "POST",
          body: JSON.stringify({
            email,
            amount: amountMinor,
            currency,
            reference,
            ...(callbackUrl ? { callback_url: callbackUrl } : {}),
            metadata: {
              source: "Agentic Systems desktop donation",
              custom_fields: [
                { display_name: "Product", variable_name: "product", value: "Agentic Systems" },
              ],
            },
          }),
        });
        return json({
          authorizationUrl: checkout.authorization_url,
          reference: checkout.reference,
          currency,
          amount,
        }, 200, origin);
      } catch (error) {
        return json({
          error: error instanceof Error ? error.message : "Could not initialize Paystack checkout.",
        }, 502, origin);
      }
    }

    if (url.pathname === "/v1/donations/verify" && request.method === "GET") {
      const reference = url.searchParams.get("reference") || "";
      if (!/^agentic_[a-f0-9]{32}$/i.test(reference)) {
        return json({ error: "Invalid donation reference." }, 400, origin);
      }
      try {
        const result = await paystackRequest<{
          status: string;
          reference: string;
          amount: number;
          currency: string;
          paid_at: string | null;
          channel: string | null;
        }>(env, `/transaction/verify/${encodeURIComponent(reference)}`);
        const paid = result.status === "success" &&
          result.reference === reference &&
          Number.isInteger(result.amount) &&
          result.amount > 0 &&
          ALLOWED_CURRENCIES.has(result.currency);
        return json({
          verified: paid,
          status: paid ? "success" : result.status,
          ...(paid ? {
            reference: result.reference,
            amount: result.amount / 100,
            currency: result.currency,
            paidAt: result.paid_at,
            channel: result.channel,
          } : {}),
        }, 200, origin);
      } catch (error) {
        return json({
          error: error instanceof Error ? error.message : "Could not verify donation.",
        }, 502, origin);
      }
    }

    return json({ error: "Route not found." }, 404, origin);
  },
};
