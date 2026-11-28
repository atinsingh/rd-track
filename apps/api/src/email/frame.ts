/**
 * The frame of every email (OK-162; v1.2 review CR2v-12): the HIG tokens, escaping, and the
 * page around the content. Not an email builder: `templates.ts` builds the emails with it.
 */

export const escape = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/**
 * The Apple HIG tokens of docs/design/design-system.md §1 (ADR-0017, OK-162), light only: email
 * clients ignore most dark-mode CSS. The grouped background, a white cell with a 10px radius,
 * black and secondary labels, the tint for the one filled button, the system font stack (no web
 * fonts: Inter only if it is installed).
 */
export const HIG = {
  grouped: '#F2F2F7',
  cell: '#FFFFFF',
  label: '#000000',
  secondary: '#6C6C70',
  separator: '#C6C6C8',
  tint: '#B4460C',
  font: `-apple-system,BlinkMacSystemFont,'SF Pro Text','SF Pro Display',Inter,system-ui,sans-serif`,
  mono: `ui-monospace,'SF Mono',SFMono-Regular,Menlo,monospace`,
} as const;

/**
 * Markup whose every interpolated value was escaped (v1.2 review CR2v-12): built only by the
 * `html` tag below, so `page()` never trusts a caller to have escaped what it passes.
 */
export class SafeHtml {
  constructor(readonly value: string) {}
  toString(): string {
    return this.value;
  }
}

/** A template of trusted markup: each `${value}` is escaped, unless it is already SafeHtml. */
export function html(strings: TemplateStringsArray, ...values: unknown[]): SafeHtml {
  return new SafeHtml(strings.reduce((out, part, i) => out + part + (i < values.length ? (values[i] instanceof SafeHtml ? (values[i] as SafeHtml).value : escape(String(values[i]))) : ''), ''));
}

/**
 * The page around every email: the grouped background and one inset cell holding `inner`.
 * `inner` must be SafeHtml (checked at run time too); `footer` is plain text, escaped here.
 */
export function page(p: { lang?: string; width: number; inner: SafeHtml; footer?: string }): string {
  if (!(p.inner instanceof SafeHtml)) throw new Error('page(): inner must be SafeHtml, built with html``');
  const lang = p.lang ? ` lang="${escape(p.lang)}"` : '';
  const footer = p.footer ? `\n<p style="max-width:${p.width}px;margin:7px auto 0;padding:0 16px;font-size:13px;line-height:18px;color:${HIG.secondary}">${escape(p.footer)}</p>` : '';
  return `<!doctype html><html${lang}><body style="margin:0;background:${HIG.grouped};font-family:${HIG.font};color:${HIG.label};-webkit-text-size-adjust:100%">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${HIG.grouped}"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:${p.width}px;background:${HIG.cell};border-radius:10px">
${p.inner.value}
</table>${footer}
</td></tr></table></body></html>`;
}

