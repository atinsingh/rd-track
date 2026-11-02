import { describe, expect, it } from 'vitest';
import type {
  ActivityCategoryDTO,
  ChildCardDTO,
  AlertCategoryDTO,
  ChildDayCategoryDTO,
  FamilyExportCategoryDTO,
  NotificationCategoryDTO,
  SummaryCategoryDTO,
  TodayCardCategoryDTO,
} from '@openkin/contracts';
import { FORBIDDEN_CATEGORY_FIELDS } from '../src/modules/visibility';

/**
 * OK-105a AC2: a type-level test. The category variant of every surface's DTO has no field
 * that could carry an app, a site, a title, a browser or a blocked target, at any depth.
 * Adding one makes `pnpm typecheck` fail on this file.
 */
type Forbidden = 'apps' | 'app' | 'sites' | 'domain' | 'videos' | 'title' | 'browser' | 'target';
type Elem<T> = T extends readonly (infer E)[] ? E : T;
type DeepKeys<T> = T extends object ? { [K in keyof T & string]: K | DeepKeys<Elem<NonNullable<T[K]>>> }[keyof T & string] : never;
type NoForbidden<T> = Extract<DeepKeys<T>, Forbidden> extends never ? true : false;

const today: NoForbidden<TodayCardCategoryDTO> = true;
const day: NoForbidden<ChildDayCategoryDTO> = true;
const activity: NoForbidden<ActivityCategoryDTO> = true;
const alert: NoForbidden<AlertCategoryDTO> = true;
const notification: NoForbidden<NotificationCategoryDTO> = true;
const summary: NoForbidden<SummaryCategoryDTO> = true;
const exported: NoForbidden<FamilyExportCategoryDTO> = true;
// A teen's Today card (OK-121 follow-up): its open requests carry no note and no target either.
type TeenCard = Extract<ChildCardDTO, { tier: 'category' }>;
const teenCard: NoForbidden<TeenCard> = true;
const teenRequestFields: Extract<keyof TeenCard['open_requests'][number], 'note' | 'target'> extends never ? true : false = true;

// And an object literal can't sneak one in.
const card: TodayCardCategoryDTO = {
  tier: 'category',
  child_id: 'c',
  date: '2026-11-02',
  used_minutes: 1,
  categories: [],
  // @ts-expect-error a category-tier card has no apps
  apps: [],
};

describe('OK-105a AC2 typed DTO unions', () => {
  it('compiles only if no category variant can carry a forbidden field', () => {
    expect([today, day, activity, alert, notification, summary, exported, teenCard, teenRequestFields]).toEqual([true, true, true, true, true, true, true, true, true]);
    expect(card.tier).toBe('category');
    const listed: readonly string[] = FORBIDDEN_CATEGORY_FIELDS satisfies readonly Forbidden[];
    expect([...listed].sort()).toEqual(['app', 'apps', 'browser', 'domain', 'sites', 'target', 'title', 'videos']);
  });
});
