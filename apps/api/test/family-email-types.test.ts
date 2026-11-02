import { describe, expect, it } from 'vitest';
import type { FamilyEmailParams } from '../src/email/templates';

/**
 * OK-159 AC2: familyEmail() takes no free text. Its parameters are exactly the template, the
 * reader's language, the web URL and the optional opaque token or certificate id; adding
 * `name`, `orgName`, `title`, `body` or any other field fails `pnpm typecheck` on this file.
 */
type Allowed = 'template' | 'l' | 'webUrl' | 'token' | 'certificateId';
type Extra = Exclude<keyof FamilyEmailParams, Allowed>;
const noExtra: [Extra] extends [never] ? true : false = true;
// The only plain string is the configured web URL; the token and the certificate id are tagged.
type StringKeys = { [K in keyof FamilyEmailParams]-?: string extends NonNullable<FamilyEmailParams[K]> ? K : never }[keyof FamilyEmailParams];
const onlyWebUrl: [StringKeys] extends ['webUrl'] ? true : false = true;

describe('OK-159 AC2 familyEmail parameters', () => {
  it('compile only without a free-text field', () => {
    expect([noExtra, onlyWebUrl]).toEqual([true, true]);
  });
});
