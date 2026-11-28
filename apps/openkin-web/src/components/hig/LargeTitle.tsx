import type { ReactNode } from 'react';
import s from './hig.module.css';

/**
 * The large-title header (design-system.md §2): the page's one h1 in Large Title (34/41 bold),
 * an optional Footnote line above it, a secondary description and trailing actions.
 */
export function LargeTitleHeader({
  title,
  eyebrow,
  description,
  actions,
}: {
  title: ReactNode;
  eyebrow?: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className={s.largeTitle}>
      <div className={s.largeTitleText}>
        {eyebrow ? <span className={s.largeTitleEyebrow}>{eyebrow}</span> : null}
        <h1>{title}</h1>
        {description ? <p>{description}</p> : null}
      </div>
      {actions ? <div className={s.largeTitleActions}>{actions}</div> : null}
    </header>
  );
}
