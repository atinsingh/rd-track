import { describe, expect, it } from 'vitest';
import type { ChildCardDTO, TodayDTO } from '@openkin/contracts';

/**
 * OK-120 (with OK-105a AC2): the category variant of a Today child card — usage part and the
 * common part (budget, state, routine, devices, requests) — has no field that could carry an
 * app, a site, a title, a browser or a blocked target, at any depth. Adding one fails `tsc`.
 */
type Forbidden = 'apps' | 'app' | 'sites' | 'domain' | 'videos' | 'title' | 'browser' | 'target' | 'top_apps';
type Elem<T> = T extends readonly (infer E)[] ? E : T;
type DeepKeys<T> = T extends object ? { [K in keyof T & string]: K | DeepKeys<Elem<NonNullable<T[K]>>> }[keyof T & string] : never;
type NoForbidden<T> = Extract<DeepKeys<T>, Forbidden> extends never ? true : false;

const teenCard: NoForbidden<Extract<ChildCardDTO, { tier: 'category' }>> = true;
// The detail card does carry top apps (the check above is not vacuous).
const detailCard: NoForbidden<Extract<ChildCardDTO, { tier: 'detail' }>> = false;
const today: TodayDTO['children'][number]['tier'] = 'category';

describe('OK-120 ChildCardDTO', () => {
  it('compiles only if a teen’s card cannot carry apps, sites or titles', () => {
    expect([teenCard, detailCard, today]).toEqual([true, false, 'category']);
  });
});
