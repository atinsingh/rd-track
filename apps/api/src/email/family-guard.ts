import { metrics } from '../lib/metrics';
import type { Queryable } from '../db/pool';
import { deliverable, type EmailMessage, type EmailSender } from './sender';
import { isBuiltByFamilyEmail } from './templates';

/**
 * The family email guard (OK-159, FR-39, NFR-4): every message to an address that belongs to a
 * member of a family organization must have been built by `familyEmail()` from a registry key.
 * Anything else — a notification email, an action link, an invoice, a certificate, or a copy or
 * edit of a family email — is not sent: it is counted in `email_refused_total{template}` and
 * logged (without the address or content). The caller is not told, so a route's answer never
 * reveals whether an address has a family account.
 */
export function guardFamilyEmail(inner: EmailSender, q: Queryable): EmailSender {
  return {
    async send(m: EmailMessage): Promise<void> {
      if (!deliverable(m.to) || isBuiltByFamilyEmail(m)) return inner.send(m);
      // Pre-auth lookup through the allow-listed definer function; works in any scope.
      const r = await q.query<{ org_kind: string }>('SELECT org_kind FROM rd_login_lookup($1)', [m.to]);
      if (r.rows[0]?.org_kind === 'family') {
        const template = m.familyTemplate ?? 'unregistered';
        metrics.inc('email_refused_total', { template });
        console.error(JSON.stringify({ msg: 'family email refused', template }));
        return;
      }
      return inner.send(m);
    },
  };
}
