import { isApiError, type ApiError } from './api';
import type { MessageKey } from './i18n';

/**
 * Step-up (OK-164 AC3; PRD FR-87, RC14-2). Approving a removal, showing a parent code and
 * switching removal protection need a parent authentication at most 5 minutes old; otherwise
 * the API answers 403 `step_up_required`. The app then asks "Confirm it's you" and, after a
 * successful `POST /v1/auth/step-up`, retries the action once. Cancelling does nothing more.
 */

export type StepUpOutcome<T> = { done: true; value: T } | { done: false };

export const isStepUpRequired = (e: unknown): e is ApiError => isApiError(e) && e.status === 403 && e.code === 'step_up_required';

/**
 * Runs `action`; on `step_up_required` waits for `confirm` (true once the parent confirmed it is
 * them, false when they cancelled) and retries once. Any other error, or a second
 * `step_up_required`, is thrown.
 */
export async function runWithStepUp<T>(action: () => Promise<T>, confirm: () => Promise<boolean>): Promise<StepUpOutcome<T>> {
  try {
    return { done: true, value: await action() };
  } catch (e) {
    if (!isStepUpRequired(e)) throw e;
  }
  if (!(await confirm())) return { done: false };
  return { done: true, value: await action() };
}

/** The words for a failed "Confirm it's you"; null for errors described the usual way. */
export function stepUpErrorKey(e: ApiError): MessageKey | null {
  switch (e.code) {
    case 'step_up_failed':
      return 'rp.stepUp.wrong';
    case 'mfa_code_required':
      return 'rp.stepUp.needCode';
    case 'rate_limited':
      return 'rp.stepUp.tooMany';
    default:
      return null;
  }
}
