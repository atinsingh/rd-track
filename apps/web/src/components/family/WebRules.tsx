'use client';

import { useId, type ReactNode } from 'react';
import { CATEGORIES_IN_FORCE, LIST_SOURCE, WEB_CATEGORIES, type FamilyRules, type PartialFamilyRules, type WebFactCategory, type RuleGrantDTO, type WebCategoryKey } from '@openkin/contracts';
import { Checkbox } from '@/components/ui/Field';
import type { MessageKey, Translate } from '@/lib/i18n';
import { addApp, addError, addSites, appName, appsDiffer, appsSummary, effectiveWeb, resetApps, resetWeb, setWebField, webDiffers, webSummary } from '@/lib/webRules';
import { Differs } from './DailyBudget';
import { ListEditor } from './ListEditor';
import s from './ruleRows.module.css';

/**
 * One rule as a row of the board (Rules.dc.html: "Websites — Adult sites blocked · SafeSearch
 * on"): its title, "<Name> differs" on a child's tab when the child sets it, its summary, Reset to
 * family, and Edit, which opens its editor below the row. A region named by the title.
 */
export function RuleRow({
  t,
  title,
  detail,
  editLabel,
  open,
  onToggle,
  differs,
  childName = '',
  onReset,
  disabled,
  children,
}: {
  t: Translate;
  title: string;
  detail: string;
  editLabel: string;
  open: boolean;
  onToggle: () => void;
  differs: boolean;
  childName?: string;
  onReset?: () => void;
  disabled?: boolean;
  children?: ReactNode;
}) {
  const id = useId();
  return (
    <section className={s.row} aria-labelledby={`${id}-t`}>
      <div className={s.head}>
        <div className={s.text}>
          <h2 id={`${id}-t`} className={s.title}>
            {title}
          </h2>
          {differs ? <Differs t={t} name={childName} /> : null}
          <p className={s.detail}>{detail}</p>
        </div>
        <div className={s.actions}>
          {differs && onReset ? (
            <button type="button" className={s.plain} disabled={disabled} aria-describedby={`${id}-t`} onClick={onReset}>
              {t('fam.rules.resetFamily')}
            </button>
          ) : null}
          <button type="button" className={s.plain} aria-label={editLabel} aria-expanded={open} aria-controls={`${id}-b`} onClick={onToggle}>
            {t('fam.rules.edit')}
          </button>
        </div>
      </div>
      {open ? (
        <div id={`${id}-b`} className={s.body}>
          {children}
        </div>
      ) : null}
    </section>
  );
}

interface RuleProps {
  t: Translate;
  doc: PartialFamilyRules;
  base: FamilyRules;
  mode: 'family' | 'child';
  childName?: string;
  open: boolean;
  onToggle: () => void;
  onChange: (doc: PartialFamilyRules) => void;
  disabled?: boolean;
}

const CATEGORY_LABEL: Record<WebCategoryKey, MessageKey> = {
  block_adult: 'fam.web.adult',
  block_malware: 'fam.web.malware',
  block_phishing: 'fam.web.phishing',
  block_gambling: 'fam.web.gambling',
  block_social: 'fam.web.social',
};

/** Where a category is enforced, and whether it is in force yet (OK-1001). */
const CATEGORY_HINT: Record<'resolver' | 'openkin_list', Record<'on' | 'pending', MessageKey>> = {
  resolver: { on: 'fam.web.fromFilter', pending: 'fam.web.fromFilterPending' },
  openkin_list: { on: 'fam.web.fromList', pending: 'fam.web.fromListPending' },
};

/**
 * Websites (OK-128 AC1–AC4, OK-1001; FR-26): the categories with where each is enforced (the family
 * filter, or Openkin's lists for gambling and social media), SafeSearch, and the blocked and always-allowed sites.
 * A child's tab sets one setting at a time; the rest keep following the family.
 */
export function WebsitesRule({ protectedDomains, ...p }: RuleProps & { protectedDomains: readonly string[] }) {
  const { t, doc, base, mode, onChange, disabled } = p;
  const web = effectiveWeb(doc, base);
  const differs = mode === 'child' && webDiffers(doc);
  const list = (key: 'blocked_domains' | 'allowed_domains', label: string, hint: string | undefined, helpLines: readonly string[]) => (
    <ListEditor
      t={t}
      label={label}
      hint={hint}
      items={web[key]}
      empty={t('fam.web.noSites')}
      disabled={disabled}
      onAdd={(input) => {
        const r = addSites(web[key], input, helpLines);
        if (!r.ok) return addError(t, r, 'site');
        onChange(setWebField(doc, key, r.items));
        return { added: r.added };
      }}
      onRemove={(item) => onChange(setWebField(doc, key, web[key].filter((x) => x !== item)))}
    />
  );
  return (
    <RuleRow
      t={t}
      title={t('fam.rules.web')}
      detail={webSummary(t, web)}
      editLabel={t('fam.web.edit')}
      open={p.open}
      onToggle={p.onToggle}
      differs={differs}
      childName={p.childName}
      onReset={() => onChange(resetWeb(doc))}
      disabled={disabled}
    >
      <p className={s.intro}>{t('fam.rules.webIntro')}</p>
      <fieldset className={s.group} disabled={disabled}>
        <legend className={s.legend}>{t('fam.web.categories')}</legend>
        {WEB_CATEGORIES.map((c) => (
          <Checkbox
            key={c.key}
            label={t(CATEGORY_LABEL[c.key])}
            hint={t(CATEGORY_HINT[c.source][CATEGORIES_IN_FORCE.has(c.key.replace('block_', '') as WebFactCategory) ? 'on' : 'pending'])}
            checked={web[c.key] ?? false}
            onChange={(e) => onChange(setWebField(doc, c.key, e.target.checked))}
          />
        ))}
        {/* CC BY-SA 4.0 attribution for UT1's lists (OK-1001). */}
        <p className={s.note}>
          {t('fam.web.listCredit')}{' '}
          <a href={LIST_SOURCE.url} target="_blank" rel="noopener noreferrer">
            {t('fam.web.listCreditLink')}
          </a>
        </p>
      </fieldset>
      <Checkbox
        label={t('fam.rules.safeSearch')}
        hint={t('fam.rules.safeSearchHint')}
        checked={web.safe_search}
        disabled={disabled}
        onChange={(e) => onChange(setWebField(doc, 'safe_search', e.target.checked))}
      />
      <div className={s.lists}>
        {list('blocked_domains', t('fam.rules.blockedSites'), t('fam.rules.oneSite'), protectedDomains)}
        {list('allowed_domains', t('fam.rules.allowedSites'), t('fam.rules.allowedSitesHint'), [])}
      </div>
    </RuleRow>
  );
}

/**
 * Apps (OK-128 AC5; FR-24, FR-25): always-allowed and blocked apps by name, and time for one
 * app. An app can't be both blocked and always allowed (the API's 422 `rule_conflict`, said
 * here before anything is sent). Reset to family drops the child's three app lists together.
 */
export function AppsRule({ limits, ...p }: RuleProps & { limits?: ReactNode }) {
  const { t, doc, base, mode, onChange, disabled } = p;
  const value = <F extends 'blocked_apps' | 'always_allowed_apps' | 'app_limits'>(f: F): FamilyRules[F] => (doc[f] as FamilyRules[F] | undefined) ?? base[f];
  const rules = { blocked_apps: value('blocked_apps'), always_allowed_apps: value('always_allowed_apps'), app_limits: value('app_limits') };
  // One list at a time: the others keep following the family.
  const set = (patch: Partial<typeof rules>) => onChange({ ...doc, ...patch });
  const differs = mode === 'child' && appsDiffer(doc);
  const list = (key: 'always_allowed_apps' | 'blocked_apps', label: string, hint: string, other: 'always_allowed_apps' | 'blocked_apps') => (
    <ListEditor
      t={t}
      label={label}
      hint={hint}
      items={rules[key]}
      display={appName}
      empty={t('fam.apps.noApps')}
      disabled={disabled}
      onAdd={(input) => {
        const r = addApp(rules[key], input, rules[other], other === 'blocked_apps' ? 'blocked' : 'allowed');
        if (!r.ok) return addError(t, r, 'app');
        set({ [key]: r.items });
        return { added: r.added };
      }}
      onRemove={(item) => set({ [key]: rules[key].filter((x) => x !== item) })}
    />
  );
  return (
    <RuleRow
      t={t}
      title={t('fam.apps.title')}
      detail={appsSummary(t, rules)}
      editLabel={t('fam.apps.edit')}
      open={p.open}
      onToggle={p.onToggle}
      differs={differs}
      childName={p.childName}
      onReset={() => onChange(resetApps(doc))}
      disabled={disabled}
    >
      <div className={s.lists}>
        {list('always_allowed_apps', t('fam.apps.alwaysList'), t('fam.apps.alwaysHint'), 'blocked_apps')}
        {list('blocked_apps', t('fam.rules.blocked'), t('fam.apps.blockedHint'), 'always_allowed_apps')}
      </div>
      {limits}
    </RuleRow>
  );
}

/**
 * "Allowed after Maya asked" (OK-128 AC6): grants from approved requests, apart from the rules,
 * each with Remove (`DELETE …/grants/:id`, at once: it is not part of the rules' Save). A
 * request is shown as asked for every tier (PRD §5.9), so a teen's grants are listed too.
 */
export function GrantsList({
  t,
  childName,
  grants,
  onRemove,
  busy,
  disabled,
  error,
}: {
  t: Translate;
  childName: string;
  grants: RuleGrantDTO[];
  onRemove: (g: RuleGrantDTO) => void;
  busy?: string | null;
  disabled?: boolean;
  error?: ReactNode;
}) {
  const id = useId();
  if (!grants.length) return null;
  const label = (g: RuleGrantDTO) => (g.kind === 'app' ? appName(g.target) : g.target);
  return (
    <section className={s.row} aria-labelledby={`${id}-t`}>
      <div className={s.text}>
        <h2 id={`${id}-t`} className={s.title}>
          {t('fam.grants.title', { name: childName })}
        </h2>
        <p className={s.detail}>{t('fam.grants.intro', { name: childName })}</p>
      </div>
      <ul className={s.listItems} aria-labelledby={`${id}-t`}>
        {grants.map((g) => (
          <li key={g.id} className={s.listItem}>
            <span className={s.listText}>{label(g)}</span>
            <button
              type="button"
              className={s.plain}
              aria-label={t('fam.list.remove', { item: label(g) })}
              disabled={disabled || busy === g.id}
              onClick={() => onRemove(g)}
            >
              {busy === g.id ? t('fam.grants.removing') : t('fam.rules.remove')}
            </button>
          </li>
        ))}
      </ul>
      {error}
    </section>
  );
}
