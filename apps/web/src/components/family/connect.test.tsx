import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DEVICE_ATTESTATION_STATEMENT_VERSION, type LinkRequestView } from '@openkin/contracts';
import { translate, type Translate } from '@/lib/i18n';
import type { ApprovalChoice } from '@/lib/connect';
import { ApprovalForm, ApprovalOutcome } from './ConnectApproval';

/**
 * OK-109b (PRD FR-18, FR-78, NFR-15, NFR-16, NFR-21): the family's `/connect` approval page,
 * rendered on the server. The keyboard path, axe and the real approval run in
 * tests/e2e/specs/connect.spec.ts.
 */
const en: Translate = (k, v) => translate('en', k, v);
const fr: Translate = (k, v) => translate('fr', k, v);
const noop = () => undefined;
const text = (html: string) => html.replace(/<[^>]+>/g, '').replace(/&#x27;|&#39;/g, "'").replace(/&amp;/g, '&');

const req = (over: Partial<LinkRequestView> = {}): LinkRequestView => ({
  request_id: 'r1',
  device_name: 'Maya’s MacBook',
  os: 'macos',
  user_code: 'ABCD-EFGH',
  status: 'pending',
  expires_at: '2026-11-02T15:05:00Z',
  children: [
    { id: 'c-maya', display_name: 'Maya' },
    { id: 'c-leo', display_name: 'Leo' },
  ],
  network_matches: true,
  statement_version: DEVICE_ATTESTATION_STATEMENT_VERSION,
  ...over,
});
const form = (choice: ApprovalChoice, r = req(), t = en) =>
  renderToStaticMarkup(<ApprovalForm t={t} req={r} choice={choice} onChoice={noop} onApprove={noop} onDeny={noop} />);
const approveButton = (html: string) => /<button[^>]*>Approve<\/button>/.exec(html)?.[0] ?? '';

describe('ApprovalForm (AC1)', () => {
  const out = form({ childId: '', attested: false, nearby: false });
  it('asks to check the code on the screen in front of the parent', () => {
    expect(text(out)).toContain('Is this code ABCD-EFGH?');
    expect(text(out)).toContain('Only approve if it is on the screen in front of you.');
  });
  it('announces the code character by character (AC5)', () => {
    expect(out).toMatch(/role="img"[^>]*aria-label="A B C D E F G H"/);
  });
  it('offers a picker of the family’s children, as radios in a named group', () => {
    expect(out).toMatch(/<fieldset[^>]*>\s*<legend[^>]*>Whose computer is this\?<\/legend>/);
    expect((out.match(/type="radio"/g) ?? []).length).toBe(2);
    expect(text(out)).toContain('Maya');
    expect(text(out)).toContain('Leo');
  });
  it('shows the statement only once a child is picked, and Approve stays off until it is ticked', () => {
    expect(text(out)).not.toContain('who is under 18');
    expect(approveButton(out)).toContain('disabled');
    const picked = form({ childId: 'c-maya', attested: false, nearby: false });
    expect(picked).toMatch(/type="checkbox"/);
    expect(text(picked)).toContain('This computer is used by my child, Maya, who is under 18');
    expect(approveButton(picked)).toContain('disabled');
    const ticked = form({ childId: 'c-maya', attested: true, nearby: false });
    expect(approveButton(ticked)).not.toContain('disabled');
  });
  it('has the refusal as its own button (AC4)', () => {
    expect(out).toMatch(/<button[^>]*>This isn’t my child’s computer<\/button>/);
  });
});

describe('ApprovalForm on another network (AC2)', () => {
  const away = req({ network_matches: false });
  it('asks the extra question, and Approve waits for it', () => {
    const out = form({ childId: 'c-maya', attested: true, nearby: false }, away);
    expect(text(out)).toContain('This computer seems to be on a different network from you. Are you sitting in front of it?');
    expect(approveButton(out)).toContain('disabled');
    expect(approveButton(form({ childId: 'c-maya', attested: true, nearby: true }, away))).not.toContain('disabled');
  });
  it('is not asked on the same network', () => {
    expect(text(form({ childId: 'c-maya', attested: true, nearby: false }))).not.toContain('different network');
  });
});

describe('ApprovalOutcome (AC3, AC4)', () => {
  const out = (o: Parameters<typeof ApprovalOutcome>[0]['outcome'], t = en) => text(renderToStaticMarkup(<ApprovalOutcome t={t} outcome={o} childName="Maya" />));
  it('approved', () => expect(out('approved')).toContain('Maya’s computer is connected.'));
  it('expired (410)', () => expect(out('expired')).toContain('This code expired. Start again on Maya’s computer.'));
  it('refused', () => expect(out('denied')).toContain('Refused. Nothing was connected.'));
  it('consent missing (403): OK-146’s catalogue copy, naming the child', () =>
    expect(out('consent')).toContain('We couldn’t confirm you’re Maya’s parent. No device can connect until we do'));
  it('expired with no child picked yet', () =>
    expect(text(renderToStaticMarkup(<ApprovalOutcome t={en} outcome="expired" />))).toContain('This code expired. Start again on your child’s computer.'));
});

describe('French (AC5, shared DoD 4)', () => {
  it('the question, the statement and the outcome come from the FR catalogue', () => {
    const out = text(form({ childId: 'c-maya', attested: false, nearby: false }, req({ network_matches: false }), fr));
    expect(out).toContain('Est-ce bien le code ABCD-EFGH ?');
    expect(out).toContain('Cet ordinateur est utilisé par mon enfant, Maya, qui a moins de 18 ans');
    expect(out).toContain('Approuver');
    expect(out).not.toMatch(/Is this code|Approve|who is under 18/);
    expect(text(renderToStaticMarkup(<ApprovalOutcome t={fr} outcome="approved" childName="Maya" />))).toContain('L’ordinateur de Maya est connecté.');
  });
});
