/**
 * In-process counters, named and labelled as they are exported (Prometheus style, e.g.
 * `system_scope_entries_total{reason="retention.run"}`). Alarms are wired in OK-151.
 */
type Labels = Record<string, string>;

const counters = new Map<string, number>();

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
};
