/**
 * In-process counters, named and labelled as they are exported (Prometheus style, e.g.
 * `system_scope_entries_total{reason="retention.run"}`). Since OK-151 they are also flushed as
 * CloudWatch embedded metric format (EMF) documents (`emfDocuments`), one JSON line per metric and
 * label set, which the log driver turns into metrics; the alarms are in Terraform
 * (`infra/terraform/modules/monitoring/app-metrics.tf`). Labels never hold an id (CCb-11).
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
/** Point-in-time values (a share, a timestamp, a count of devices). */
const gauges = new Map<string, number>();
/** Name and labels of every key, for EMF. */
const series = new Map<string, { name: string; labels: Labels }>();
/** Counter values at the last EMF flush (EMF counters are sent as deltas). */
const flushed = new Map<string, number>();
/** Observations since the last EMF flush (at most `EMF_MAX_VALUES` each; CloudWatch's limit). */
const pending = new Map<string, number[]>();
const EMF_MAX_VALUES = 100;

function key(name: string, labels: Labels): string {
  const parts = Object.keys(labels)
    .sort()
    .map((k) => `${k}="${labels[k]}"`);
  const k = parts.length ? `${name}{${parts.join(',')}}` : name;
  if (!series.has(k)) series.set(k, { name, labels: { ...labels } });
  return k;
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
    const p = pending.get(k) ?? [];
    if (p.length < EMF_MAX_VALUES) p.push(value);
    pending.set(k, p);
  },
  histogram(name: string, labels: Labels = {}): Histogram {
    return { ...(histograms.get(key(name, labels)) ?? { count: 0, sum: 0, last: null }) };
  },
  /** A gauge's value now (OK-151). */
  gauge(name: string, value: number, labels: Labels = {}): void {
    gauges.set(key(name, labels), value);
  },
  /** A gauge's last value (tests); undefined before it was set. */
  gaugeValue(name: string, labels: Labels = {}): number | undefined {
    return gauges.get(key(name, labels));
  },
  /**
   * A counter that exists before anything happened (OK-151): it is flushed as 0, so an alarm
   * sees "nothing went wrong" rather than missing data.
   */
  declare(name: string, labels: Labels = {}): void {
    const k = key(name, labels);
    if (!counters.has(k)) counters.set(k, 0);
  },
};

export interface EmfOptions {
  namespace: string;
  at: Date;
}

/**
 * The EMF documents of everything recorded (OK-151 AC4): counters as the delta since the last
 * flush, histograms as the values observed since then (CloudWatch computes the percentiles),
 * gauges as their value. Each labelled metric is also published without its labels (a second,
 * empty dimension set), so an alarm can watch the total. Calling it is the flush.
 */
export function emfDocuments(opts: EmfOptions): Record<string, unknown>[] {
  const docs: Record<string, unknown>[] = [];
  const doc = (k: string, unit: string, value: unknown) => {
    const s = series.get(k)!;
    const dims = Object.keys(s.labels).sort();
    docs.push({
      _aws: {
        Timestamp: opts.at.getTime(),
        CloudWatchMetrics: [{ Namespace: opts.namespace, Dimensions: dims.length ? [dims, []] : [[]], Metrics: [{ Name: s.name, Unit: unit }] }],
      },
      ...s.labels,
      [s.name]: value,
    });
  };
  for (const [k, v] of counters) {
    doc(k, 'Count', v - (flushed.get(k) ?? 0));
    flushed.set(k, v);
  }
  for (const k of histograms.keys()) {
    const values = pending.get(k) ?? [];
    if (values.length) doc(k, series.get(k)!.name.endsWith('_seconds') ? 'Seconds' : 'None', values);
    pending.delete(k);
  }
  for (const [k, v] of gauges) doc(k, series.get(k)!.name.endsWith('_seconds') ? 'Seconds' : 'None', v);
  return docs;
}

/** Writes the EMF documents as JSON lines (the API's and the worker's stdout, every minute). */
export function flushEmf(write: (line: string) => void, opts: EmfOptions): void {
  for (const d of emfDocuments(opts)) write(`${JSON.stringify(d)}\n`);
}
