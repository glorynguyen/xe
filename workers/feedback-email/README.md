# Admin feedback email history

The Worker sends admin replies through Resend and stores an immutable send record in the Firestore `feedbackEmailHistory` collection. The record includes the recipient, subject, message, admin identity, feedback reference, Resend email ID, and the initial `accepted` state.

## Delivery status webhook

1. Create a Cloudflare KV namespace:
   ```sh
   npx wrangler kv namespace create EMAIL_STATUS
   ```
2. Replace the placeholder `id` for the `EMAIL_STATUS` binding in `wrangler.toml` with the namespace ID returned by Wrangler.
3. Add the Resend signing secret to the Worker:
   ```sh
   npx wrangler secret put RESEND_WEBHOOK_SECRET
   ```
   The secret is shown in the details for a webhook in the Resend dashboard. Do not use the Resend API key here.
4. In Resend, create a webhook pointing to:
   `https://oil-reminder-feedback-email.nguyenbavinhcntt.workers.dev/webhooks/resend`
5. Subscribe to `email.sent`, `email.delivered`, `email.delivery_delayed`, `email.bounced`, `email.complained`, `email.failed`, and `email.suppressed`.
6. Deploy the Worker after configuring the KV binding and secret.

The webhook verifies the raw request body with the Svix signature headers, rejects stale or invalid signatures, and stores the latest event in KV for 90 days. The admin-only status endpoint reads these values; the browser cannot write delivery statuses.

## Firestore security

Deploy the updated root `firestore.rules`. Only admins can read the history or create a history entry. A client cannot update or delete history records. The Worker creates the record only after Resend accepts the email. If that Firestore write fails, the send still succeeded and the UI reports that the history entry could not be saved.

## Status meanings

- **Accepted**: Resend accepted the API request. This does not mean the recipient's mail server has accepted the email.
- **Sent**: Resend started the delivery attempt.
- **Delivered**: the recipient's mail server accepted the message.
- **Delayed**: delivery is temporarily delayed.
- **Bounced / Failed / Suppressed**: delivery did not complete.
- **Complaint**: the recipient marked the message as spam.

The test-email feature is also recorded in history, labelled as an email delivery test.
