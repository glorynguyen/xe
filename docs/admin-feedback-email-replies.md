# Admin feedback email replies

Admin replies are sent through a small Cloudflare Worker that calls the Resend API. The browser never receives the Resend API key and does not choose the recipient address.

## Why this architecture

- Resend's free tier handles low-volume transactional email.
- Cloudflare Worker provides the server-side boundary without requiring Firebase Cloud Functions or the Firebase Blaze plan for this feature.
- The Worker verifies the Firebase ID token, checks the user's admin role through Firestore Security Rules, and loads the recipient from the selected feedback document.
- Send history is stored in the admin-only Firestore `feedbackEmailHistory` collection; delivery events are kept in a Cloudflare KV namespace.

## Cloudflare Worker setup

1. From `workers/feedback-email`, run `npx wrangler deploy` after authenticating Wrangler with your Cloudflare account.
2. Set these Worker variables in the Cloudflare dashboard or with `npx wrangler secret/vars`:
   - `FIREBASE_API_KEY`: the Firebase web API key for this project (not a secret, but configure it as a Worker variable).
   - `FIREBASE_PROJECT_ID`: the Firebase project ID.
   - `APP_ORIGIN`: the exact production app origin, e.g. `https://oilreminder.app` (no trailing slash).
   - `RESEND_FROM`: a verified sender, e.g. `Oil Reminder <support@your-verified-domain>`.
3. Add `RESEND_API_KEY` as an encrypted Worker secret with `npx wrangler secret put RESEND_API_KEY`. Never put it in a `VITE_*` variable or commit it.
4. Configure the Worker route or use its `workers.dev` URL. Set `VITE_FEEDBACK_EMAIL_API_URL` in the frontend build environment to that exact HTTPS URL, then rebuild and deploy the app.
5. In Resend, verify the sending domain and configure the required DNS records before sending production email.

## Runtime and security

- The endpoint accepts only same-origin browser requests and requires a Firebase ID token.
- It validates the token with Firebase Identity Toolkit, checks `users/{uid}.role === "admin"`, and reads `feedback/{feedbackId}.email` using that same token. Firestore Security Rules remain the authorization boundary.
- Recipient email is never accepted from the browser request.
- Subject and body are plain text with length limits. The Worker returns success only when Resend accepts the request.
- The UI confirmation means **accepted by Resend**, not guaranteed inbox delivery. The admin Email History page shows verified webhook updates such as delivered, delayed, bounced, failed, or suppressed.
- Keep the Worker secrets private and restrict the configured sender domain in Resend.

## Configuration required before use

The feature remains unavailable until the Worker is deployed, its variables/secrets are configured, the Resend sender domain is verified, and the frontend has `VITE_FEEDBACK_EMAIL_API_URL` configured.


## Email history and delivery webhooks

Follow [workers/feedback-email/README.md](../workers/feedback-email/README.md) to create the `EMAIL_STATUS` KV namespace, configure `RESEND_WEBHOOK_SECRET`, and register the Resend webhook at `/webhooks/resend`.

The Worker records the message after Resend accepts it. Firestore rules allow admins to read and create these records but prohibit client updates and deletes. Delivery status is updated only from a verified Resend webhook and stored in KV for 90 days. The admin dashboard exposes the Email History page, including test emails.
