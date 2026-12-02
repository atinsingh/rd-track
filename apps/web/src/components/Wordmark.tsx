import s from './wordmark.module.css';

/** The Clerwork mark and wordmark (ADR-0020): the Open C app icon, then Cler**work** with "work" in the brand colour. */
export function Wordmark({ className, label = true }: { className?: string; label?: boolean }) {
  return (
    <span className={className ? `${s.wordmark} ${className}` : s.wordmark} aria-label={label ? 'Clerwork' : undefined} role={label ? 'img' : undefined}>
      {/* eslint-disable-next-line @next/next/no-img-element -- a 2 KB SVG needs no image optimisation */}
      <img src="/brand/clerwork-icon.svg" alt="" width={24} height={24} />
      <span aria-hidden="true">
        Cler<span className={s.work}>work</span>
      </span>
    </span>
  );
}
