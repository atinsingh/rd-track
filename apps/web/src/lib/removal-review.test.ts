import { afterEach, describe, expect, it, vi } from 'vitest';
import { rd } from './api';
import { removalReview, reviewHref } from './removal';

/**
 * Batch 2b gate, code counsel CCc-6 (CC-9): "Review, then Allow" answers the child's removal
 * request in the same transaction as the approval. Review links to Protection with the device
 * and the request; the page opens the Allow sheet on that device, and the sheet's approval (or
 * code view) carries `request_id`.
 */
describe('CCc-6 Review links the request to Protection', () => {
  it('Review → /family/protection?device=<device>&request=<request>', () => {
    expect(reviewHref({ id: 'r1', device_id: 'd1' })).toBe('/family/protection?device=d1&request=r1');
    // A request with no device (an older one): Protection without a target.
    expect(reviewHref({ id: 'r1' })).toBe('/family/protection');
  });

  it('the page reads its target from the URL (and ignores what isn’t an id)', () => {
    expect(removalReview(new URLSearchParams('device=d1&request=r1'))).toEqual({ deviceId: 'd1', requestId: 'r1' });
    expect(removalReview(new URLSearchParams('device=d1'))).toEqual({ deviceId: 'd1' });
    expect(removalReview(new URLSearchParams('request=r1'))).toBeNull();
    expect(removalReview(new URLSearchParams(''))).toBeNull();
  });
});

describe('CCc-6 the approval and the code view send request_id', () => {
  afterEach(() => vi.unstubAllGlobals());
  const capture = () => {
    const calls: { url: string; body: unknown }[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
        return new Response(JSON.stringify({ device_id: 'd1', approved_at: 'x', expires_at: 'y', code: '12345678', counter: 1 }), { status: 200, headers: { 'content-type': 'application/json' } });
      }),
    );
    return calls;
  };

  it('approveRemoval(device, request) posts {request_id}; without one, no body field', async () => {
    const calls = capture();
    await rd.family.approveRemoval('d1', 'r1');
    await rd.family.approveRemoval('d1');
    expect(calls[0]).toMatchObject({ url: expect.stringContaining('/v1/family/devices/d1/removal-approvals'), body: { request_id: 'r1' } });
    expect(calls[1]!.body ?? {}).toEqual({});
  });

  it('removalCode(device, request) posts {request_id}', async () => {
    const calls = capture();
    await rd.family.removalCode('d1', 'r1');
    expect(calls[0]).toMatchObject({ url: expect.stringContaining('/v1/family/devices/d1/removal-code'), body: { request_id: 'r1' } });
  });
});
