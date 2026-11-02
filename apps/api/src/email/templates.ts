import { FAMILY_EMAIL_TEMPLATES, MANDATORY_CATEGORIES, type DeletionCertificateDTO, type FamilyEmailTemplate, type NotificationCategory } from '@openkin/contracts';
import type { ServerMessageKey } from '../i18n/messages/en';
import type { Lang } from '../i18n';
import type { EmailMessage } from './sender';

/**
 * Notification emails: the title, one line, and a link into the app. They never carry
 * activity data (times, apps, screenshots), only what the in-app notice says.
 */

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/**
 * The Apple HIG tokens of docs/design/design-system.md §1 (ADR-0017, OK-162), light only: email
 * clients ignore most dark-mode CSS. The grouped background, a white cell with a 10px radius,
 * black and secondary labels, the tint for the one filled button, the system font stack (no web
 * fonts: Inter only if it is installed).
 */
const HIG = {
  grouped: '#F2F2F7',
  cell: '#FFFFFF',
  label: '#000000',
  secondary: '#6C6C70',
  separator: '#C6C6C8',
  tint: '#B4460C',
  font: `-apple-system,BlinkMacSystemFont,'SF Pro Text','SF Pro Display',Inter,system-ui,sans-serif`,
  mono: `ui-monospace,'SF Mono',SFMono-Regular,Menlo,monospace`,
} as const;

/** The page around every email: the grouped background and one inset cell holding `inner`. */
function page(p: { lang?: string; width: number; inner: string; footer?: string }): string {
  const lang = p.lang ? ` lang="${escape(p.lang)}"` : '';
  const footer = p.footer ? `\n<p style="max-width:${p.width}px;margin:7px auto 0;padding:0 16px;font-size:13px;line-height:18px;color:${HIG.secondary}">${p.footer}</p>` : '';
  return `<!doctype html><html${lang}><body style="margin:0;background:${HIG.grouped};font-family:${HIG.font};color:${HIG.label};-webkit-text-size-adjust:100%">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${HIG.grouped}"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:${p.width}px;background:${HIG.cell};border-radius:10px">
${p.inner}
</table>${footer}
</td></tr></table></body></html>`;
}

/** The one email layout: a Footnote line, the title (Title 2), a short body, one filled button. */
function layout(p: { eyebrow: string; title: string; body: string; actionLabel: string; url: string; footer: string; lang: string }): string {
  return page({
    lang: p.lang,
    width: 560,
    footer: escape(p.footer),
    inner: `<tr><td style="padding:20px 16px 0;font-size:13px;line-height:18px;letter-spacing:-.08px;text-transform:uppercase;color:${HIG.secondary}">${escape(p.eyebrow)}</td></tr>
<tr><td style="padding:6px 16px 0"><h1 style="margin:0;font-size:22px;line-height:28px;font-weight:700;letter-spacing:.35px;color:${HIG.label}">${escape(p.title)}</h1></td></tr>
<tr><td style="padding:8px 16px 0;font-size:17px;line-height:22px;letter-spacing:-.41px;color:${HIG.label}">${escape(p.body)}</td></tr>
<tr><td style="padding:20px 16px"><a href="${escape(p.url)}" style="display:inline-block;background:${HIG.tint};color:${HIG.cell};text-decoration:none;font-weight:600;font-size:17px;line-height:22px;letter-spacing:-.41px;padding:14px 20px;border-radius:12px">${escape(p.actionLabel)}</a></td></tr>`,
  });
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
  return { to: p.to, subject: p.title, text, html: layout({ eyebrow: `${p.orgName} · Openkin`, title: p.title, body: p.body, actionLabel: l.t('email.openInTrack'), url, footer: why, lang: l.locale }) };
}

/**
 * A single-use link (invite, password reset, email change). These are sent directly,
 * never stored as notifications, because the link itself grants access.
 */
export function actionEmail(p: { to: string; orgName: string; title: string; body: string; actionLabel: string; url: string; expires: string; ignore: string; l: Lang }): EmailMessage {
  const footer = p.l.t('email.linkFooter', { expires: p.expires, ignore: p.ignore });
  const text = `${p.title}\n\n${p.body}\n\n${p.actionLabel}: ${p.url}\n\n—\n${p.orgName} · Openkin\n${footer}\n`;
  return { to: p.to, subject: p.title, text, html: layout({ eyebrow: `${p.orgName} · Openkin`, title: p.title, body: p.body, actionLabel: p.actionLabel, url: p.url, footer, lang: p.l.locale }) };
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
  const cell = `padding:8px 0;border-top:0.5px solid ${HIG.separator}`;
  const rows = p.lines
    .map(
      (l) =>
        `<tr><td style="${cell}">${escape(l.label)}</td><td style="${cell};text-align:right;font-variant-numeric:tabular-nums">${escape(l.hours)} h</td><td style="${cell};text-align:right;font-variant-numeric:tabular-nums">${escape(l.rate)}</td><td style="${cell};text-align:right;font-variant-numeric:tabular-nums">${escape(l.amount)}</td></tr>`,
    )
    .join('');
  const sum = (label: string, value: string, strong = false) =>
    `<tr><td colspan="3" style="padding:6px 0;text-align:right;${strong ? 'font-weight:700' : ''}">${escape(label)}</td><td style="padding:6px 0;text-align:right;font-variant-numeric:tabular-nums;${strong ? 'font-weight:700' : ''}">${escape(value)}</td></tr>`;
  const html = page({
    lang: l.locale,
    width: 640,
    footer: escape(l.t('invoice.reply', { org: p.orgName })),
    inner: `<tr><td style="padding:20px 16px">
<p style="margin:0;font-size:13px;line-height:18px;text-transform:uppercase;color:${HIG.secondary}">${escape(l.t('invoice.eyebrow', { org: p.orgName }))}</p>
<h1 style="margin:8px 0 4px;font-size:22px;line-height:28px;font-weight:700;letter-spacing:.35px">${escape(p.number)}</h1>
<p style="margin:0 0 16px;color:${HIG.secondary}">${escape(p.clientName)} · ${escape(p.period)}${p.due ? ` · ${escape(l.t('invoice.dueShort', { date: p.due }))}` : ''}</p>
${p.message ? `<p style="margin:0 0 16px;white-space:pre-line">${escape(p.message)}</p>` : ''}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:15px;line-height:20px">
<tr><th align="left" style="padding:0 0 8px;font-weight:600">${escape(l.t('invoice.item'))}</th><th align="right" style="padding:0 0 8px;font-weight:600">${escape(l.t('invoice.hours'))}</th><th align="right" style="padding:0 0 8px;font-weight:600">${escape(l.t('invoice.rate'))}</th><th align="right" style="padding:0 0 8px;font-weight:600">${escape(l.t('invoice.amount'))}</th></tr>
${rows}${sum(l.t('invoice.subtotal'), p.subtotal)}${p.tax ? sum(l.t('invoice.tax'), p.tax) : ''}${sum(l.t('invoice.total'), p.total, true)}
</table>
${p.notes ? `<p style="margin:16px 0 0;white-space:pre-line;color:${HIG.secondary}">${escape(p.notes)}</p>` : ''}
</td></tr>`,
  });
  return { to: p.to, replyTo: p.replyTo, subject, text, html };
}

/**
 * The certificate of deletion (slice 5b), sent to the organization's admins after its
 * data is gone. The text is the certificate itself; the digest lets a kept copy be
 * checked against Openkin's record.
 */
export function certificateEmail(to: string, c: DeletionCertificateDTO, certificateText: string): EmailMessage {
  const text = `${certificateText}\n\nCertificate ${c.id} · SHA-256 ${c.digest}`;
  const html = page({
    width: 640,
    inner: `<tr><td style="padding:20px 16px"><pre style="margin:0;white-space:pre-wrap;font:13px/1.55 ${HIG.mono}">${escape(text)}</pre></td></tr>`,
  });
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
  const html = layout({ eyebrow: 'Openkin', title: subject, body, actionLabel: open, url, footer, lang: htmlLang });
  const m: EmailMessage = Object.freeze({ to, subject, text, html, fromName: 'Openkin', tags: Object.freeze([{ name: 'template', value: p.template }]) as EmailMessage['tags'], familyTemplate: p.template });
  builtByFamilyEmail.add(m);
  return m;
}
