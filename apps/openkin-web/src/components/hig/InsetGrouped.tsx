import Link from 'next/link';
import { useId, type ReactNode } from 'react';
import { cx } from '@/lib/cx';
import s from './hig.module.css';

/**
 * An inset grouped section (design-system.md §2, as in Settings): an uppercase Footnote header,
 * white cells with a 10px radius and inset hairlines, and an optional Footnote footer. The rows
 * are a list; the section is a region named by its header (or by `label` when it has none).
 */
export function InsetGroupedSection({
  title,
  label,
  footer,
  children,
  className,
}: {
  title?: ReactNode;
  /** The accessible name when there is no visible header. */
  label?: string;
  footer?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  const id = useId();
  const named = title ? { 'aria-labelledby': id } : label ? { 'aria-label': label } : {};
  return (
    <section className={cx(s.section, className)} {...named}>
      {title ? (
        <h2 id={id} className={s.sectionHeader}>
          {title}
        </h2>
      ) : null}
      <ul className={s.cells}>{children}</ul>
      {footer ? <p className={s.sectionFooter}>{footer}</p> : null}
    </section>
  );
}

const Chevron = () => (
  <svg className={s.chevron} width="8" height="13" viewBox="0 0 8 13" aria-hidden="true">
    <path d="m1.5 1.5 5 5-5 5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

/**
 * One row: at least 44px, the label leading and a secondary detail trailing. With `href` the
 * whole row is one link with a chevron; `children` replace the detail with a control.
 */
export function InsetGroupedRow({ label, detail, href, children }: { label: ReactNode; detail?: ReactNode; href?: string; children?: ReactNode }) {
  const body = (
    <>
      <span className={s.rowLabel}>{label}</span>
      {detail !== undefined && detail !== null ? <span className={s.rowDetail}>{detail}</span> : null}
      {children}
    </>
  );
  return (
    <li>
      {href ? (
        <Link href={href} className={s.row}>
          {body}
          <Chevron />
        </Link>
      ) : (
        <div className={s.row}>{body}</div>
      )}
    </li>
  );
}
