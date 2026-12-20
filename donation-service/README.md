# Agentic Systems donation service

This Cloudflare Worker is the central Paystack integration used by every local Agentic Systems installation. The Paystack secret key is stored only as a Cloudflare Worker secret; it must never be added to the desktop app, repository, or a user's local .env file.

## Configure and deploy

1. Create or select a Cloudflare account and install Wrangler.
2. From this directory, authenticate with `npx wrangler login`.
3. Add the live or test Paystack secret key as a Worker secret:

   ```powershell
   npx wrangler secret put PAYSTACK_SECRET_KEY
   ```

4. Deploy:

   ```powershell
   npx wrangler deploy
   ```

5. Record the Worker URL, normally `https://agentic-systems-donations.<your-subdomain>.workers.dev`.

Use a test key during integration testing. Switch to the live key only after the Paystack account and supported currencies are ready.

## API

### Initialize a donation

`POST /v1/donations/initialize`

JSON body:

```json
{
  "amount": 5000,
  "currency": "NGN",
  "email": "donor@example.com",
  "callbackUrl": "http://127.0.0.1:7331/"
}
```

The callback URL is optional and, when supplied, is restricted to HTTP localhost / loopback. The Worker returns `authorizationUrl`, `reference`, `amount`, and `currency`. Open the authorization URL in the user's browser.

Paystack requires an email address to initialize a transaction. Amounts are provided in major currency units by the dashboard and converted to the minor units Paystack expects.

### Verify a donation

`GET /v1/donations/verify?reference=<reference>`

The local dashboard must accept the browser return on its root URL, read the Paystack reference query parameter, navigate to its #donate view, and call this endpoint. Display success only when `verified: true`. Never trust a query parameter or a browser redirect as proof of payment.

## Required local dashboard behavior

- Send the selected amount, currency, donor email, and local callback URL to the initialize endpoint.
- Open the returned `authorizationUrl` externally.
- On return, read the Paystack `reference` query parameter and call the verify endpoint.
- Show the receipt confirmation only after a successful verification response.
- Keep the reference in the URL until verification finishes; then remove it from browser history.
- Handle pending, abandoned, failed, and verification-network-error states separately.

## Production safeguards still required

- Configure a Cloudflare rate-limiting rule for the initialize endpoint to reduce automated checkout spam.
- Restrict Worker access with an appropriate Turnstile or abuse-control strategy before public launch.
- Configure Paystack webhook delivery to this service only after adding durable event handling and signature verification. The current browser-return verification is authoritative for the confirmation shown in the local app; webhook-based reconciliation is a separate production enhancement.
- Confirm that the Paystack account is enabled for each currency offered in the dashboard. A currency appearing in the UI does not guarantee Paystack account support.
- Test both success and cancellation flows with Paystack test credentials before switching to live mode.
