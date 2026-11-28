import { useRef, type KeyboardEvent } from 'react';
import type { Translate } from '@/lib/i18n';
import { tabAfterKey } from '@/lib/rules';
import s from './rules.module.css';

export interface RulesTab {
  id: string;
  label: string;
}

/** The DOM id of a tab, for its panel's `aria-labelledby`. */
export const rulesTabId = (id: string) => `rules-tab-${id}`;

/**
 * Everyone | one tab per child (OK-114 AC1, AC7; board Rules.dc.html): the HIG segmented control
 * as an ARIA tablist. Only the selected tab is in the Tab order; the arrow keys, Home and End move
 * between tabs and select them. Each segment is a 44px target with a 28px pill (NFR-21).
 */
export function RulesTabs({
  t,
  tabs,
  selected,
  onSelect,
  panelId,
}: {
  t: Translate;
  tabs: RulesTab[];
  selected: string;
  onSelect: (id: string) => void;
  panelId: (id: string) => string;
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const next = tabAfterKey(index, e.key, tabs.length);
    if (next === null) return;
    e.preventDefault();
    onSelect(tabs[next]!.id);
    refs.current[next]?.focus();
  };
  return (
    <div role="tablist" aria-label={t('fam.rules.tabs')} className={s.tabs}>
      {tabs.map((tab, i) => (
        <button
          key={tab.id}
          ref={(el) => {
            refs.current[i] = el;
          }}
          type="button"
          role="tab"
          id={rulesTabId(tab.id)}
          aria-selected={tab.id === selected}
          aria-controls={panelId(tab.id)}
          tabIndex={tab.id === selected ? 0 : -1}
          className={s.tab}
          onClick={() => onSelect(tab.id)}
          onKeyDown={(e) => onKeyDown(e, i)}
        >
          {tab.label}
        </button>
      ))}
    </div>
  );
}
