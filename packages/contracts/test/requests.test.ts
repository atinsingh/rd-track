import { describe, expect, it } from 'vitest';
import {
  REQUEST_DECISIONS,
  REQUEST_LIST_FILTERS,
  answerMismatch,
  familyRequestsQuery,
  requestAnswer,
  requestDTO,
  requestList,
} from '../src/index';
// The shared fixtures rd-agent-core's serde types also read (OK-125): JSON imports.
import list from '../../../openkin-agent/crates/rd-agent-core/tests/fixtures/device-request-list.v1.json';
import answer from '../../../openkin-agent/crates/rd-agent-core/tests/fixtures/request-answer.v1.json';

const paths = (issues: { path: PropertyKey[]; keys?: string[] }[]) =>
  issues.flatMap((i) => [i.path.join('.'), ...(i.keys ?? []).map((k) => [...i.path, k].join('.'))]);

/** OK-123 (FR-36; architecture §5.2, §6.4): a parent's answer to a child's request. */
describe('request answer (OK-123)', () => {
  it('accepts every valid body of the shared fixture', () => {
    for (const v of answer.valid) {
      const r = requestAnswer.safeParse(v.body);
      expect(r.success, `${v.name}: ${JSON.stringify(r.error?.issues)}`).toBe(true);
      expect(answerMismatch(v.kind as 'more_time', r.data!), v.name).toBeNull();
    }
  });

  it('refuses every invalid body, at the path the fixture names', () => {
    for (const v of answer.invalid) {
      const r = requestAnswer.safeParse(v.body);
      expect(r.success, v.name).toBe(false);
      expect(paths(r.error!.issues as never), v.name).toContain(v.path);
    }
  });

  it('a body that does not fit the request’s kind is refused at `minutes`', () => {
    for (const v of answer.kind_mismatch) {
      const body = requestAnswer.parse(v.body);
      expect(answerMismatch(v.kind as 'more_time', body), v.name).toBe(v.path);
    }
  });

  it('names the decisions: “Talk about it” joins with FR-35b, additively', () => {
    expect(REQUEST_DECISIONS).toEqual(['approve', 'not_now']);
  });

  it('the fixture response is a RequestDTO, the same shape as the device read', () => {
    expect(requestDTO.parse(answer.response)).toMatchObject({ status: 'approved', answer: { decision: 'approve', minutes: 15 } });
  });
});

/** OK-160 (FR-34, FR-36, FR-45): the device's read of its own requests, the parents' list shape. */
describe('request list (OK-160)', () => {
  it('parses every valid body of the shared fixture; unknown fields are ignored', () => {
    for (const v of list.valid) {
      const r = requestList.safeParse(v.body);
      expect(r.success, `${v.name}: ${JSON.stringify(r.error?.issues)}`).toBe(true);
    }
  });

  it('refuses every invalid body, at the path the fixture names', () => {
    for (const v of list.invalid) {
      const r = requestList.safeParse(v.body);
      expect(r.success, v.name).toBe(false);
      expect(paths(r.error!.issues as never), v.name).toContain(v.path);
    }
  });

  it('the parents’ list filters by status group and child', () => {
    expect(REQUEST_LIST_FILTERS).toEqual(['open', 'answered', 'expired']);
    expect(familyRequestsQuery.parse({})).toEqual({});
    expect(familyRequestsQuery.parse({ status: 'open', child: '6f1c2c1e-0000-4000-8000-0000000000c1' })).toMatchObject({ status: 'open' });
    expect(familyRequestsQuery.safeParse({ status: 'talking' }).success).toBe(false);
    expect(familyRequestsQuery.safeParse({ child: 'maya' }).success).toBe(false);
  });
});
