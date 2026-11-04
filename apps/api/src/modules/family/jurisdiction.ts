import { JURISDICTION_CODE } from '@openkin/contracts';
import { many, one, type Queryable } from '../../db/pool';

/**
 * Rules per place (OK-104, FR-4, FR-13): `jurisdiction_rules` holds a row per ISO code with a
 * fallback chain (`CA-QC → CA → ZZ`, `FR → EU → ZZ`); a NULL field inherits from the parent,
 * and an unlisted code gets its country's rules, else the `ZZ` defaults.
 */
export interface JurisdictionRow {
  code: string;
  parent_code: string | null;
  teen_age: number | null;
  vpc_methods: string[] | null;
  youtube_titles: boolean | null;
  teen_ack_blocking: boolean | null;
}

export interface ResolvedJurisdiction {
  /** The listed code the rules start from (`ZZ` for an unlisted country). */
  code: string;
  chain: string[];
  teen_age: number;
  vpc_methods: string[];
  youtube_titles: boolean;
  teen_ack_blocking: boolean;
}

const FIELDS = ['teen_age', 'vpc_methods', 'youtube_titles', 'teen_ack_blocking'] as const;

export function resolveJurisdiction(rows: readonly JurisdictionRow[], code: string): ResolvedJurisdiction {
  const by = new Map(rows.map((r) => [r.code, r]));
  const country = code.split('-')[0]!;
  const start = JURISDICTION_CODE.test(code) && by.has(code) ? code : by.has(country) ? country : 'ZZ';
  const chain: string[] = [];
  for (let c: string | null = start; c && !chain.includes(c) && chain.length < 8; c = by.get(c)?.parent_code ?? null) chain.push(c);
  const pick = <K extends (typeof FIELDS)[number]>(k: K) => {
    for (const c of chain) {
      const v = by.get(c)?.[k];
      if (v !== null && v !== undefined) return v;
    }
    const zz = by.get('ZZ')?.[k];
    if (zz === null || zz === undefined) throw new Error(`jurisdiction_rules has no ZZ default for ${k}`);
    return zz;
  };
  return {
    code: start,
    chain,
    teen_age: pick('teen_age') as number,
    vpc_methods: pick('vpc_methods') as string[],
    youtube_titles: pick('youtube_titles') as boolean,
    teen_ack_blocking: pick('teen_ack_blocking') as boolean,
  };
}

export async function jurisdictionRules(q: Queryable, code: string): Promise<ResolvedJurisdiction> {
  const rows = await many<JurisdictionRow>(q, 'SELECT code, parent_code, teen_age, vpc_methods, youtube_titles, teen_ack_blocking FROM jurisdiction_rules');
  return resolveJurisdiction(rows, code);
}

/**
 * Whether a child's YouTube titles are stored and shown (LQ-2, FR-43b, NFR-18 (e); code review 2
 * CR2c-3): the child's own flag (set from the region at creation, OK-140, so a region turning on
 * later never turns a child on by itself) AND the region's flag now — the regional kill switch:
 * counsel's answer applies per region with no code change (ingestion drops titles, reads hide
 * them). Ingestion, the activity read (and its device mirror) and the transparency use it.
 */
export async function youtubeTitlesOn(q: Queryable, childId: string): Promise<boolean> {
  const c = await one<{ youtube_titles: boolean; jurisdiction: string }>(q, 'SELECT youtube_titles, jurisdiction FROM child_profiles WHERE user_id = $1', [childId]);
  if (!c?.youtube_titles) return false;
  return (await jurisdictionRules(q, c.jurisdiction)).youtube_titles;
}
