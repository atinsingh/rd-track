'use client';

import { useDocumentLang } from '@/lib/locale';

/** Sets `<html lang>` to the locale the page renders in (WCAG 3.1.1); renders nothing. */
export function DocumentLang() {
  useDocumentLang();
  return null;
}
