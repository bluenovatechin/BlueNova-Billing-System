/**
 * @file server/services/mailService.js
 * Sends email through Brevo (BREVO_API_KEY) — or Resend (RESEND_API_KEY) if that is set instead.
 * MAIL_FROM = the sender, e.g. "BlueNova <support@yourdomain.com>" (must be verified in Brevo).
 * Without a key, emails are only written to the server log (useful on a local PC).
 */

function provider() {
  if (process.env.BREVO_API_KEY) return 'brevo';
  if (process.env.RESEND_API_KEY) return 'resend';
  return '';
}

function mailConfigured() {
  return Boolean(provider());
}

/** "BlueNova <a@b.com>" -> { name: 'BlueNova', email: 'a@b.com' } */
function parseFrom(value) {
  const v = String(value || '').trim();
  const m = /^(.*)<([^>]+)>$/.exec(v);
  if (m) return { name: m[1].trim().replace(/^"|"$/g, '') || 'BlueNova', email: m[2].trim() };
  return { name: 'BlueNova', email: v };
}

const escapeHtml = (s) => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
/** Plain text -> simple HTML (links become clickable). */
function textToHtml(text) {
  const body = escapeHtml(text).replace(/(https?:\/\/[^\s]+)/g, '<a href="$1">$1</a>').replace(/\n/g, '<br>');
  return `<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.5;color:#0f172a">${body}</div>`;
}

/**
 * Sends one email. Never throws: returns { ok, provider, error } and logs the reason on failure,
 * so a broken mail setup never breaks sign-in or billing.
 */
async function sendMail({ to, subject, text, html }) {
  const p = provider();
  if (!p) {
    console.log(`[email not sent: no BREVO_API_KEY] to=${to} subject="${subject}"\n${text}`);
    return { ok: false, provider: '', error: 'No email service is set up (BREVO_API_KEY)' };
  }
  const from = parseFrom(process.env.MAIL_FROM);
  if (!from.email) {
    console.error('[email] MAIL_FROM is not set');
    return { ok: false, provider: p, error: 'MAIL_FROM is not set' };
  }
  try {
    let res;
    if (p === 'brevo') {
      res = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: { 'api-key': process.env.BREVO_API_KEY, 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ sender: from, to: [{ email: to }], subject, textContent: text, htmlContent: html || textToHtml(text) })
      });
    } else {
      res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from: `${from.name} <${from.email}>`, to: [to], subject, text, html: html || textToHtml(text) })
      });
    }
    if (!res.ok) {
      const detail = (await res.text().catch(() => '')).slice(0, 500);
      console.error(`[email] ${p} refused the email to ${to} (HTTP ${res.status}): ${detail}`);
      return { ok: false, provider: p, error: `${p} said: HTTP ${res.status} ${detail}` };
    }
    return { ok: true, provider: p };
  } catch (err) {
    console.error(`[email] could not reach ${p}: ${err.message}`);
    return { ok: false, provider: p, error: `Could not reach ${p}: ${err.message}` };
  }
}

const appUrl = () => String(process.env.APP_URL || '').replace(/\/+$/, '');

module.exports = { sendMail, mailConfigured, provider, appUrl };
