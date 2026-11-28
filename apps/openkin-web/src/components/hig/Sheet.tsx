'use client';

import { useEffect, useId, useRef, type ReactNode } from 'react';
import { useT } from '@/lib/i18n';
import s from './sheet.module.css';

/**
 * An HIG sheet (design-system.md §2, OK-164) on the native <dialog>: the browser makes the
 * page behind it inert, traps focus and closes it on Escape. A grabber, a title bar with Cancel
 * (plain tint) leading and the title centred, the body, and the confirming action as a filled
 * button at the bottom (`footer`; NFR-21). On phones it rises from the bottom edge; on wider
 * screens it is a centred card. Nothing inside renders while it is closed, so whatever it
 * showed (a parent code) is gone from the page when it closes.
 */
export function Sheet({
  open,
  onClose,
  title,
  cancelLabel,
  footer,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  /** The leading title-bar button; "Cancel" by default. */
  cancelLabel?: ReactNode;
  footer?: ReactNode;
  children?: ReactNode;
}) {
  const t = useT();
  const ref = useRef<HTMLDialogElement>(null);
  const opener = useRef<Element | null>(null);
  const titleId = useId();

  useEffect(() => {
    const dlg = ref.current;
    if (!dlg) return;
    if (open && !dlg.open) {
      opener.current = document.activeElement;
      dlg.showModal();
    } else if (!open && dlg.open) {
      dlg.close();
    }
  }, [open]);

  useEffect(() => {
    if (open) return;
    const el = opener.current;
    if (el instanceof HTMLElement && el.isConnected) el.focus();
  }, [open]);

  return (
    <dialog
      ref={ref}
      className={s.sheet}
      aria-labelledby={titleId}
      onCancel={(e) => {
        // Escape: close through the owner, so its state (a shown code) is cleared too.
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
    >
      {open ? (
        <div className={s.inner}>
          <span className={s.grabber} aria-hidden="true" data-grabber="" />
          <div className={s.bar}>
            <button type="button" className={s.cancel} onClick={onClose}>
              {cancelLabel ?? t('common.cancel')}
            </button>
            <h2 id={titleId} className={s.title}>
              {title}
            </h2>
            <span className={s.barEnd} aria-hidden="true" />
          </div>
          <div className={s.body}>{children}</div>
          {footer ? <div className={s.footer}>{footer}</div> : null}
        </div>
      ) : null}
    </dialog>
  );
}
