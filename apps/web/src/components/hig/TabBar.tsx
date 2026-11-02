import Link from 'next/link';
import type { ReactNode } from 'react';
import type { TabIcon } from '@/lib/nav';
import s from './hig.module.css';

/**
 * Line glyphs drawn to sit beside SF Symbols (design-system.md §2, "Icons": never SF Symbols
 * artwork on the web). The selected tab gets the filled variant.
 */
const GLYPHS: Record<TabIcon, { outline: ReactNode; filled: ReactNode }> = {
  today: {
    outline: <path d="M4.5 11.5 13 4.5l8.5 7V21a1 1 0 0 1-1 1h-15a1 1 0 0 1-1-1z M10.5 22v-6h5v6" />,
    filled: <path d="M4.5 11.5 13 4.5l8.5 7V21a1 1 0 0 1-1 1h-5v-6h-5v6h-5a1 1 0 0 1-1-1z" fill="currentColor" />,
  },
  rules: {
    outline: (
      <>
        <rect x="5" y="4" width="16" height="18" rx="3" />
        <path d="M9 10h8M9 14h8M9 18h5" />
      </>
    ),
    filled: <path d="M8 4h10a3 3 0 0 1 3 3v12a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3zm1 5.2a.8.8 0 0 0 0 1.6h8a.8.8 0 0 0 0-1.6zm0 4a.8.8 0 0 0 0 1.6h8a.8.8 0 0 0 0-1.6zm0 4a.8.8 0 0 0 0 1.6h5a.8.8 0 0 0 0-1.6z" fill="currentColor" fillRule="evenodd" stroke="none" />,
  },
  connect: {
    outline: (
      <>
        <rect x="5" y="5" width="16" height="11" rx="2" />
        <path d="M2.5 20h21" />
      </>
    ),
    filled: (
      <>
        <rect x="5" y="5" width="16" height="11" rx="2" fill="currentColor" />
        <path d="M2.5 20h21" />
      </>
    ),
  },
  account: {
    outline: (
      <>
        <circle cx="13" cy="9" r="4" />
        <path d="M5 22c.6-4.2 3.8-7 8-7s7.4 2.8 8 7" />
      </>
    ),
    filled: (
      <>
        <circle cx="13" cy="9" r="4" fill="currentColor" />
        <path d="M5 22c.6-4.2 3.8-7 8-7s7.4 2.8 8 7z" fill="currentColor" />
      </>
    ),
  },
};

export interface TabBarItem {
  href: string;
  label: string;
  icon: TabIcon;
  current?: boolean;
}

/**
 * The HIG tab bar for narrow screens (design-system.md §2): the bar material pinned to the
 * bottom, one link per tab, the current one in tint with a filled glyph. It draws no home
 * indicator; the device does (AC5). `as="div"` puts it inside an existing navigation landmark,
 * where `label` names the list instead.
 */
export function TabBar({ items, label, as = 'nav', hidden, className }: { items: TabBarItem[]; label?: string; as?: 'nav' | 'div'; hidden?: boolean; className?: string }) {
  const As = as;
  const list = (
    <ul className={s.tabList} aria-label={as === 'div' ? label : undefined}>
      {items.map((i) => (
        <li key={i.href}>
          <Link href={i.href} className={s.tab} aria-current={i.current ? 'page' : undefined}>
            <svg
              width="26"
              height="26"
              viewBox="0 0 26 26"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
              data-glyph={i.current ? 'filled' : 'outline'}
            >
              {i.current ? GLYPHS[i.icon].filled : GLYPHS[i.icon].outline}
            </svg>
            <span className={s.tabLabel}>{i.label}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
  return (
    <As className={className ? `${s.tabBar} ${className}` : s.tabBar} aria-label={as === 'nav' ? label : undefined} hidden={hidden}>
      {list}
    </As>
  );
}
