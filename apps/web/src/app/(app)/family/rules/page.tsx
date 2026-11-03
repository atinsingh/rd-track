'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import type { ChildDTO, FamilyRulesDTO, RuleGrantDTO } from '@openkin/contracts';
import { RemovalProtectionRow } from '@/components/family/RemovalProtectionRow';
import { RulesForm } from '@/components/family/RulesForm';
import { RulesTabs, rulesTabId, type RulesTab } from '@/components/family/RulesTabs';
import s from '@/components/family/rules.module.css';
import { GrantsList } from '@/components/family/WebRules';
import { ActionError, Resource } from '@/components/ui/DataState';
import { PageHeader } from '@/components/ui/Layout';
import { rd } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { useAction, useApi } from '@/lib/useApi';

const EVERYONE = 'everyone';
const panelId = (id: string) => `rules-panel-${id}`;

/** One child's rules over the family's: the per-weekday override and "Reset to family" (OK-114 AC2). */
function ChildRules({ child, family, protectedDomains }: { child: ChildDTO; family: FamilyRulesDTO; protectedDomains: readonly string[] }) {
  const t = useT();
  // A new generation loads the latest document (Reload after a stale save, AC4).
  const [gen, setGen] = useState(0);
  const mine = useApi(`family:rules:${child.id}:${gen}`, (signal) => rd.family.childRules(child.id, signal));
  const removal = useAction();
  const [removing, setRemoving] = useState<string | null>(null);
  // OK-128 AC6: a grant goes at once (it isn't part of the rules' Save); the form keeps its edits.
  const removeGrant = async (g: RuleGrantDTO) => {
    setRemoving(g.id);
    const done = await removal.run(() => rd.family.removeGrant(child.id, g.id));
    setRemoving(null);
    if (done !== undefined) mine.mutate((d) => (d ? { ...d, grants: d.grants.filter((x) => x.id !== g.id) } : d));
  };
  return (
    <Resource {...mine} label={t('fam.rules.loading')}>
      {(dto) => (
        <RulesForm
          key={gen}
          dto={dto}
          base={family.resolved}
          childName={child.display_name}
          save={(doc, version) => rd.family.setChildRules(child.id, doc, version)}
          onReload={() => setGen((g) => g + 1)}
          protectedDomains={protectedDomains}
          afterWeb={
            <GrantsList
              t={t}
              childName={child.display_name}
              grants={dto.grants}
              busy={removing}
              onRemove={removeGrant}
              error={<ActionError error={removal.error} />}
            />
          }
        />
      )}
    </Resource>
  );
}

/**
 * Rules (OK-114; PRD FR-21, FR-22; board Rules.dc.html): tabs Everyone | one per child. Everyone
 * edits the family's rules; a child's tab shows the family value unless the child differs. The
 * tab is in the URL (`?child=`), so a reload or a shared link opens the same one. A tab's form
 * stays mounted once opened, so switching tabs keeps unsaved edits.
 */
export default function FamilyRulesPage() {
  const t = useT();
  const router = useRouter();
  const params = useSearchParams();
  const children = useApi('family:children', (signal) => rd.family.children(signal));
  const [familyGen, setFamilyGen] = useState(0);
  const family = useApi(`family:rules:${familyGen}`, (signal) => rd.family.rules(signal));
  // FR-77: the help lines of every child's jurisdiction, refused inline in the blocked sites.
  const helpLines = useApi('family:protected', (signal) => rd.family.protectedResources(signal));
  const protectedDomains = (helpLines.data?.items ?? []).map((r) => r.domain).filter((d): d is string => !!d);

  const kids = children.data ?? [];
  const tabs: RulesTab[] = [{ id: EVERYONE, label: t('fam.rules.everyone') }, ...kids.map((c) => ({ id: c.id, label: c.display_name }))];
  const wanted = params.get('child') ?? EVERYONE;
  const selected = tabs.some((x) => x.id === wanted) ? wanted : EVERYONE;
  const [opened, setOpened] = useState<ReadonlySet<string>>(() => new Set());
  const mounted = new Set([...opened, selected]);

  const select = (id: string) => {
    setOpened((o) => new Set([...o, selected, id]));
    router.replace(id === EVERYONE ? '/family/rules' : `/family/rules?child=${encodeURIComponent(id)}`, { scroll: false });
  };

  return (
    <>
      {/* OK-145 AC5: after Connect devices in a child's setup, the rules are its step 3 of 3. */}
      <PageHeader
        eyebrow={params.get('setup') === '1' ? t('fam.setup.step', { n: 3, total: 3 }) : t('fam.nav.group')}
        title={t('fam.rules.heading')}
        description={t('fam.rules.description')}
      />
      <RulesTabs t={t} tabs={tabs} selected={selected} onSelect={select} panelId={panelId} />
      <Resource {...family} reload={() => setFamilyGen((g) => g + 1)} label={t('fam.rules.loading')}>
        {(dto) => (
          <>
            {tabs.map((tab) => {
              const child = kids.find((c) => c.id === tab.id);
              // Every tab has its panel (aria-controls); its form loads the first time it is opened.
              return (
                <div key={tab.id} role="tabpanel" id={panelId(tab.id)} aria-labelledby={rulesTabId(tab.id)} hidden={tab.id !== selected}>
                  {!mounted.has(tab.id) ? null : child ? (
                    <ChildRules child={child} family={dto} protectedDomains={protectedDomains} />
                  ) : (
                    <RulesForm
                      key={familyGen}
                      dto={dto}
                      save={(doc, version) => rd.family.setRules(doc, version)}
                      // The children's tabs follow the family's new rules at once.
                      onSaved={(next) => family.mutate(() => next)}
                      onReload={() => setFamilyGen((g) => g + 1)}
                      protectedDomains={protectedDomains}
                    />
                  )}
                </div>
              );
            })}
          </>
        )}
      </Resource>
      <RemovalProtectionRow />
      <p className={s.footer}>{t('fam.rules.childrenSee')}</p>
    </>
  );
}
