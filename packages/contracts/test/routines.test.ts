import { describe, expect, it } from 'vitest';
import { ROUTINE_SAME_TIMES, partialFamilyRulesSchema, routineSchema } from '../src/family';

/** OK-127 AC3 (PRD FR-23): a routine needs an end time different from its start. */
const bedtime = { id: 'bedtime', kind: 'bedtime', name: 'Bedtime', days: ['mon'], start: '20:30', end: '07:00', allow_apps: [] };

describe('OK-127 routines', () => {
  it('accepts a routine across midnight (20:30–07:00)', () => {
    expect(routineSchema.safeParse(bedtime).success).toBe(true);
  });

  it('refuses an end equal to the start, at the routine’s end field', () => {
    const r = partialFamilyRulesSchema.safeParse({ routines: [{ ...bedtime, end: '20:30' }] });
    expect(r.success).toBe(false);
    expect(r.error!.issues[0]).toMatchObject({ path: ['routines', 0, 'end'], message: ROUTINE_SAME_TIMES });
  });
});
