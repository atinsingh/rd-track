import { z } from 'zod';
import { REQUEST_KINDS, REQUEST_STATUSES, requestNote, type RequestKind } from './device-requests';

/**
 * Answers and reads of a child's requests (OK-123, OK-160; FR-34, FR-36, FR-45; architecture
 * §5.2, §5.3, §6.4).
 *
 * - `POST /v1/family/requests/:id/answer` takes `requestAnswer` and returns a `RequestDTO`.
 *   The first parent's answer wins; a later one is 409 `already_answered` with
 *   `alreadyAnsweredDetails`; an expired request is 410 `request_expired`.
 * - `GET /v1/family/requests?status=&child=` (the parents' list, OK-124) and
 *   `GET /v1/device/requests` (the child's device, OK-125) both return a `RequestList`, built
 *   by one builder (`visibility.shapeRequest`), so the device sees what the parents see
 *   (FR-45; OK-139 asserts parity).
 *
 * A request is shown **as asked** for every tier (PRD §5.9, "The child's own requests": the
 * teen chose to send it): the note and the target are in the DTO for a teen too. They go
 * nowhere else: no email, push or log carries them (FR-39).
 *
 * Shared fixtures: `agent/crates/rd-agent-core/tests/fixtures/request-answer.v1.json` and
 * `device-request-list.v1.json`.
 */

/** A parent's decision (FR-36). "Talk about it" (`talk`, FR-35b, E2) joins later, additively. */
export const REQUEST_DECISIONS = ['approve', 'not_now'] as const;
export type RequestDecision = (typeof REQUEST_DECISIONS)[number];

const answerMinutes = z.union([z.literal(15), z.literal(30), z.literal(60)]);

/**
 * The answer body. `minutes` is the parent's choice (+15, +30 or +60), not necessarily what was
 * asked; it goes with an `approve` of `more_time` only (`answerMismatch` checks the kind).
 */
export const requestAnswer = z
  .strictObject({
    decision: z.enum(REQUEST_DECISIONS),
    minutes: answerMinutes.optional(),
    /** To the child (FR-36), shown on their device; never emailed or logged. */
    note: requestNote.optional(),
  })
  .superRefine((b, ctx) => {
    if (b.decision === 'not_now' && b.minutes !== undefined) ctx.addIssue({ code: 'custom', path: ['minutes'], message: 'no minutes with not_now' });
  });
export type RequestAnswer = z.infer<typeof requestAnswer>;

/**
 * Where an answer does not fit the request's kind, or null: an `approve` of `more_time` needs
 * `minutes`; an `approve` of anything else takes none (the server answers 400 at that path).
 */
export function answerMismatch(kind: RequestKind, body: RequestAnswer): 'minutes' | null {
  if (body.decision !== 'approve') return null;
  if (kind === 'more_time') return body.minutes === undefined ? 'minutes' : null;
  return body.minutes === undefined ? null : 'minutes';
}

const instant = z.iso.datetime({ offset: true });

/** What the parent answered: minutes only for an approved `more_time`. */
export const requestAnswerDTO = z.object({ decision: z.enum(REQUEST_DECISIONS), minutes: z.int().optional() });

/**
 * One request, for the parents and for the child's device alike. Optional fields are absent,
 * never null. `status` is the effective one: open past `expires_at` reads `expired`.
 */
export const requestDTO = z.object({
  id: z.uuid(),
  child_id: z.uuid(),
  kind: z.enum(REQUEST_KINDS),
  minutes: z.int().optional(),
  target: z.string().optional(),
  /** The child's own note, as asked. */
  note: z.string().optional(),
  status: z.enum(REQUEST_STATUSES),
  created_at: instant,
  expires_at: instant,
  answer: requestAnswerDTO.optional(),
  /** The answering parent's note to the child. */
  note_from_parent: z.string().optional(),
  /** The answering parent's display name ("Your parent said yes" is the device's wording). */
  answered_by_name: z.string().optional(),
  answered_at: instant.optional(),
  /** OK-163b: a `removal` request names the device it came from ("Review" opens Allow removal for it). */
  device_id: z.uuid().optional(),
  device_name: z.string().optional(),
});
export type RequestDTO = z.infer<typeof requestDTO>;

/** Newest first. */
export const requestList = z.object({ items: z.array(requestDTO) });
export type RequestList = z.infer<typeof requestList>;

/**
 * The parents' list filter: `open` (open or talking, not past expiry), `answered` (approved or
 * not now), `expired`; none means all of the last 90 days (the retention, architecture §4.3).
 */
export const REQUEST_LIST_FILTERS = ['open', 'answered', 'expired'] as const;
export const familyRequestsQuery = z.strictObject({
  status: z.enum(REQUEST_LIST_FILTERS).optional(),
  child: z.uuid().optional(),
});
export type FamilyRequestsQuery = z.infer<typeof familyRequestsQuery>;

/** `details` of the 409 `already_answered`: who answered first and what, `answer` in the reader's language. */
export const alreadyAnsweredDetails = z.object({
  answered_by_name: z.string(),
  answer: z.string(),
  decision: z.enum(REQUEST_DECISIONS),
  minutes: z.int().optional(),
  answered_at: instant,
});
export type AlreadyAnsweredDetails = z.infer<typeof alreadyAnsweredDetails>;

