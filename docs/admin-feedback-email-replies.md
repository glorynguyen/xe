# Admin feedback email replies

The admin feedback page can enqueue a plain-text reply into the `mail` collection using the schema expected by the Firebase Trigger Email extension.

## Required Firebase setup

This repository does not deploy or configure the extension. Before replies can actually be delivered:

1. Install the official **Trigger Email** Firebase Extension in the same Firebase project used by this app.
2. Configure its SMTP connection and default sender address using the extension's setup flow. Keep SMTP credentials in the extension's secret/configuration; never add them to Vite environment variables or the client bundle.
3. Configure the extension to watch the `mail` collection.
4. Deploy the updated Firestore rules in this repository.

## Runtime behavior

- Admins can create a mail queue document; non-admin clients cannot read or create mail documents.
- The extension processes queued documents and writes its delivery status using the Admin SDK.
- The UI confirmation means **queued**, not delivered. Actual delivery requires the extension and SMTP configuration above.
- Email is plain text. The recipient is taken from the feedback's submitted email address.

## Important

Do not treat a successful Firestore write as proof that the email was sent. Check the extension's delivery status/logs in Firebase when verifying delivery.
