# Project-Techniconnect

## Document requests with QR Ph (Xendit test mode)

Verified alumni can request a document (TOR, diploma copy, certificates, CAV) from the **Documents** tab, pay with a QR Ph code, and follow it until pickup. Staff handle the requests under **Document requests** on the staff dashboard.

Flow: Awaiting payment, Paid, Being prepared, Ready for pickup, Released. Alumni get an email when the payment is received and when the document is ready.

### Setup

1. Run `migrations/document-requests.sql` once in the Supabase SQL editor.
2. Pick a payment mode in `.env` (and in Vercel's environment variables):
   - **Demo mode:** leave `XENDIT_SECRET_KEY` blank. The QR code is fake and the Simulate button marks the request paid right away. Works offline.
   - **Xendit test mode:** sign up at xendit.co (free, no business papers needed for test mode), then in the Dashboard, in **Test mode**:
     - Settings > API keys: create a secret key with Money-in write access. Put it in `XENDIT_SECRET_KEY` (it starts with `xnd_development_`).
     - Settings > Webhooks: set the URL for the Payments API payment events to `https://YOUR-APP.vercel.app/payments/xendit/webhook`, then copy the webhook verification token on that page into `XENDIT_WEBHOOK_TOKEN`.
3. Restart the server.

### Demo script (test mode)

1. Log in as a verified alumna, open **Documents**, request a Transcript of Records.
2. The QR Ph code appears. Select **Simulate payment**. Xendit pretends the code was scanned and sends the webhook, and the page changes to **Paid** by itself in a few seconds.
3. Log in as staff, open **Document requests**, then select **Start preparing**, **Mark ready** (this emails the alumna) and **Mark released**.

On localhost, Xendit can't reach your webhook URL. The page still works because it asks Xendit about the payment every few seconds (the **I paid, check now** button does the same).

Backup for presentations: staff can select **Mark as paid** and type a receipt number, for payments made at the window.

### Notes

- Fees are sample values in `lib/documents.js`. Change them to the registrar's real rates.
- The server always computes the price. The browser never sends the amount.
- Simulated payments are blocked when a live key (`xnd_production_`) is set.
- Tests: `npx jest tests/documents.test.js` (runs offline with a fake database and a fake Xendit).
