'use client';

import { useRef, useState, type ReactNode } from 'react';
import { FAMILY_RULE_DEFAULTS, type FamilyRules, type FamilyRulesDTO, type PartialFamilyRules } from '@openkin/contracts';
import { Button } from '@/components/ui/Button';
import { ActionError } from '@/components/ui/DataState';
import { sameDoc } from '@/lib/family';
import { useT, type Translate } from '@/lib/i18n';
import { useMe } from '@/lib/me';
import { routineProblem } from '@/lib/routines';
import { rulesSaveProblem, staleSaver } from '@/lib/rules';
import { useAction } from '@/lib/useApi';
import { RulesEditor } from './RulesEditor';
import s from './family.module.css';

/**
 * A save the screen words itself (OK-114 AC4, AC5; shared DoD 8): a stale version asks for a
 * reload and overwrites nothing; a network or server failure keeps the edits for another try.
 */
export function SaveProblem({ t, problem, by, onReload }: { t: Translate; problem: 'stale' | 'failed'; by?: string | null; onReload: () => void }) {
  const stale = by ? t('fam.rules.staleBy', { name: by }) : t('fam.rules.stale');
  return (
    <div role="alert" className={s.saveProblem}>
      <p>{problem === 'stale' ? stale : t('fam.rules.failed')}</p>
      {problem === 'stale' ? (
        <Button size="sm" onClick={onReload}>
          {t('fam.rules.reload')}
        </Button>
      ) : null}
    </div>
  );
}

/**
 * The editor with its save bar: one Save puts the whole document. For a child, `base` is the
 * family's rules (what a field follows until it's set for the child).
 */
export function RulesForm({
  dto,
  base = FAMILY_RULE_DEFAULTS,
  childName,
  save,
  onSaved,
  onReload,
  protectedDomains,
  afterWeb,
}: {
  dto: FamilyRulesDTO;
  base?: FamilyRules;
  childName?: string;
  /** Saves `doc` over the document at `version` (a stale version is refused with 409, OK-112). */
  save: (doc: PartialFamilyRules, version: number) => Promise<FamilyRulesDTO>;
  onSaved?: (dto: FamilyRulesDTO) => void;
  /** Loads the latest document again (after a stale save); the page reloads without it. */
  onReload?: () => void;
  /** Help lines the Websites editor refuses inline (FR-77). */
  protectedDomains?: readonly string[];
  /** A child's grants, after Websites (OK-128 AC6). */
  afterWeb?: ReactNode;
}) {
  const t = useT();
  const { timezone } = useMe();
  const [saved, setSaved] = useState<PartialFamilyRules>(dto.document);
  const [doc, setDoc] = useState<PartialFamilyRules>(dto.document);
  const [version, setVersion] = useState(dto.version);
  const [justSaved, setJustSaved] = useState(false);
  const action = useAction();
  const dirty = !sameDoc(doc, saved);
  const problem = rulesSaveProblem(action.error);
  const editor = useRef<HTMLDivElement>(null);
  const submit = async () => {
    // OK-127 AC3: a routine whose end equals its start is never sent; its field shows why.
    if ((doc.routines ?? base.routines).some((x) => routineProblem(x) !== null)) {
      editor.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
      return;
    }
    const r = await action.run(() => save(doc, version));
    if (r) {
      setVersion(r.version);
      setSaved(r.document);
      setDoc(r.document);
      setJustSaved(true);
      onSaved?.(r);
    }
  };
  return (
    <div ref={editor}>
      <RulesEditor
        doc={doc}
        base={base}
        mode={dto.child_id ? 'child' : 'family'}
        childName={childName}
        tz={timezone}
        disabled={action.busy}
        protectedDomains={protectedDomains}
        afterWeb={afterWeb}
        onChange={(d) => {
          setDoc(d);
          setJustSaved(false);
        }}
      />
      <div className={s.saveBar} role="region" aria-label={t('fam.rules.saveRegion')}>
        <p className="small" role="status">
          {dirty
            ? t('fam.rules.unsaved')
            : justSaved
              ? childName
                ? t('fam.rules.savedChild', { name: childName })
                : t('fam.rules.savedFamily')
              : t('fam.rules.upToDate')}
        </p>
        {problem ? <SaveProblem t={t} problem={problem} by={staleSaver(action.error)} onReload={onReload ?? (() => window.location.reload())} /> : <ActionError error={action.error} />}
        <div className={s.formButtons}>
          <Button variant="quiet" disabled={!dirty || action.busy} onClick={() => setDoc(saved)}>
            {t('fam.rules.discard')}
          </Button>
          <Button variant="primary" disabled={!dirty || action.busy} onClick={submit}>
            {action.busy ? t('common.saving') : t('fam.rules.save')}
          </Button>
        </div>
      </div>
    </div>
  );
}
