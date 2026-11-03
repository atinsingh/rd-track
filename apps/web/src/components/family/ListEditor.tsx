'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/Button';
import { TextField } from '@/components/ui/Field';
import type { Translate } from '@/lib/i18n';
import s from './ruleRows.module.css';

/** The HIG's delete control in an editable list: a minus in a circle (its name says what it removes). */
const Minus = () => (
  <svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true">
    <circle cx="11" cy="11" r="10" fill="currentColor" />
    <path d="M6.5 11h9" stroke="#fff" strokeWidth="2" strokeLinecap="round" />
  </svg>
);

/**
 * A list a parent adds to and removes from (OK-128 AC7): the items as a list named by `label`,
 * each with its own Remove; a field and an Add button (Enter adds too). `onAdd` returns the
 * refusal in words, or what it added; the refusal stays on the field
 * (`aria-invalid`, linked with `aria-describedby`) until the next try. Each addition and removal
 * is announced in a polite live region.
 */
export function ListEditor({
  t,
  label,
  hint,
  items,
  display = (x) => x,
  onAdd,
  onRemove,
  error,
  empty,
  disabled,
}: {
  t: Translate;
  label: string;
  hint?: string;
  items: readonly string[];
  /** How an item reads (an app's name for its id). */
  display?: (item: string) => string;
  /** Adds what was typed: the refusal in words, or what was added (null: what was typed). */
  onAdd: (input: string) => string | { added: string[] } | null;
  onRemove: (item: string) => void;
  /** A refusal from outside (shown until the next try). */
  error?: string | null;
  empty?: string;
  disabled?: boolean;
}) {
  const [text, setText] = useState('');
  const [refusal, setRefusal] = useState<string | null>(null);
  const [said, setSaid] = useState('');
  const shownError = refusal ?? error ?? null;

  const add = () => {
    if (!text.trim()) return;
    const r = onAdd(text);
    if (typeof r === 'string') {
      setRefusal(r);
      return;
    }
    setRefusal(null);
    setText('');
    const added = r?.added ?? [text.trim()];
    if (added.length) setSaid(t('fam.list.added', { items: added.map(display).join(', ') }));
  };

  return (
    <div className={s.listEditor}>
      <ul aria-label={label} className={s.listItems}>
        {items.map((item) => (
          <li key={item} className={s.listItem}>
            <span className={s.listText}>{display(item)}</span>
            <button
              type="button"
              className={s.remove}
              aria-label={t('fam.list.remove', { item: display(item) })}
              disabled={disabled}
              onClick={() => {
                onRemove(item);
                setSaid(t('fam.list.removed', { item: display(item) }));
              }}
            >
              <Minus />
            </button>
          </li>
        ))}
      </ul>
      {items.length === 0 && empty ? <p className={s.listEmpty}>{empty}</p> : null}
      <div className={s.listAdd}>
        <TextField
          label={label}
          hint={hint}
          error={shownError}
          value={text}
          spellCheck={false}
          autoCapitalize="none"
          disabled={disabled}
          onChange={(e) => {
            setText(e.target.value);
            if (refusal) setRefusal(null);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              add();
            }
          }}
        />
        <Button aria-label={t('fam.list.addTo', { list: label })} disabled={disabled} onClick={add}>
          {t('fam.list.add')}
        </Button>
      </div>
      <p role="status" aria-live="polite" className="visually-hidden">
        {said}
      </p>
    </div>
  );
}
