export default {
  async fetch(request, env) {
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

    const respond = (payload, status = 200) =>
      new Response(JSON.stringify(payload), {
        status,
        headers: { ...corsHeaders, 'Content-Type': 'application/json; charset=utf-8' },
      });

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
      const uid = identity.users?.[0]?.localId;
      if (!uid) return respond({ error: 'Invalid or expired session' }, 401);

      const firestoreDocument = async (path) => {
        const response = await fetch(
          `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(env.FIREBASE_PROJECT_ID)}/databases/(default)/documents/${path}`,
          { headers: { Authorization: `Bearer ${token}` } },
        );
        if (!response.ok) return null;
        return response.json();
      };

      const profile = await firestoreDocument(`users/${encodeURIComponent(uid)}`);
      if (!profile) return respond({ error: 'Unable to verify admin access' }, 403);
      if (profile.fields?.role?.stringValue !== 'admin') {
        return respond({ error: 'Admin access required' }, 403);
      }

      const rawBody = await request.text();
      if (rawBody.length > 12_000) return respond({ error: 'Request too large' }, 413);

      let payload;
      try {
        payload = JSON.parse(rawBody);
      } catch {
        return respond({ error: 'Invalid JSON body' }, 400);
      }
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        return respond({ error: 'Invalid JSON body' }, 400);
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
      if (mode === 'test') {
        // Resolve the destination from Firebase's authenticated identity, never from client input.
        recipient = identity.users?.[0]?.email;
        if (!recipient || !/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(recipient)) {
          return respond({ error: 'Your account does not have a valid email address' }, 400);
        }
      } else {
        const feedback = await firestoreDocument(`feedback/${encodeURIComponent(feedbackId)}`);
        if (!feedback) return respond({ error: 'Feedback not found or access denied' }, 404);
        recipient = feedback.fields?.email?.stringValue;
        if (!recipient || !/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(recipient)) {
          return respond({ error: 'Feedback has no valid reply email address' }, 400);
        }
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
      return respond({ accepted: true, emailId: result.id });
    } catch {
      return respond({ error: 'Unexpected email service error' }, 500);
    }
  },
};
