import { FAMILY_EMAIL_TEMPLATES, MANDATORY_CATEGORIES, type DeletionCertificateDTO, type FamilyEmailTemplate, type NotificationCategory } from '@openkin/contracts';
import type { ServerMessageKey } from '../i18n/messages/en';
import type { Lang } from '../i18n';
import type { EmailMessage } from './sender';

/**
 * Notification emails: the title, one line, and a link into the app. They never carry
 * activity data (times, apps, screenshots), only what the in-app notice says.
 */

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** The one email layout: eyebrow, title, a short body, one button. */
function layout(p: { orgName: string; title: string; body: string; actionLabel: string; url: string; footer: string; lang: string }): string {
  return `<!doctype html><html lang="${escape(p.lang)}"><body style="margin:0;background:#fff7ec;font-family:Inter,system-ui,-apple-system,'Segoe UI',sans-serif;color:#0e1013">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:16px">
<tr><td style="padding:24px 28px 0;font:500 11px/1.4 'JetBrains Mono',ui-monospace,monospace;letter-spacing:.14em;text-transform:uppercase;color:#53595f">
<span style="display:inline-block;width:16px;height:2px;background:#f5a524;vertical-align:middle;margin-right:8px"></span>${escape(p.orgName)} · Openkin</td></tr>
<tr><td style="padding:14px 28px 0"><h1 style="margin:0;font:700 22px/1.25 'Inter Tight',Inter,system-ui,sans-serif;letter-spacing:-.02em">${escape(p.title)}</h1></td></tr>
<tr><td style="padding:10px 28px 0;font-size:15px;line-height:1.5;color:#3f444b">${escape(p.body)}</td></tr>
<tr><td style="padding:22px 28px 26px"><a href="${escape(p.url)}" style="display:inline-block;background:#b4460c;color:#ffffff;text-decoration:none;font-weight:600;font-size:14px;padding:12px 18px;border-radius:10px">${escape(p.actionLabel)}</a></td></tr>
</table>
<p style="max-width:560px;margin:16px auto 0;font-size:12px;line-height:1.5;color:#53595f">${escape(p.footer)}</p>
</td></tr></table></body></html>`;
}

export function notificationEmail(p: {
  to: string;
  orgName: string;
  title: string;
  body: string;
  link: string | null;
  category: NotificationCategory;
  webUrl: string;
  /** The reader's language: the title and body are already in it. */
  l: Lang;
}): EmailMessage {
  const { l } = p;
  const url = p.link ? `${p.webUrl}${p.link}` : `${p.webUrl}/me`;
  const settings = `${p.webUrl}/me/settings`;
  const why = MANDATORY_CATEGORIES.includes(p.category)
    ? l.t(p.category === 'billing' ? 'email.why.billing' : p.category === 'privacy' ? 'email.why.privacy' : 'email.why.account')
    : l.t('email.why.category', { category: l.t(`cat.${p.category}`), url: settings });
  const text = `${p.title}\n\n${p.body}\n\n${l.t('email.openTrack', { url })}\n\n—\n${p.orgName} · Openkin\n${why}\n`;
  return { to: p.to, subject: p.title, text, html: layout({ orgName: p.orgName, title: p.title, body: p.body, actionLabel: l.t('email.openInTrack'), url, footer: why, lang: l.locale }) };
}

/**
 * A single-use link (invite, password reset, email change). These are sent directly,
 * never stored as notifications, because the link itself grants access.
 */
export function actionEmail(p: { to: string; orgName: string; title: string; body: string; actionLabel: string; url: string; expires: string; ignore: string; l: Lang }): EmailMessage {
  const footer = p.l.t('email.linkFooter', { expires: p.expires, ignore: p.ignore });
  const text = `${p.title}\n\n${p.body}\n\n${p.actionLabel}: ${p.url}\n\n—\n${p.orgName} · Openkin\n${footer}\n`;
  return { to: p.to, subject: p.title, text, html: layout({ ...p, footer, lang: p.l.locale }) };
}

/**
 * An issued invoice sent to a client's billing contact. Clients have no account, so the
 * invoice itself is the message: lines, totals and due date. It names projects and,
 * when the invoice is grouped by person, the people on each line — what the client is
 * billed for, nothing more (no activity, apps or screenshots ever appear on invoices).
 */
export function invoiceEmail(p: {
  to: string;
  replyTo: string;
  orgName: string;
  number: string;
  clientName: string;
  period: string;
  due: string | null;
  lines: { label: string; hours: string; rate: string; amount: string }[];
  subtotal: string;
  tax: string | null;
  total: string;
  notes: string | null;
  message: string | null;
  /** The agency's language: the client is its client. */
  l: Lang;
}): EmailMessage {
  const { l } = p;
  const subject = l.t('invoice.subject', { number: p.number, org: p.orgName });
  const dueLine = p.due ? l.t('invoice.due', { date: p.due }) : '';
  const text = [
    `${subject}`,
    '',
    p.message ?? l.t('invoice.intro', { number: p.number, period: p.period }),
    '',
    ...p.lines.map((l) => `${l.label} — ${l.hours} h × ${l.rate} = ${l.amount}`),
    '',
    `${l.t('invoice.subtotal')}: ${p.subtotal}`,
    ...(p.tax ? [`${l.t('invoice.tax')}: ${p.tax}`] : []),
    `${l.t('invoice.total')}: ${p.total}`,
    dueLine,
    ...(p.notes ? ['', p.notes] : []),
    '',
    l.t('invoice.reply', { org: p.orgName }),
  ].join('\n');
  const rows = p.lines
    .map(
      (l) =>
        `<tr><td style="padding:8px 0;border-top:1px solid #e3e6ea">${escape(l.label)}</td><td style="padding:8px 0;border-top:1px solid #e3e6ea;text-align:right;font-family:ui-monospace,monospace">${escape(l.hours)} h</td><td style="padding:8px 0;border-top:1px solid #e3e6ea;text-align:right;font-family:ui-monospace,monospace">${escape(l.rate)}</td><td style="padding:8px 0;border-top:1px solid #e3e6ea;text-align:right;font-family:ui-monospace,monospace">${escape(l.amount)}</td></tr>`,
    )
    .join('');
  const sum = (label: string, value: string, strong = false) =>
    `<tr><td colspan="3" style="padding:6px 0;text-align:right;${strong ? 'font-weight:700' : ''}">${escape(label)}</td><td style="padding:6px 0;text-align:right;font-family:ui-monospace,monospace;${strong ? 'font-weight:700' : ''}">${escape(value)}</td></tr>`;
  const html = `<!doctype html><html lang="${escape(l.locale)}"><body style="margin:0;background:#fff7ec;font-family:Inter,system-ui,-apple-system,'Segoe UI',sans-serif;color:#0e1013">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:640px;background:#ffffff;border-radius:16px"><tr><td style="padding:24px 28px">
<p style="margin:0;font:500 11px/1.4 ui-monospace,monospace;letter-spacing:.14em;text-transform:uppercase;color:#53595f">${escape(l.t('invoice.eyebrow', { org: p.orgName }))}</p>
<h1 style="margin:12px 0 4px;font:700 22px/1.25 Inter,system-ui,sans-serif">${escape(p.number)}</h1>
<p style="margin:0 0 16px;color:#3f444b">${escape(p.clientName)} · ${escape(p.period)}${p.due ? ` · ${escape(l.t('invoice.dueShort', { date: p.due }))}` : ''}</p>
${p.message ? `<p style="margin:0 0 16px;white-space:pre-line">${escape(p.message)}</p>` : ''}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:14px">
<tr><th align="left" style="padding:0 0 8px;font-weight:600">${escape(l.t('invoice.item'))}</th><th align="right" style="padding:0 0 8px;font-weight:600">${escape(l.t('invoice.hours'))}</th><th align="right" style="padding:0 0 8px;font-weight:600">${escape(l.t('invoice.rate'))}</th><th align="right" style="padding:0 0 8px;font-weight:600">${escape(l.t('invoice.amount'))}</th></tr>
${rows}${sum(l.t('invoice.subtotal'), p.subtotal)}${p.tax ? sum(l.t('invoice.tax'), p.tax) : ''}${sum(l.t('invoice.total'), p.total, true)}
</table>
${p.notes ? `<p style="margin:16px 0 0;white-space:pre-line;color:#3f444b">${escape(p.notes)}</p>` : ''}
</td></tr></table>
<p style="max-width:640px;margin:16px auto 0;font-size:12px;color:#53595f">${escape(l.t('invoice.reply', { org: p.orgName }))}</p>
</td></tr></table></body></html>`;
  return { to: p.to, replyTo: p.replyTo, subject, text, html };
}

/**
 * The certificate of deletion (slice 5b), sent to the organization's admins after its
 * data is gone. The text is the certificate itself; the digest lets a kept copy be
 * checked against Openkin's record.
 */
export function certificateEmail(to: string, c: DeletionCertificateDTO, certificateText: string): EmailMessage {
  const text = `${certificateText}\n\nCertificate ${c.id} · SHA-256 ${c.digest}`;
  const html = `<!doctype html><html><body style="margin:0;background:#fff7ec;font-family:Inter,system-ui,sans-serif;color:#0e1013">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:640px;background:#ffffff;border-radius:16px"><tr><td style="padding:24px 28px">
<pre style="margin:0;white-space:pre-wrap;font:13px/1.55 ui-monospace,monospace">${escape(text)}</pre>
</td></tr></table></td></tr></table></body></html>`;
  return { to, subject: `Certificate of deletion — ${c.organization_name}`, text, html };
}

/** Where each family email links: a page behind sign-in, never with a child's id (OK-107 AC4). */
const FAMILY_EMAIL_PATH: Record<FamilyEmailTemplate, string> = {
  new_request: '/family/requests',
  needs_attention: '/family/alerts',
  account_security: '/me/settings',
  consent_status: '/family/connect',
  deletion_certificate: '/family/certificates',
  verify_email: '/signup/verify',
  password_reset: '/reset',
  invite: '/invite',
  export_ready: '/admin/data',
  weekly_summary_ready: '/family',
  payment: '/family/settings',
  platform_available: '/family/connect',
};

/**
 * Every email to a member of a family organization (FR-39, NFR-4, ADR-0009, OK-107/OK-159):
 * subject and body come only from the catalogue key of a registry template, in the reader's
 * language; the sender and footer say "Openkin" and nothing else (the organization's name is
 * usually the children's surname). The parameters have no free text: only the template, the
 * reader's language, the web URL and, for a link that needs one, an opaque token or the
 * certificate id.
 */
export interface FamilyEmailParams {
  template: FamilyEmailTemplate;
  l: Lang;
  webUrl: string;
  /** An opaque single-use token for verify, reset and invite links (E3). */
  token?: `tok_${string}`;
  /** The deletion certificate's id: the link opens it behind sign-in. */
  certificateId?: `cert_${string}`;
}

/** Messages built here, frozen: the family guard (OK-159) delivers only these to a family member. */
const builtByFamilyEmail = new WeakSet<EmailMessage>();

export function isBuiltByFamilyEmail(m: EmailMessage): boolean {
  return builtByFamilyEmail.has(m) && Object.isFrozen(m);
}

export function familyEmail(to: string, p: FamilyEmailParams): EmailMessage {
  if (!FAMILY_EMAIL_TEMPLATES[p.template]?.sendable) throw new Error(`family email template ${p.template} is not sendable yet`);
  const { l } = p;
  const fr = l.locale.startsWith('fr');
  const htmlLang = fr ? 'fr-CA' : 'en';
  const subject = l.t(`email.family.${p.template}.subject` as ServerMessageKey);
  const body = l.t(`email.family.${p.template}.body` as ServerMessageKey);
  const open = l.t('email.family.open');
  const footer = l.t('email.family.footer');
  const query = p.token ? `?token=${encodeURIComponent(p.token)}` : p.certificateId ? `?id=${encodeURIComponent(p.certificateId)}` : '';
  const url = `${p.webUrl}${FAMILY_EMAIL_PATH[p.template]}${query}`;
  const text = `${subject}\n\n${body}\n\n${open}: ${url}\n\n—\n${footer}\n`;
  const html = `<!doctype html><html lang="${htmlLang}"><body style="margin:0;background:#fff7ec;font-family:Inter,system-ui,-apple-system,'Segoe UI',sans-serif;color:#0e1013">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:16px">
<tr><td style="padding:24px 28px 0;font:500 11px/1.4 'JetBrains Mono',ui-monospace,monospace;letter-spacing:.14em;text-transform:uppercase;color:#53595f">Openkin</td></tr>
<tr><td style="padding:14px 28px 0"><h1 style="margin:0;font:700 22px/1.25 'Inter Tight',Inter,system-ui,sans-serif;letter-spacing:-.02em">${escape(subject)}</h1></td></tr>
<tr><td style="padding:10px 28px 0;font-size:15px;line-height:1.5;color:#3f444b">${escape(body)}</td></tr>
<tr><td style="padding:22px 28px 26px"><a href="${escape(url)}" style="display:inline-block;background:#b4460c;color:#ffffff;text-decoration:none;font-weight:600;font-size:14px;padding:12px 18px;border-radius:10px">${escape(open)}</a></td></tr>
</table>
<p style="max-width:560px;margin:16px auto 0;font-size:12px;line-height:1.5;color:#53595f">${escape(footer)}</p>
</td></tr></table></body></html>`;
  const m: EmailMessage = Object.freeze({ to, subject, text, html, fromName: 'Openkin', tags: Object.freeze([{ name: 'template', value: p.template }]) as EmailMessage['tags'], familyTemplate: p.template });
  builtByFamilyEmail.add(m);
  return m;
}
