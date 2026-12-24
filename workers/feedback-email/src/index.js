const MAX_BODY_SIZE = 12_000;
const STATUS_TTL_SECONDS = 60 * 60 * 24 * 90;

const jsonResponse = (payload, status = 200, headers = {}) =>
  new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...headers },
  });

function firestoreValue(value) {
  if (value === null) return { nullValue: null };
  if (typeof value === 'string') return { stringValue: value };
  return { timestampValue: value };
}

async function verifyResendWebhook(request, secret, rawBody) {
  const id = request.headers.get('svix-id');
  const timestamp = request.headers.get('svix-timestamp');
  const signatures = request.headers.get('svix-signature');
  if (!id || !timestamp || !signatures || !/^\d+$/.test(timestamp)) return false;

  const timestampSeconds = Number(timestamp);
  if (!Number.isSafeInteger(timestampSeconds) || Math.abs(Date.now() / 1000 - timestampSeconds) > 300) {
    return false;
  }

  let keyBytes;
  try {
    if (!secret.startsWith('whsec_')) return false;
    const binary = atob(secret.slice(6));
    keyBytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
  } catch {
    return false;
  }

  const key = await crypto.subtle.importKey(
    'raw',
    keyBytes,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['verify'],
  );
  const signedContent = new TextEncoder().encode(`${id}.${timestamp}.${rawBody}`);
  const candidates = signatures.split(/\s+/).filter((part) => part.startsWith('v1,'));

  for (const candidate of candidates) {
    try {
      const signature = Uint8Array.from(
        atob(candidate.slice(3)),
        (character) => character.charCodeAt(0),
      );
      if (await crypto.subtle.verify('HMAC', key, signature, signedContent)) return true;
    } catch {
      // Ignore malformed signature candidates and continue checking the header.
    }
  }
  return false;
}

async function handleResendWebhook(request, env) {
  if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 });
  if (!env.RESEND_WEBHOOK_SECRET || !env.EMAIL_STATUS) {
    return new Response('Webhook storage is not configured', { status: 503 });
  }

  const rawBody = await request.text();
  if (rawBody.length > MAX_BODY_SIZE) return new Response('Payload too large', { status: 413 });
  if (!(await verifyResendWebhook(request, env.RESEND_WEBHOOK_SECRET, rawBody))) {
    return new Response('Invalid webhook signature', { status: 400 });
  }

  let event;
  try {
    event = JSON.parse(rawBody);
  } catch {
    return new Response('Invalid JSON payload', { status: 400 });
  }

  const statusByEvent = {
    'email.sent': 'sent',
    'email.delivered': 'delivered',
    'email.delivery_delayed': 'delivery_delayed',
    'email.bounced': 'bounced',
    'email.complained': 'complained',
    'email.failed': 'failed',
    'email.suppressed': 'suppressed',
  };
  const status = statusByEvent[event?.type];
  const emailId = event?.data?.email_id;
  if (!status || typeof emailId !== 'string' || !emailId || emailId.length > 200) {
    return jsonResponse({ received: true, ignored: true });
  }

  const eventAt = Date.parse(event.created_at || '') || Date.now();
  const key = `resend:${emailId}`;
  const previous = await env.EMAIL_STATUS.get(key, { type: 'json' });
  if (!previous || eventAt >= (previous.eventAt || 0)) {
    await env.EMAIL_STATUS.put(
      key,
      JSON.stringify({ status, eventType: event.type, eventAt }),
      { expirationTtl: STATUS_TTL_SECONDS },
    );
  }
  return jsonResponse({ received: true });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/webhooks/resend') {
      return handleResendWebhook(request, env);
    }

    const origin = request.headers.get('Origin');
    const corsHeaders = {
      'Access-Control-Allow-Origin': env.APP_ORIGIN,
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Authorization, Content-Type',
      'Vary': 'Origin',
    };
    if (origin !== env.APP_ORIGIN) {
      return new Response('Forbidden origin', { status: 403 });
    }
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders });
    }
    const respond = (payload, status = 200) => jsonResponse(payload, status, corsHeaders);
    if (request.method !== 'POST') return respond({ error: 'Method not allowed' }, 405);
    if (!env.FIREBASE_API_KEY || !env.FIREBASE_PROJECT_ID || !env.RESEND_API_KEY || !env.RESEND_FROM) {
      return respond({ error: 'Email service is not configured' }, 503);
    }

    try {
      const authorization = request.headers.get('Authorization') || '';
      const tokenMatch = authorization.match(/^Bearer (.+)$/);
      if (!tokenMatch) return respond({ error: 'Authentication required' }, 401);
      const token = tokenMatch[1];

      const identityResponse = await fetch(
        `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(env.FIREBASE_API_KEY)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ idToken: token }),
        },
      );
      if (!identityResponse.ok) return respond({ error: 'Invalid or expired session' }, 401);
      const identity = await identityResponse.json();
      const authenticatedUser = identity.users?.[0];
      const uid = authenticatedUser?.localId;
      if (!uid) return respond({ error: 'Invalid or expired session' }, 401);

      const firestoreUrl = (path) =>
        `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(env.FIREBASE_PROJECT_ID)}/databases/(default)/documents/${path}`;
      const firestoreDocument = async (path) => {
        const response = await fetch(firestoreUrl(path), {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!response.ok) return null;
        return response.json();
      };

      const profile = await firestoreDocument(`users/${encodeURIComponent(uid)}`);
      if (!profile || profile.fields?.role?.stringValue !== 'admin') {
        return respond({ error: 'Admin access required' }, 403);
      }

      const rawBody = await request.text();
      if (rawBody.length > MAX_BODY_SIZE) return respond({ error: 'Request too large' }, 413);
      let payload;
      try {
        payload = JSON.parse(rawBody);
      } catch {
        return respond({ error: 'Invalid JSON body' }, 400);
      }
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        return respond({ error: 'Invalid JSON body' }, 400);
      }

      if (payload.mode === 'statuses') {
        if (!Array.isArray(payload.emailIds) || payload.emailIds.length > 50 ||
            payload.emailIds.some((id) => typeof id !== 'string' || !id || id.length > 200)) {
          return respond({ error: 'Invalid email ID list' }, 400);
        }
        const statuses = {};
        if (env.EMAIL_STATUS) {
          await Promise.all(payload.emailIds.map(async (emailId) => {
            const status = await env.EMAIL_STATUS.get(`resend:${emailId}`, { type: 'json' });
            if (status) statuses[emailId] = status;
          }));
        }
        return respond({ statuses });
      }

      const mode = payload.mode === 'test' ? 'test' : 'feedback';
      const feedbackId = typeof payload.feedbackId === 'string' ? payload.feedbackId.trim() : '';
      const subject = typeof payload.subject === 'string' ? payload.subject.trim() : '';
      const message = typeof payload.message === 'string' ? payload.message.trim() : '';
      if (mode === 'feedback' && (!feedbackId || feedbackId.length > 128)) {
        return respond({ error: 'Invalid feedback reference' }, 400);
      }
      if (!subject || subject.length > 200) return respond({ error: 'Subject must be 1–200 characters' }, 400);
      if (!message || message.length > 10_000) return respond({ error: 'Message must be 1–10000 characters' }, 400);

      let recipient;
      let feedbackTitle = 'Email delivery test';
      if (mode === 'test') {
        recipient = authenticatedUser.email;
      } else {
        const feedback = await firestoreDocument(`feedback/${encodeURIComponent(feedbackId)}`);
        if (!feedback) return respond({ error: 'Feedback not found or access denied' }, 404);
        recipient = feedback.fields?.email?.stringValue;
        feedbackTitle = feedback.fields?.title?.stringValue || 'Feedback submission';
      }
      if (!recipient || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient)) {
        return respond({ error: 'The destination account has no valid email address' }, 400);
      }

      const resendResponse = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${env.RESEND_API_KEY}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: env.RESEND_FROM,
          to: [recipient],
          subject,
          text: message,
        }),
      });
      if (!resendResponse.ok) {
        const error = await resendResponse.json().catch(() => null);
        return respond({ error: error?.message || 'Email provider rejected the request' }, 502);
      }

      const result = await resendResponse.json();
      const emailId = result?.id;
      if (typeof emailId !== 'string' || !emailId) {
        return respond({ accepted: true, historySaved: false }, 200);
      }

      const sentAt = new Date().toISOString();
      const fields = {
        feedbackId: firestoreValue(mode === 'feedback' ? feedbackId : null),
        feedbackTitle: firestoreValue(feedbackTitle),
        mode: firestoreValue(mode),
        recipient: firestoreValue(recipient),
        subject: firestoreValue(subject),
        message: firestoreValue(message),
        adminUid: firestoreValue(uid),
        adminEmail: firestoreValue(authenticatedUser.email || ''),
        resendId: firestoreValue(emailId),
        status: firestoreValue('accepted'),
        sentAt: { timestampValue: sentAt },
      };
      const historyResponse = await fetch(
        `${firestoreUrl('feedbackEmailHistory')}?documentId=${encodeURIComponent(emailId)}`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ fields }),
        },
      );

      return respond({ accepted: true, historySaved: historyResponse.ok, emailId });
    } catch {
      return respond({ error: 'Unexpected email service error' }, 500);
    }
  },
};
