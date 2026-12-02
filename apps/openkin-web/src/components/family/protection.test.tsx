import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { FamilyDeviceDTO } from '@rd/contracts';
import { Sheet } from '@/components/hig/Sheet';
import { AllowRemovalView } from './AllowRemovalSheet';
import { ProtectionList } from './ProtectionList';
import { StepUpSheet } from './StepUpSheet';

/**
 * OK-164 (PRD FR-7, FR-87, NFR-21, NFR-22; boards Protection and AllowRemoval): render tests on
 * the server markup. The axe pass and the flows run in tests/e2e/specs/removal-protection.spec.ts.
 */
const html = (node: React.ReactElement) => renderToStaticMarkup(node);
const count = (s: string, re: RegExp) => (s.match(re) ?? []).length;
const noop = () => undefined;
const tz = 'America/Toronto';
const now = Date.parse('2026-11-02T15:00:00Z');

const dev = (over: Partial<FamilyDeviceDTO> = {}): FamilyDeviceDTO => ({
  id: 'd1',
  child_id: 'c1',
  child_name: 'Maya',
  name: 'Maya’s MacBook',
  os: 'macos',
  removal_protection: 'on',
  protection: 'protected',
  effective: 'on',
  turned_off_at: null,
  parent_code: true,
  removal_allowed_until: null,
  last_seen_at: null,
  online: false,
  ...over,
});

describe('Sheet (design-system.md §2: HIG sheet)', () => {
  const out = html(
    <Sheet open onClose={noop} title="Allow removal?" footer={<button type="button">Allow for 10 minutes</button>}>
      <p>Body</p>
    </Sheet>,
  );
  it('is a modal dialog named by its title, with a decorative grabber', () => {
    const id = /<dialog[^>]*aria-labelledby="([^"]+)"/.exec(out)?.[1];
    expect(id).toBeTruthy();
    expect(out).toMatch(new RegExp(`<h2[^>]*id="${id}"[^>]*>Allow removal\\?</h2>`));
    expect(out).toMatch(/<span[^>]*aria-hidden="true"[^>]*data-grabber/);
  });
  it('has Cancel leading the title bar, and the confirming action at the bottom (NFR-21)', () => {
    expect(out.indexOf('>Cancel</button>')).toBeGreaterThan(-1);
    expect(out.indexOf('>Cancel</button>')).toBeLessThan(out.indexOf('<h2'));
    expect(out.indexOf('Allow for 10 minutes')).toBeGreaterThan(out.indexOf('Body'));
  });
  it('renders nothing inside while closed: nothing shown stays in the page', () => {
    const closed = html(
      <Sheet open={false} onClose={noop} title="Parent code">
        <p>12345678</p>
      </Sheet>,
    );
    expect(closed).not.toContain('12345678');
  });
});

describe('StepUpSheet ("Confirm it’s you", AC3)', () => {
  it('asks for the password, with a filled Confirm button', () => {
    const out = html(<StepUpSheet open mfa={false} busy={false} error={null} onSubmit={noop} onCancel={noop} />);
    expect(out).toContain('Confirm it’s you');
    expect(out).toMatch(/<input[^>]*type="password"[^>]*autoComplete="current-password"|<input[^>]*autoComplete="current-password"[^>]*type="password"/i);
    expect(out).toMatch(/<button[^>]*type="submit"[^>]*>Confirm<\/button>/);
    expect(out).not.toContain('one-time-code');
  });
  it('asks for the MFA code too when the account has MFA', () => {
    const out = html(<StepUpSheet open mfa busy={false} error={null} onSubmit={noop} onCancel={noop} />);
    expect(out).toMatch(/autoComplete="one-time-code"/i);
    expect(out).toContain('Code from your authenticator app');
  });
  it('shows a failed try as an alert', () => {
    const out = html(<StepUpSheet open mfa={false} busy={false} error="That isn’t right. Try again." onSubmit={noop} onCancel={noop} />);
    expect(out).toMatch(/role="alert"[^>]*>That isn’t right\. Try again\./);
  });
});

describe('ProtectionList (the Protection board, AC1, AC5)', () => {
  const devices = [
    dev(),
    dev({ id: 'd2', name: 'Maya’s PC', os: 'windows', protection: 'not_protected', removal_protection: 'off' }),
    dev({ id: 'd3', child_id: 'c2', child_name: 'Sam', name: 'Sam’s laptop', os: 'windows', protection: 'turned_off', removal_protection: 'off', turned_off_at: '2026-11-02T14:00:00Z' }),
  ];
  const out = html(<ProtectionList devices={devices} locked={null} tz={tz} now={now} onToggle={noop} onAllow={noop} onShowCode={noop} />);

  it('one section per child, named by the child', () => {
    expect(out).toMatch(/<h2[^>]*>Maya<\/h2>/);
    expect(out).toMatch(/<h2[^>]*>Sam<\/h2>/);
  });
  it('a protected device reads "On", with Allow removal and Turn off naming the device', () => {
    expect(out).toContain('Protected. Only a parent can remove Clearkin from Maya’s account.');
    expect(out).toMatch(/aria-label="Allow removal of Clearkin from Maya’s MacBook"/);
    expect(out).toMatch(/aria-label="Turn off removal protection for Maya’s MacBook"/);
  });
  it('CCb-1: a computer whose protection is on but can’t be held reads "Not supported yet", never a checked "On"', () => {
    const one = html(<ProtectionList devices={[dev({ effective: 'unsupported' })]} locked={null} tz={tz} now={now} onToggle={noop} onAllow={noop} onShowCode={noop} />);
    expect(one).toContain('Not supported on this computer yet.');
    expect(one).toContain('Not supported yet');
    expect(one).not.toMatch(/>On</);
    expect(one).not.toContain('Protected.');
    // The parent can still turn it off or allow a removal.
    expect(one).toMatch(/aria-label="Turn off removal protection for Maya’s MacBook"/);
    expect(out).toMatch(/>On</);
  });
  it('a device that is not protected has "Turn on", naming the device', () => {
    expect(out).toMatch(/<button[^>]*aria-label="Turn on removal protection for Maya’s PC"[^>]*>Turn on<\/button>/);
    expect(out).toMatch(/aria-label="Turn on removal protection for Sam’s laptop"/);
    expect(out).toContain('Not protected yet. Maya can remove Clearkin from this device.');
    expect(out).toMatch(/Turned off [^<]+\. Sam can remove Clearkin from this device\./);
  });
  it('the parent-code section offers "Show a one-time parent code" for each protected device', () => {
    expect(out).toMatch(/<h2[^>]*>Your parent code<\/h2>/);
    expect(count(out, />Show a one-time parent code</g)).toBe(1);
    // Its name is its visible text, label then device (axe label-content-name-mismatch).
    expect(out).toMatch(/<button type="button"[^>]*>(?:(?!aria-label)[^>])*?<span[^>]*>Show a one-time parent code<\/span><span[^>]*>Maya’s MacBook<\/span>/);
    expect(out).not.toMatch(/aria-label="Show a one-time parent code/);
  });
  it('while consent is revoked: every switch to on is disabled, with the reason', () => {
    const locked = html(<ProtectionList devices={devices.map((d) => ({ ...d, removal_protection: 'off' as const, protection: 'not_protected' as const }))} locked="consent" tz={tz} now={now} onToggle={noop} onAllow={noop} onShowCode={noop} />);
    expect(count(locked, /<button[^>]*disabled=""[^>]*>Turn on<\/button>/g)).toBe(3);
    expect(locked).toContain('Removal protection stays off while your consent isn’t confirmed.');
  });
  it('AC6: names no app or setting a child tried — no attempt kind anywhere', () => {
    expect(out).not.toMatch(/uninstall|stop_service|extension|device_admin|vpn|permission/i);
  });
  it('an empty family says there are no devices yet', () => {
    expect(html(<ProtectionList devices={[]} locked={null} tz={tz} now={now} onToggle={noop} onAllow={noop} onShowCode={noop} />)).toContain('No devices yet');
  });
});

describe('AllowRemovalView (the AllowRemoval board, AC2, AC4)', () => {
  const base = { device: dev(), tz, now, busy: false, error: null, onChoose: noop, onConfirm: noop, onClose: noop };
  it('choose: two options, the allow one first and selected; the filled bottom button follows the choice', () => {
    const out = html(<AllowRemovalView {...base} choice="allow" phase={{ kind: 'choose' }} />);
    expect(count(out, /type="radio"/g)).toBe(2);
    expect(out).toMatch(/<input[^>]*type="radio"[^>]*checked=""[^>]*value="allow"|<input[^>]*value="allow"[^>]*checked=""/);
    expect(out.indexOf('Allow for 10 minutes on this device')).toBeLessThan(out.indexOf('Show a one-time parent code'));
    expect(out).toMatch(/<button[^>]*>Allow for 10 minutes<\/button>/);
    expect(out).toContain('Don’t allow');
    expect(out).toContain('Removing Clearkin ends rules on Maya’s MacBook only.');
    const code = html(<AllowRemovalView {...base} choice="code" phase={{ kind: 'choose' }} />);
    expect(code).toMatch(/<button[^>]*>Show a one-time parent code<\/button>/);
  });
  it('iOS: allow only, with the Family Sharing line, and no code anywhere (AC4)', () => {
    const out = html(<AllowRemovalView {...base} device={dev({ os: 'ios', parent_code: false })} choice="allow" phase={{ kind: 'choose' }} />);
    expect(out).not.toContain('parent code');
    expect(out).not.toContain('type="radio"');
    expect(out).toContain('On iPhone and iPad, Apple asks a parent or guardian in Family Sharing to approve.');
  });
  it('allowed: shows the expiry', () => {
    const out = html(<AllowRemovalView {...base} choice="allow" phase={{ kind: 'allowed', until: '2026-11-02T15:10:00Z' }} />);
    expect(out).toMatch(/role="status"[^>]*>.*Removal allowed until 10:10/s);
    expect(out).toMatch(/>Done<\/button>/);
  });
  it('code: 8 digits, a countdown, and the next code when given', () => {
    const codes = { code: '12345678', counter: 1, expires_at: '2026-11-02T15:09:00.000Z', next: { code: '87654321', counter: 2, expires_at: '2026-11-02T15:19:00.000Z' } };
    const out = html(<AllowRemovalView {...base} choice="code" phase={{ kind: 'code', codes }} />);
    expect(out).toContain('1234 5678');
    expect(out).toContain('Expires in 09:00');
    expect(out).toContain('8765 4321');
    expect(out).toMatch(/Next code, from 10:09/);
    const one = html(<AllowRemovalView {...base} choice="code" phase={{ kind: 'code', codes: { code: '12345678', counter: 1, expires_at: '2026-11-02T15:09:00.000Z' } }} />);
    expect(one).not.toContain('Next code');
  });
  it('an expired code is gone, with a way to show a new one', () => {
    const out = html(<AllowRemovalView {...base} now={Date.parse('2026-11-02T15:30:00Z')} choice="code" phase={{ kind: 'code', codes: { code: '12345678', counter: 1, expires_at: '2026-11-02T15:09:00.000Z' } }} />);
    expect(out).not.toContain('1234 5678');
    expect(out).toContain('This code has expired.');
  });
});
