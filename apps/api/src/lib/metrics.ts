/**
 * In-process counters, named and labelled as they are exported (Prometheus style, e.g.
 * `system_scope_entries_total{reason="retention.run"}`). Alarms are wired in OK-151.
 */
type Labels = Record<string, string>;

const counters = new Map<string, number>();
/** Observations (seconds and the like): count, sum and the last value, per name and labels. */
export interface Histogram {
  count: number;
  sum: number;
  last: number | null;
}
const histograms = new Map<string, Histogram>();

function key(name: string, labels: Labels): string {
  const parts = Object.keys(labels)
    .sort()
    .map((k) => `${k}="${labels[k]}"`);
  return parts.length ? `${name}{${parts.join(',')}}` : name;
}

export const metrics = {
  inc(name: string, labels: Labels = {}, by = 1): void {
    const k = key(name, labels);
    counters.set(k, (counters.get(k) ?? 0) + by);
  },
  get(name: string, labels: Labels = {}): number {
    return counters.get(key(name, labels)) ?? 0;
  },
  /** Every counter, for the metrics endpoint and tests. */
  snapshot(): Record<string, number> {
    return Object.fromEntries(counters);
  },
  /** One observation of a duration or size (e.g. `rules_propagation_seconds`, OK-156). */
  observe(name: string, value: number, labels: Labels = {}): void {
    const k = key(name, labels);
    const h = histograms.get(k) ?? { count: 0, sum: 0, last: null };
    histograms.set(k, { count: h.count + 1, sum: h.sum + value, last: value });
  },
  histogram(name: string, labels: Labels = {}): Histogram {
    return { ...(histograms.get(key(name, labels)) ?? { count: 0, sum: 0, last: null }) };
  },
};
