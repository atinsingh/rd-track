'use client';

import { CHILD_COLOR_HEX } from '@/lib/family';
import s from './family.module.css';

/** The child's colour, as a dot beside their name (never the only way to tell them apart). */
export function ColorDot({ color, size = 12 }: { color: string; size?: number }) {
  return <span className={s.dot} style={{ background: CHILD_COLOR_HEX[color] ?? CHILD_COLOR_HEX.amber, width: size, height: size }} aria-hidden="true" />;
}

export const OS_NAME: Record<string, string> = { macos: 'macOS', windows: 'Windows', linux: 'Linux', android: 'Android', ios: 'iOS' };
