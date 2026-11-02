import { notFound } from 'next/navigation';

/**
 * Any URL no page matches, inside the signed-in shell (BUG-1). The Track pages (/timesheets,
 * /projects, /team) were removed, so without this Next.js answered 404 before the (app) layout
 * ran and a family never reached the shell's "send a family to /family" redirect. Now the shell
 * renders first: a family is sent to /family, anyone else sees (app)/not-found.tsx.
 */
export default function UnknownPage(): never {
  notFound();
}
