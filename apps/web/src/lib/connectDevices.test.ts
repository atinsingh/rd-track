import { describe, expect, it } from 'vitest';
import type { PlatformAvailability } from '@openkin/contracts';
import { translate, type Translate } from './i18n';
import { POLL_MS, agoLabel, deviceLine, devicesLine, platformOptions, type ConnectDevice } from './connectDevices';

/**
 * OK-145 (PRD FR-17, FR-18; board ConnectDevices.dc.html): the four options and their status,
 * the devices line ("MacBook online · Windows laptop last seen 2 h ago") and the poll interval.
 */
const en: Translate = (k, v) => translate('en', k, v);
const fr: Translate = (k, v) => translate('fr', k, v);
const NOW = Date.parse('2026-11-03T15:00:00Z');
const ago = (min: number) => new Date(NOW - min * 60_000).toISOString();
const R1: PlatformAvailability = { computer: 'available', android: 'coming_soon', ios: 'coming_soon', chromebook: 'coming_later' };
const mac: ConnectDevice = { id: 'd1', name: 'MacBook', os: 'macos', online: true, last_seen_at: ago(1) };
const pc: ConnectDevice = { id: 'd2', name: 'Windows laptop', os: 'windows', online: false, last_seen_at: ago(120) };

describe('the devices line (AC3)', () => {
  it('reads "MacBook online · Windows laptop last seen 2 h ago"', () => {
    expect(devicesLine(en, [mac, pc], NOW)).toBe('MacBook online · Windows laptop last seen 2 h ago');
  });

  it('says how long ago in minutes, hours or days, and when a device was never seen', () => {
    expect(agoLabel(en, ago(0.5), NOW)).toBe('just now');
    expect(agoLabel(en, ago(25), NOW)).toBe('25 min ago');
    expect(agoLabel(en, ago(60 * 26), NOW)).toBe('1 day ago');
    expect(agoLabel(en, ago(60 * 24 * 3), NOW)).toBe('3 days ago');
    expect(deviceLine(en, { ...pc, last_seen_at: null }, NOW)).toBe('Windows laptop connected, not seen yet');
  });

  it('is in French', () => {
    expect(devicesLine(fr, [mac, pc], NOW)).toBe('MacBook en ligne · Windows laptop vu il y a 2 h');
  });
});

describe('the four options (AC1, AC6)', () => {
  it('in R1: the computer can connect; Android and iPhone are coming soon; Chromebook later', () => {
    const o = platformOptions(en, R1, []);
    expect(o.map((x) => x.name)).toEqual([
      'Mac or Windows computer, not connected',
      'Android phone or tablet, coming soon',
      'iPhone or iPad, coming soon',
      'Chromebook, coming later',
    ]);
    expect(o.map((x) => x.detail)).toEqual(['Download it, then sign in with your browser', 'From Google Play', 'Uses Apple Screen Time', 'Coming later']);
    expect(o.map((x) => x.available)).toEqual([true, false, false, false]);
  });

  it('a connected computer reads "Connected" with its devices line', () => {
    const [computer] = platformOptions(en, R1, [mac, pc], NOW);
    expect(computer).toMatchObject({ name: 'Mac or Windows computer, connected', status: 'Connected', connected: true, detail: 'MacBook online · Windows laptop last seen 2 h ago' });
  });

  it('a flag turned on changes the label: Android from Google Play, not connected', () => {
    const o = platformOptions(en, { ...R1, android: 'available' }, []);
    expect(o[1]).toMatchObject({ name: 'Android phone or tablet, not connected', detail: 'From Google Play', available: true });
  });

  it('an Android device counts for Android, not for the computer', () => {
    const o = platformOptions(en, { ...R1, android: 'available' }, [{ ...mac, id: 'a', name: 'Pixel', os: 'android' }], NOW);
    expect(o[0]!.connected).toBe(false);
    expect(o[1]).toMatchObject({ connected: true, name: 'Android phone or tablet, connected' });
  });

  it('is in French', () => {
    expect(platformOptions(fr, R1, []).map((x) => x.name)).toEqual([
      'Ordinateur Mac ou Windows, non connecté',
      'Téléphone ou tablette Android, bientôt offert',
      'iPhone ou iPad, bientôt offert',
      'Chromebook, plus tard',
    ]);
  });
});

describe('refreshing (AC4, S2-14)', () => {
  it('polls every 5 seconds while the page is visible', () => {
    expect(POLL_MS).toBe(5000);
  });
});
