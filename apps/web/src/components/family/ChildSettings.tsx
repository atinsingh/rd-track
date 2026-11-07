'use client';

import { useRouter } from 'next/navigation';
import { useId, useState, type FormEvent, type ReactNode } from 'react';
import { CHILD_COLORS, type AppLocale, type ChildDTO, type ChildTransparencyDTO, type PendingChangeDTO, type WhoLookedItem } from '@openkin/contracts';
import { InsetGroupedRow, InsetGroupedSection } from '@/components/hig/InsetGrouped';
import { Button } from '@/components/ui/Button';
import { ActionError } from '@/components/ui/DataState';
import { Dialog } from '@/components/ui/Dialog';
import { SelectField, TextField } from '@/components/ui/Field';
import { PLACES, placeName, type PlaceCode } from '@/lib/addChild';
import { isApiError, rd } from '@/lib/api';
import { changedFields, childRowDetail, editOf, pendingChangeText, removeNameMatches, timezoneNote, whoLookedLine, type ChildEdit } from '@/lib/childSettings';
import { cx } from '@/lib/cx';
import { announceFamilyChanged } from '@/lib/events';
import { CHILD_COLOR_HEX, birthYears } from '@/lib/family';
import { tFor, useT } from '@/lib/i18n';
import { factGroups, previewCanSee, previewNever, previewTitle, protectionLines } from '@/lib/preview';
import { formatMonth, timeZoneOptions } from '@/lib/time';
import { useAction } from '@/lib/useApi';
import { ColorDot } from './ChildBits';
import { useStepUp } from './StepUpSheet';
import s from './childSettings.module.css';

/** A section named by its heading (OK-158 AC7: every section has one). */
function Section({ title, children, footer }: { title: string; children: ReactNode; footer?: ReactNode }) {
  const id = useId();
  return (
    <section className={s.section} aria-labelledby={id}>
      <h2 id={id} className={s.header}>
        {title}
      </h2>
      {children}
      {footer ? <p className={s.footer}>{footer}</p> : null}
    </section>
  );
}

// ───────── the Family tab ─────────

/** The child's initial on their colour (decoration: the name follows it). */
export function ChildAvatar({ child }: { child: Pick<ChildDTO, 'display_name' | 'color'> }) {
  return (
    <span className={s.avatar} style={{ background: CHILD_COLOR_HEX[child.color] ?? CHILD_COLOR_HEX.amber }} aria-hidden="true">
      {child.display_name.trim().charAt(0).toUpperCase()}
    </span>
  );
}

/** AC1: each child with initial, colour, name, age and device count (to their settings), and Add a child. */
export function FamilyChildrenSection({ kids }: { kids: readonly ChildDTO[] }) {
  const t = useT();
  return (
    <InsetGroupedSection title={t('fam.nav.children')}>
      {kids.length === 0 ? <InsetGroupedRow label={t('fam.members.none')} /> : null}
      {kids.map((c) => (
        <InsetGroupedRow
          key={c.id}
          href={`/family/children/${c.id}/settings`}
          label={
            <span className={s.childLabel}>
              <ChildAvatar child={c} />
              {c.display_name}
            </span>
          }
          detail={childRowDetail(t, c)}
        />
      ))}
      <InsetGroupedRow href="/family/children/new" label={t('fam.set.addChild')} />
    </InsetGroupedSection>
  );
}

// ───────── the downgrade waiting to apply (AC3) ─────────

export function PendingChangeBanner({ name, pending, tz, busy, onCancel }: { name: string; pending: PendingChangeDTO; tz: string; busy: boolean; onCancel: () => void }) {
  const t = useT();
  const id = useId();
  const words = pendingChangeText(t, name, pending, tz);
  return (
    <section className={s.banner} aria-labelledby={id}>
      <h2 id={id} className={s.bannerTitle}>
        {t('fam.set.pendingTitle')}
      </h2>
      <p>{words.title}</p>
      <p className={s.secondary}>{words.status}</p>
      {/* CCc-2: the hold that guards against the parent has no Cancel (the API refuses it, 409). */}
      {pending.reason === 'tombstone' ? null : (
        <div>
          <Button onClick={onCancel} disabled={busy}>
            {busy ? t('fam.set.pendingCancelling') : t('fam.set.pendingCancel')}
          </Button>
        </div>
      )}
    </section>
  );
}

// ───────── the profile (AC2) ─────────

/** `PATCH /v1/family/children/:id` answered: 200 the child, or 202 with the change held (OK-142a). */
export type SaveOutcome = { kind: 'saved'; child: ChildDTO } | { kind: 'pending'; child: ChildDTO };

export function ChildProfileForm({ child, onSaved }: { child: ChildDTO; onSaved: (o: SaveOutcome) => void }) {
  const t = useT();
  const action = useAction();
  const [draft, setDraft] = useState<ChildEdit>(() => editOf(child));
  const [status, setStatus] = useState<string | null>(null);
  const name = child.display_name;
  const months = Array.from({ length: 12 }, (_, i) => formatMonth(`2026-${String(i + 1).padStart(2, '0')}-01`));
  const places: string[] = PLACES.map((p) => p.code);
  if (!places.includes(draft.jurisdiction)) places.push(draft.jurisdiction);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setStatus(null);
    const body = changedFields(child, draft);
    if (!Object.keys(body).length) {
      setStatus(t('fam.set.nothing'));
      return;
    }
    const r = await action.run(() => rd.family.updateChild(child.id, body));
    if (!r) return;
    announceFamilyChanged();
    if ('message_key' in r) {
      setDraft(editOf(r.child));
      onSaved({ kind: 'pending', child: r.child });
    } else {
      setDraft(editOf(r));
      setStatus(t('fam.set.saved'));
      onSaved({ kind: 'saved', child: r });
    }
  };
  const failed = action.error && !(isApiError(action.error) && action.error.status === 422);
  return (
    <Section title={t('fam.set.profile')}>
      <form className={s.form} onSubmit={submit} noValidate>
        <TextField label={t('fam.set.name')} required maxLength={60} autoComplete="off" value={draft.display_name} onChange={(e) => setDraft({ ...draft, display_name: e.target.value })} />
        <fieldset className={s.colors}>
          <legend className={s.legend}>{t('fam.child.color')}</legend>
          {CHILD_COLORS.map((c) => (
            <label key={c} className={cx(s.colorOption, draft.color === c && s.colorOn)}>
              <input type="radio" name="child-color" value={c} checked={draft.color === c} onChange={() => setDraft({ ...draft, color: c })} />
              <ColorDot color={c} size={14} />
              <span>{t(`fam.color.${c}`)}</span>
            </label>
          ))}
        </fieldset>
        <SelectField label={t('fam.set.language', { name })} value={draft.language} onChange={(e) => setDraft({ ...draft, language: e.target.value })}>
          <option value="en-CA">{t('fam.add.lang.en')}</option>
          <option value="fr-CA">{t('fam.add.lang.fr')}</option>
          {['en-CA', 'fr-CA'].includes(draft.language) ? null : <option value={draft.language}>{draft.language}</option>}
        </SelectField>
        <SelectField label={t('fam.set.timezone')} hint={t('fam.set.timezoneHint', { name })} value={draft.timezone} onChange={(e) => setDraft({ ...draft, timezone: e.target.value })}>
          {timeZoneOptions(child.timezone).map((z) => (
            <option key={z} value={z}>
              {z.replace(/_/g, ' ')}
            </option>
          ))}
        </SelectField>
        <div className={s.twoCol}>
          <SelectField label={t('fam.child.birthMonth')} value={String(draft.birth_month)} onChange={(e) => setDraft({ ...draft, birth_month: Number(e.target.value) })}>
            {months.map((m, i) => (
              <option key={m} value={i + 1}>
                {m}
              </option>
            ))}
          </SelectField>
          <SelectField label={t('fam.child.birthYear')} value={String(draft.birth_year)} onChange={(e) => setDraft({ ...draft, birth_year: Number(e.target.value) })}>
            {birthYears().map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </SelectField>
        </div>
        <SelectField label={t('fam.set.place', { name })} value={draft.jurisdiction} onChange={(e) => setDraft({ ...draft, jurisdiction: e.target.value })}>
          {places.map((p) => (
            <option key={p} value={p}>
              {PLACES.some((x) => x.code === p) ? placeName(t, p as PlaceCode) : p}
            </option>
          ))}
        </SelectField>
        {failed ? (
          <p className={s.error} role="alert">
            {t('fam.set.failed')}
          </p>
        ) : (
          <ActionError error={action.error} />
        )}
        <div className={s.buttons}>
          <Button type="submit" variant="primary" disabled={action.busy || !draft.display_name.trim()}>
            {action.busy ? t('fam.set.saving') : t('fam.set.save')}
          </Button>
          <p role="status" className={s.status}>
            {status}
          </p>
        </div>
      </form>
    </Section>
  );
}

/** CCb-7: a time zone edit waits for the old zone's midnight. */
export function TimezoneNote({ child }: { child: ChildDTO }) {
  const t = useT();
  const note = timezoneNote(t, child.display_name, child.timezone_from);
  return note ? <p className={s.note}>{note}</p> : null;
}

// ───────── who looked (AC4) ─────────

const SHOWN = 20;

export function WhoLookedSection({ name, items, tz, now }: { name: string; items: readonly WhoLookedItem[]; tz: string; now?: number }) {
  const t = useT();
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(0, SHOWN);
  return (
    <Section title={t('fam.set.looked')} footer={t('fam.set.lookedIntro', { name })}>
      {items.length === 0 ? (
        <p className={s.empty}>{t('fam.set.lookedNone', { name })}</p>
      ) : (
        <>
          <ul className={s.rows}>
            {shown.map((i) => (
              <li key={`${i.kind}-${i.at}-${i.kind === 'view' ? `${i.viewer_name}-${i.surface}` : i.field_names.join()}`}>
                <time dateTime={i.at}>{whoLookedLine(t, name, i, tz, now)}</time>
              </li>
            ))}
          </ul>
          {!all && items.length > SHOWN ? (
            <div className={s.more}>
              <Button onClick={() => setAll(true)}>{t('fam.set.lookedMore', { n: items.length })}</Button>
            </div>
          ) : null}
        </>
      )}
    </Section>
  );
}

// ───────── remove (AC6, OK-144b) ─────────

/** A one-shot line for the Family tab after a removal ("Maya was removed."), kept in memory only. */
let removedFlash: string | null = null;
export const takeRemovedFlash = (): string | null => {
  const v = removedFlash;
  removedFlash = null;
  return v;
};

export function RemoveChild({ child }: { child: ChildDTO }) {
  const t = useT();
  const router = useRouter();
  const action = useAction();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const name = child.display_name;
  const close = () => {
    setOpen(false);
    setTyped('');
    action.reset();
  };
  const formId = useId();
  const matches = removeNameMatches(typed, name);
  // CR2c-2: removing a child ends Openkin on their devices, so it needs a recent sign-in, as a
  // removal approval does: on 403 step_up_required, "Confirm it's you", then once more.
  const stepUp = useStepUp();
  const remove = async () => {
    if (!matches || action.busy) return;
    const ok = await action.run(() => stepUp.run(() => rd.family.removeChild(child.id, typed.normalize('NFC').trim())));
    if (ok === undefined || !ok.done) return;
    announceFamilyChanged();
    removedFlash = t('fam.members.removed', { name });
    router.push('/family/members');
  };
  return (
    <Section title={t('fam.set.remove', { name })} footer={t('fam.set.removeFooter', { name })}>
      <div className={s.cell}>
        <Button variant="danger" onClick={() => setOpen(true)}>
          {t('fam.set.remove', { name })}
        </Button>
      </div>
      <Dialog
        open={open}
        onClose={close}
        title={t('fam.set.remove', { name })}
        // AC1: the explanation is the dialog's description, read with its name.
        description={t('fam.set.removeBody', { name })}
        footer={
          <>
            <Button onClick={close}>{t('common.cancel')}</Button>
            <Button type="submit" form={formId} variant="danger" disabled={!matches || action.busy}>
              {action.busy ? t('fam.set.removing') : t('fam.set.removeButton')}
            </Button>
          </>
        }
      >
        {/* Enter in the field removes, as Remove does, once the name matches (AC2). */}
        <form
          id={formId}
          onSubmit={(e) => {
            e.preventDefault();
            void remove();
          }}
        >
          <TextField
            label={t('fam.set.removeConfirm', { name })}
            value={typed}
            autoComplete="off"
            spellCheck={false}
            data-autofocus=""
            onChange={(e) => setTyped(e.target.value)}
          />
        </form>
        {action.error ? (
          <p className={s.error} role="alert">
            {t('fam.set.failed')}
          </p>
        ) : null}
      </Dialog>
      {stepUp.sheet}
    </Section>
  );
}

// ───────── the preview (AC5, OK-129 AC8) ─────────

/**
 * What the child's app shows, in the child's language and age register: what the parents can
 * see and never see, the rules as a definition list by group, and each device's removal line.
 */
export function PreviewView({ name, language, doc }: { name: string; language: string; doc: ChildTransparencyDTO }) {
  const t = useT();
  const k = tFor(language as AppLocale);
  const groups = factGroups(k, doc.facts);
  const devices = protectionLines(k, doc.devices);
  return (
    <>
      <p className={s.intro}>{t('fam.prev.intro', { name })}</p>
      <div className={s.preview} lang={language}>
        <h2 className={s.previewTitle}>{previewTitle(k, doc.adults)}</h2>
        <ul className={s.previewList}>
          {previewCanSee(k, doc).map((x) => (
            <li key={x}>{x}</li>
          ))}
        </ul>
        <h3 className={s.previewSub}>{k('fam.kid.never')}</h3>
        <ul className={s.previewList}>
          {previewNever(k, doc).map((x) => (
            <li key={x}>{x}</li>
          ))}
        </ul>
        <h3 className={s.previewSub}>{k('fam.kid.rules')}</h3>
        <dl className={s.facts}>
          {groups.map((g) => (
            <div key={g.group}>
              <dt>{g.heading}</dt>
              {g.lines.map((l) => (
                <dd key={l}>{l}</dd>
              ))}
            </div>
          ))}
        </dl>
        {devices.length ? (
          <>
            <h3 className={s.previewSub}>{k('fam.kid.devices')}</h3>
            <dl className={s.facts}>
              {devices.map((d, i) => (
                <div key={`${d.device}-${i}`}>
                  <dt>{d.device}</dt>
                  {d.lines.map((l) => (
                    <dd key={l}>{l}</dd>
                  ))}
                </div>
              ))}
            </dl>
          </>
        ) : null}
      </div>
    </>
  );
}
