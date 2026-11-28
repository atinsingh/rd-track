'use client';

import { useEffect } from 'react';
import { registerServiceWorker } from '@/lib/offline';

/** Registers the offline worker on every page (OK-149), so it controls the app by sign-in. */
export function ServiceWorker() {
  useEffect(() => registerServiceWorker(), []);
  return null;
}
