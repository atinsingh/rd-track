import type { LinkRequestView } from '@openkin/contracts';
import type { ApiError } from './api';

/**
 * The family's `/connect` approval (OK-109b; PRD FR-18, FR-78): pure rules the page renders.
 * The parent checks the code on the computer in front of them, picks the child and attests
 * that the computer is used by that child, who is under 18.
 */

/** "A B C D E F G H": what a screen reader says for "ABCD-EFGH", one character at a time (AC5). */
export function spokenCode(code: string): string {
  return code.replace(/[^A-Za-z0-9]/g, '').toUpperCase().split('').join(' ');
}

export interface ApprovalChoice {
  /** The child picked ('' for none yet). */
  childId: string;
  /** "This computer is used by my child, <Name>, who is under 18" is ticked. */
  attested: boolean;
  /** "Yes, I'm sitting in front of it", asked only when the networks differ (AC2). */
  nearby: boolean;
}

/** Approve is on once a child of this request is picked, the statement ticked and, on another network, presence confirmed. */
export function canApprove(req: Pick<LinkRequestView, 'children' | 'network_matches'>, c: ApprovalChoice): boolean {
  return req.children.some((x) => x.id === c.childId) && c.attested && (req.network_matches || c.nearby);
}

/** A different child un-ticks the statement: it named the other child. */
export function pickChild(c: ApprovalChoice, childId: string): ApprovalChoice {
  return childId === c.childId ? c : { ...c, childId, attested: false };
}

/** What `rd.my.approveLink` sends for a family (OK-109a AC3): the child and the attestation. */
export function approvalBody(req: Pick<LinkRequestView, 'statement_version'>, c: ApprovalChoice) {
  // `nearby`: the parent's "it is in front of me" on another network, which the server checks too (CR2b-9).
  return { childId: c.childId, attestation: { confirmed: true, statement_version: req.statement_version }, ...(c.nearby ? { nearby: true as const } : {}) };
}

/** How a refused approval reads: the 5-minute code ran out, consent is missing, or as the server says. */
export function approvalFailure(e: ApiError | null | undefined): 'expired' | 'consent' | 'other' | null {
  if (!e) return null;
  if (e.code === 'link_expired') return 'expired';
  if (e.code === 'consent_required') return 'consent';
  return 'other';
}
