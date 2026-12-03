// Popover UI of the Openkin tray app. Plain DOM, no framework, no network:
// everything comes from the Rust side through `invoke` (allow-listed commands) and
// the `view` event. All server-provided strings are set with textContent.

import { browserLang, setLang, t, type Key, type Lang } from "./i18n.js";

interface TauriGlobal {
  core: { invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> };
  event: { listen<T>(event: string, cb: (e: { payload: T }) => void): Promise<() => void> };
}
declare global {
  interface Window {
    __TAURI__: TauriGlobal;
  }
}

interface BannerAction { label: string; command: string; arg: string | null }
interface Banner {
  id: string;
  kind: "info" | "warn";
  text: string;
  detail: string | null;
  action: BannerAction | null;
  dismissible: boolean;
}
interface Task { id: string; name: string }
interface Project { id: string; name: string; tasks: Task[] }
interface IdleView {
  id: string;
  title: string;
  times: string;
  project: string;
  keep_label: string;
  discard_label: string;
  reassign_label: string;
  targets: Project[];
}
type IdleDecision = "keep" | "discard" | "reassign";
type ReminderChoice = "start" | "not_today" | "stop" | "keep";
interface ReminderButton { label: string; choice: ReminderChoice }
interface ReminderView {
  id: string;
  kind: "start" | "stop" | "still_tracking";
  title: string;
  detail: string;
  primary: ReminderButton;
  secondary: ReminderButton;
}
interface RemindersView {
  enabled: boolean;
  start: boolean;
  stop: boolean;
  still_tracking: boolean;
  my_start: string;
  my_end: string;
  my_days: number[];
  schedule_note: string | null;
  today: string;
}
type RemindersInput = Omit<RemindersView, "schedule_note" | "today">;
/** What the family loop last reported (family-status.json), plus this computer's name (OK-203). */
interface FamilyView {
  device_name: string | null;
  message?: string | null;
  requests_allowed?: boolean | null;
  budget?: { daily_minutes: number | null; effective_budget: number | null; used_minutes: number | null; time_left_minutes: number | null; bonus_minutes: number } | null;
  requests?: { message: string | null; latest: { message: string; detail: string | null } | null } | null;
  transparency?: {
    title: string;
    can_see: string[];
    never_sees: string[];
    devices: { name: string; lines: string[] }[];
  } | null;
}

interface AppView {
  phase: "enroll" | "starting" | "running" | "stopping" | "revoked" | "error";
  /** Set on a family (child) device: the child's home replaces the work screens. */
  family?: FamilyView | null;
  error: string | null;
  tray: "idle" | "tracking" | "paused";
  label: string;
  elapsed: string | null;
  session_project_id: string | null;
  session_task_id: string | null;
  camera: string | null;
  today: string;
  activity: string | null;
  limit_today: string | null;
  limit_week: string | null;
  sync: string;
  banners: Banner[];
  idle: IdleView | null;
  reminder: ReminderView | null;
  reminders: RemindersView;
  can_start: boolean;
  require_project: boolean;
  projects: Project[];
  projects_supported: boolean | null;
  server_url: string | null;
  enroll_prefill: { server_url: string; code: string } | null;
  deployment: { server_url: string } | null;
  /** Signing in: waiting for the person to confirm in the browser. */
  sign_in: { user_code: string; approve_url: string; expires_at: string } | null;
  /** Why the last sign-in ended without connecting. */
  sign_in_error: string | null;
  /** The Track address this build connects to unless told otherwise. */
  default_server_url: string | null;
  simulated: boolean;
  version: string;
  /** The person's language; every string above is already in it (G27). */
  lang: Lang;
}
interface Item { key: string; collected: boolean; text: string; detail: string }
interface SessionNotice {
  project_id: string | null;
  task_id: string | null;
  title: string;
  items: Item[];
  not_collected: Item[];
  footer: string[];
  never: string;
  warning: string | null;
}

const tauri = window.__TAURI__;
const invoke = <T>(cmd: string, args?: Record<string, unknown>): Promise<T> =>
  tauri.core.invoke<T>(cmd, args);

let view: AppView | null = null;
let notice: { data: SessionNotice; review: boolean } | null = null;
let selectedProject = "";
let selectedTask = "";
let busy = false;
let error: string | null = null;
let projectsRequested = false;
// The "Reminders" settings section is open, and its last save error.
let settingsOpen = false;
// "Open when I sign in" (G10): read when the settings open; null until then.
let openAtLogin: boolean | null = null;
let settingsError: string | null = null;
// Shown under the start button when "Start tracking" needs a project first.
let startHint: string | null = null;
const enrollForm = { server: "", code: "", name: "" };
// The enrolment link last applied to the form, so typing over it isn't undone on the next view.
let appliedLink = "";
let fromLink = false;
// IT deployed this computer (G26): sign in, or connect with a work email and an emailed code.
const managed = { step: "signin" as "signin" | "email" | "code", email: "", useAdminCode: false };
// Signing in is the main way to connect; the code form is the alternative.
const signIn = { server: "", editing: false, useCode: false };

/** "openkin://enroll?server=…&code=…" pasted into the code field fills in both fields. */
function linkParts(text: string): { server: string; code: string } | null {
  const t = text.trim();
  if (!t.startsWith("openkin://")) return null;
  try {
    const u = new URL(t);
    const server = u.searchParams.get("server") ?? "";
    const code = u.searchParams.get("code") ?? "";
    return u.hostname === "enroll" && server && code ? { server: server.replace(/\/$/, ""), code } : null;
  } catch {
    return null;
  }
}
// The person's pending choice on the idle-return panel (reset for each new prompt).
const idleChoice: { id: string; decision: IdleDecision; project: string; task: string } = {
  id: "",
  decision: "keep",
  project: "",
  task: "",
};

// ----- tiny DOM helper ------------------------------------------------------------------

type Child = Node | string | null | undefined | false;
function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Record<string, unknown> = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === "class") el.className = String(v);
    else if (k.startsWith("on") && typeof v === "function") {
      el.addEventListener(k.slice(2), v as EventListener);
    } else if (k in el && k !== "list") {
      (el as unknown as Record<string, unknown>)[k] = v;
    } else el.setAttribute(k, String(v));
  }
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    el.append(typeof c === "string" ? document.createTextNode(c) : c);
  }
  return el;
}

const SVG_NS = "http://www.w3.org/2000/svg";
function cameraIcon(): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  for (const [k, v] of Object.entries({ width: "16", height: "16", viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": "2", "aria-hidden": "true" })) {
    svg.setAttribute(k, v);
  }
  const rect = document.createElementNS(SVG_NS, "rect");
  for (const [k, v] of Object.entries({ x: "3", y: "7", width: "18", height: "13", rx: "2" })) rect.setAttribute(k, v);
  const circle = document.createElementNS(SVG_NS, "circle");
  for (const [k, v] of Object.entries({ cx: "12", cy: "13.5", r: "3.5" })) circle.setAttribute(k, v);
  const path = document.createElementNS(SVG_NS, "path");
  path.setAttribute("d", "M9 7l1.5-3h3L15 7");
  svg.append(rect, circle, path);
  return svg;
}

// ----- actions ------------------------------------------------------------------------

async function run(fn: () => Promise<unknown>): Promise<void> {
  if (busy) return;
  busy = true;
  error = null;
  render();
  try {
    await fn();
  } catch (e) {
    error = typeof e === "string" ? e : e instanceof Error ? e.message : t("error.generic");
  } finally {
    busy = false;
    render();
  }
}

async function refresh(): Promise<void> {
  view = await invoke<AppView>("get_view");
  render();
}

function loadProjects(): void {
  if (projectsRequested || !view || view.phase !== "running") return;
  projectsRequested = true;
  invoke<AppView>("list_projects")
    .then((v) => {
      view = v;
      render();
    })
    .catch((e) => {
      projectsRequested = false;
      error = String(e);
      render();
    });
}

const opt = (s: string): string | null => (s === "" ? null : s);

async function prepareStart(): Promise<void> {
  const data = await invoke<SessionNotice>("prepare_session", {
    projectId: opt(selectedProject),
    taskId: opt(selectedTask),
  });
  notice = { data, review: false };
}

function onStart(): void {
  startHint = null;
  void run(prepareStart);
}

// A reminder's buttons. "Start tracking" continues into the same flow as the Start
// button (project picker, then the session-start notice).
function onReminder(r: ReminderView, choice: ReminderChoice): void {
  void run(async () => {
    view = await invoke<AppView>("resolve_reminder", { id: r.id, choice });
    if (choice !== "start") return;
    if (!view.can_start) return;
    if (view.require_project && !selectedProject) {
      startHint = t("pick.startHint");
      return;
    }
    await prepareStart();
  });
}

function saveReminders(change: Partial<RemindersInput>): void {
  if (!view) return;
  const r = view.reminders;
  const settings: RemindersInput = {
    enabled: r.enabled,
    start: r.start,
    stop: r.stop,
    still_tracking: r.still_tracking,
    my_start: r.my_start,
    my_end: r.my_end,
    my_days: r.my_days,
    ...change,
  };
  settingsError = null;
  invoke<AppView>("set_reminder_settings", { settings })
    .then((v) => {
      view = v;
    })
    .catch((e) => {
      settingsError = String(e);
    })
    .finally(render);
}

function onConfirmStart(): void {
  if (!notice) return;
  const { project_id, task_id } = notice.data;
  void run(async () => {
    view = await invoke<AppView>("start_session", { projectId: project_id, taskId: task_id });
    notice = null;
  });
}

function onBannerAction(b: Banner): void {
  const a = b.action;
  if (!a) return;
  void run(async () => {
    if (a.command === "review_collection") {
      notice = { data: await invoke<SessionNotice>("review_collection"), review: true };
    } else if (a.command === "request_permission" || a.command === "open_permission_settings") {
      await invoke(a.command, { name: a.arg });
    } else if (a.command === "install_update") {
      await invoke("install_update");
    } else if (a.command === "dismiss_banner") {
      await invoke("dismiss_banner", { id: a.arg });
    }
    await refresh();
  });
}

// ----- views --------------------------------------------------------------------------

function banners(v: AppView): Node[] {
  return v.banners.map((b) =>
    h(
      "div",
      { class: `banner ${b.kind}`, role: b.kind === "warn" ? "alert" : "status" },
      b.detail ? h("strong", { class: "banner-title" }, b.text) : h("span", {}, b.text),
      b.detail && h("span", { class: "banner-detail" }, b.detail),
      (b.action || b.dismissible) &&
        h(
          "div",
          { class: "row" },
          b.dismissible &&
            h("button", {
              class: "x",
              type: "button",
              onclick: () => void run(() => invoke("dismiss_banner", { id: b.id })),
            }, t("banner.dismiss")),
          b.action &&
            h("button", { class: "act", type: "button", onclick: () => onBannerAction(b) }, b.action.label),
        ),
    ),
  );
}

/** "TRACKING" from the Rust side, in sentence case for the status pill. */
function statusText(v: AppView): string {
  const l = v.label.toLocaleLowerCase(v.lang);
  return l.charAt(0).toLocaleUpperCase(v.lang) + l.slice(1);
}

function header(v: AppView): HTMLElement {
  const dotClass = v.tray === "tracking" ? "dot" : `dot ${v.tray}`;
  return h(
    "div",
    { class: "head" },
    h(
      "div",
      { class: "brand-row" },
      brandHead(),
      h("span", { class: `status ${v.tray}` }, h("span", { class: dotClass, "aria-hidden": "true" }), statusText(v)),
    ),
    v.elapsed && h("span", { class: "elapsed", "aria-label": t("head.elapsed") }, v.elapsed),
  );
}

function projectPickers(v: AppView): Node[] {
  const open = v.tray !== "idle";
  const projectValue = open ? v.session_project_id ?? "" : selectedProject;
  const taskValue = open ? v.session_task_id ?? "" : selectedTask;
  const project = v.projects.find((p) => p.id === projectValue);
  const projectSelect = h(
    "select",
    {
      disabled: open || busy,
      onchange: (e: Event) => {
        selectedProject = (e.target as HTMLSelectElement).value;
        selectedTask = "";
        render();
      },
    },
    h("option", { value: "" }, v.require_project ? t("pick.chooseProject") : t("pick.noProject")),
    ...v.projects.map((p) => h("option", { value: p.id }, p.name)),
  );
  // A recovered session's project may not be in the list (yet): still show it.
  if (projectValue && !project) projectSelect.append(h("option", { value: projectValue }, projectValue));
  projectSelect.value = projectValue;
  const tasks = project?.tasks ?? [];
  const taskSelect = h(
    "select",
    {
      disabled: open || busy || tasks.length === 0,
      onchange: (e: Event) => {
        selectedTask = (e.target as HTMLSelectElement).value;
      },
    },
    h("option", { value: "" }, tasks.length ? t("pick.noTask") : "—"),
    ...tasks.map((task) => h("option", { value: task.id }, task.name)),
  );
  if (taskValue && !tasks.some((task) => task.id === taskValue)) taskSelect.append(h("option", { value: taskValue }, taskValue));
  taskSelect.value = taskValue;
  const out: Node[] = [
    h("label", { class: "field" }, t("pick.project"), projectSelect),
    h("label", { class: "field" }, t("pick.task"), taskSelect),
  ];
  if (v.projects_supported === false) {
    out.push(h("p", { class: "hint" }, t("pick.unsupported")));
  }
  return out;
}

function sessionButtons(v: AppView): HTMLElement {
  if (v.tray === "idle") {
    const blocked = !v.can_start || busy || (v.require_project && !selectedProject);
    return h(
      "div",
      { class: "actions one" },
      h("button", { class: "btn-action", type: "button", disabled: blocked, onclick: onStart }, t("session.start")),
    );
  }
  const paused = v.tray === "paused";
  return h(
    "div",
    { class: "actions" },
    h(
      "button",
      {
        class: "btn-outline-light",
        type: "button",
        disabled: busy,
        onclick: () => void run(() => invoke(paused ? "resume_session" : "pause_session")),
      },
      paused ? t("session.resume") : t("session.pause"),
    ),
    h(
      "button",
      { class: "btn-solid-light", type: "button", disabled: busy, onclick: () => void run(() => invoke("stop_session")) },
      t("session.stop"),
    ),
  );
}

// A start / stop / "still tracking?" reminder: title, one line, two buttons.
function reminderCard(r: ReminderView): HTMLElement {
  return h(
    "div",
    { class: "banner info reminder", role: "status" },
    h("strong", { class: "banner-title" }, r.title),
    h("span", { class: "banner-detail" }, r.detail),
    h(
      "div",
      { class: "row" },
      h("button", { class: "x", type: "button", disabled: busy, onclick: () => onReminder(r, r.secondary.choice) }, r.secondary.label),
      h("button", { class: "act", type: "button", disabled: busy, onclick: () => onReminder(r, r.primary.choice) }, r.primary.label),
    ),
  );
}

const WEEKDAYS: [number, Key][] = [[1, "day.mon"], [2, "day.tue"], [3, "day.wed"], [4, "day.thu"], [5, "day.fri"], [6, "day.sat"], [7, "day.sun"]];

// "Reminders": employee-controlled, kept on this computer only.
function remindersSection(v: AppView): HTMLElement {
  const r = v.reminders;
  const toggle = (label: string, checked: boolean, disabled: boolean, change: (on: boolean) => Partial<RemindersInput>): HTMLElement =>
    h(
      "label",
      { class: `toggle${disabled ? " disabled" : ""}` },
      h("input", {
        type: "checkbox",
        checked,
        disabled,
        onchange: (e: Event) => saveReminders(change((e.target as HTMLInputElement).checked)),
      }),
      h("span", {}, label),
    );
  const off = !r.enabled;
  const hours: Node[] = r.schedule_note
    ? [h("p", { class: "hint" }, r.schedule_note)]
    : [
        h(
          "div",
          { class: "hours" },
          h("label", { class: "field" }, t("settings.start"), h("input", { type: "time", value: r.my_start, disabled: off, onchange: (e: Event) => saveReminders({ my_start: (e.target as HTMLInputElement).value }) })),
          h("label", { class: "field" }, t("settings.end"), h("input", { type: "time", value: r.my_end, disabled: off, onchange: (e: Event) => saveReminders({ my_end: (e.target as HTMLInputElement).value }) })),
        ),
        h(
          "fieldset",
          { class: "days" },
          h("legend", { class: "sr-only" }, t("settings.workdays")),
          ...WEEKDAYS.map(([d, name]) =>
            h(
              "label",
              { class: `day${r.my_days.includes(d) ? " on" : ""}` },
              h("input", {
                type: "checkbox",
                checked: r.my_days.includes(d),
                disabled: off,
                onchange: (e: Event) => {
                  const on = (e.target as HTMLInputElement).checked;
                  saveReminders({ my_days: on ? [...r.my_days, d] : r.my_days.filter((x) => x !== d) });
                },
              }),
              h("span", {}, t(name)),
            ),
          ),
        ),
      ];
  return h(
    "section",
    { class: "settings", "aria-label": t("settings.label") },
    h("span", { class: "section-h", id: "reminders-h" }, t("settings.reminders")),
    toggle(t("settings.remindersToggle"), r.enabled, false, (on) => ({ enabled: on })),
    toggle(t("settings.whenStart"), r.start, off, (on) => ({ start: on })),
    toggle(t("settings.whenEnd"), r.stop, off, (on) => ({ stop: on })),
    toggle(t("settings.everyHour"), r.still_tracking, off, (on) => ({ still_tracking: on })),
    h("span", { class: "label" }, t("settings.myHours")),
    ...hours,
    h("p", { class: "hint" }, t("settings.localOnly", { today: r.today })),
    h("span", { class: "section-h" }, t("settings.thisComputer")),
    h(
      "label",
      { class: `toggle${openAtLogin === null ? " disabled" : ""}` },
      h("input", {
        type: "checkbox",
        checked: openAtLogin === true,
        disabled: openAtLogin === null,
        onchange: (e: Event) => {
          const enabled = (e.target as HTMLInputElement).checked;
          settingsError = null;
          invoke<boolean>("set_open_at_login", { enabled })
            .then((on) => {
              openAtLogin = on;
            })
            .catch((err: unknown) => {
              settingsError = String(err);
            })
            .finally(render);
        },
      }),
      h("span", {}, t("settings.openAtLogin")),
    ),
    h("p", { class: "hint" }, t("settings.openAtLoginHint")),
    settingsError && h("p", { class: "error", role: "alert" }, settingsError),
  );
}

function onResolveIdle(iv: IdleView): void {
  const move = idleChoice.decision === "reassign";
  void run(async () => {
    view = await invoke<AppView>("resolve_idle", {
      id: iv.id,
      decision: idleChoice.decision,
      projectId: move ? opt(idleChoice.project) : null,
      taskId: move ? opt(idleChoice.task) : null,
    });
  });
}

// "Welcome back": what should happen to the idle run the person just came back from.
// Only they can answer; tracking carries on whatever they pick.
function idleView(v: AppView, iv: IdleView): HTMLElement {
  if (idleChoice.id !== iv.id) {
    Object.assign(idleChoice, { id: iv.id, decision: "keep", project: "", task: "" });
    error = null;
  }
  const canMove = iv.targets.length > 0;
  const choice = (value: IdleDecision, text: string, enabled = true): HTMLElement => {
    const on = idleChoice.decision === value;
    return h(
      "label",
      { class: `choice${on ? " on" : ""}${enabled ? "" : " disabled"}` },
      h("input", {
        type: "radio",
        name: "idle-choice",
        value,
        checked: on,
        disabled: busy || !enabled,
        onchange: () => {
          idleChoice.decision = value;
          error = null;
          render();
        },
      }),
      h("span", {}, text),
    );
  };
  const move = idleChoice.decision === "reassign";
  const target = iv.targets.find((p) => p.id === idleChoice.project);
  const tasks = target?.tasks ?? [];
  const picker: Node[] = [];
  if (move) {
    const projectSelect = h(
      "select",
      {
        disabled: busy,
        onchange: (e: Event) => {
          idleChoice.project = (e.target as HTMLSelectElement).value;
          idleChoice.task = "";
          render();
        },
      },
      h("option", { value: "" }, t("pick.chooseProject")),
      ...iv.targets.map((p) => h("option", { value: p.id }, p.name)),
    );
    projectSelect.value = idleChoice.project;
    picker.push(h("label", { class: "field" }, t("pick.project"), projectSelect));
    if (tasks.length > 0) {
      const taskSelect = h(
        "select",
        {
          disabled: busy,
          onchange: (e: Event) => {
            idleChoice.task = (e.target as HTMLSelectElement).value;
          },
        },
        h("option", { value: "" }, t("pick.noTask")),
        ...tasks.map((task) => h("option", { value: task.id }, task.name)),
      );
      taskSelect.value = idleChoice.task;
      picker.push(h("label", { class: "field" }, t("pick.task"), taskSelect));
    }
    picker.push(h("p", { class: "hint" }, t("idle.correction")));
  }
  const primary =
    idleChoice.decision === "keep" ? iv.keep_label : idleChoice.decision === "discard" ? iv.discard_label : iv.reassign_label;
  return h(
    "section",
    { class: "popover", "aria-labelledby": "idle-h" },
    header(v),
    h(
      "div",
      { class: "idle-panel" },
      h("h1", { class: "title", id: "idle-h" }, iv.title),
      h("p", { class: "idle-meta" }, h("span", { class: "mono" }, iv.times), " · ", iv.project),
      h(
        "fieldset",
        { class: "choices" },
        h("legend", { class: "sr-only" }, t("idle.question")),
        choice("keep", t("idle.keep")),
        choice("discard", t("idle.discard")),
        choice("reassign", t("idle.move"), canMove),
      ),
      !canMove && h("p", { class: "hint" }, t("idle.noTarget")),
      ...picker,
      error && h("p", { class: "error", role: "alert" }, error),
      h(
        "div",
        { class: "actions one" },
        h(
          "button",
          { class: "btn-action", type: "button", disabled: busy || (move && !idleChoice.project), onclick: () => onResolveIdle(iv) },
          primary,
        ),
      ),
      h("p", { class: "idle-foot" }, t("idle.foot")),
    ),
  );
}

function mainView(v: AppView): HTMLElement {
  loadProjects();
  if (v.idle) return idleView(v, v.idle);
  return h(
    "section",
    { class: "popover", "aria-label": "Clearkin" },
    header(v),
    v.reminder && reminderCard(v.reminder),
    ...banners(v),
    v.camera && h("div", { class: "badge" }, cameraIcon(), v.camera),
    ...projectPickers(v),
    sessionButtons(v),
    v.tray === "idle" && startHint && h("p", { class: "hint" }, startHint),
    error && h("p", { class: "error", role: "alert" }, error),
    h(
      "div",
      { class: "today" },
      h("span", { class: "label" }, t("main.today")),
      h(
        "span",
        { class: "value" },
        h("span", { class: "mono" }, v.today),
        v.activity ? t("main.activity") : "",
        v.activity ? h("span", { class: "mono" }, v.activity) : "",
      ),
    ),
    (v.limit_today || v.limit_week) &&
      h(
        "div",
        { class: "limits" },
        h("span", { class: "label" }, t("main.workLimit")),
        h("span", { class: "value" }, ...[v.limit_today, v.limit_week].filter((l): l is string => !!l).map((l) => h("span", { class: "mono" }, l))),
      ),
    h(
      "div",
      { class: "foot" },
      h("span", {}, v.sync),
      h("button", { class: "link", type: "button", onclick: () => void run(() => invoke("open_dashboard")) }, t("main.dashboard")),
    ),
    settingsOpen && remindersSection(v),
    h(
      "div",
      { class: "small-links" },
      h("span", { class: "hint" }, `v${v.version}`),
      h(
        "button",
        {
          class: "link",
          type: "button",
          "aria-expanded": String(settingsOpen),
          onclick: () => {
            settingsOpen = !settingsOpen;
            settingsError = null;
            if (settingsOpen)
              invoke<boolean>("get_open_at_login")
                .then((on) => {
                  openAtLogin = on;
                })
                .catch(() => {
                  openAtLogin = null;
                })
                .finally(render);
            render();
          },
        },
        settingsOpen ? t("settings.close") : t("settings.open"),
      ),
      h("button", { class: "link", type: "button", onclick: () => void invoke("quit_app") }, v.tray === "idle" ? t("main.quit") : t("main.stopQuit")),
    ),
  );
}

function noticeView(n: SessionNotice, review: boolean): HTMLElement {
  const screenshots = (i: Item): boolean => i.key === "screenshots.enabled";
  return h(
    "section",
    { class: "notice", "aria-labelledby": "notice-h" },
    h("h2", { id: "notice-h" }, review ? t("notice.nowCollects") : n.title),
    h("p", { class: "lead" }, t("notice.lead")),
    h(
      "ul",
      {},
      ...n.items.map((i) =>
        h("li", { class: screenshots(i) ? "strong" : "" }, h("span", { class: "text" }, i.text), h("span", { class: "detail" }, i.detail)),
      ),
    ),
    n.warning && h("p", { class: "warnline", role: "note" }, n.warning),
    ...n.footer.map((f) => h("p", { class: "fine" }, f)),
    n.not_collected.length > 0 &&
      h(
        "details",
        {},
        h("summary", {}, t("notice.notCollected")),
        h("ul", {}, ...n.not_collected.map((i) => h("li", {}, i.text))),
        h("p", {}, t("notice.never", { list: n.never })),
      ),
    error && h("p", { class: "warnline", role: "alert" }, error),
    h("div", { class: review ? "buttons one" : "buttons" }, ...noticeButtons(review)),
  );
}

function noticeButtons(review: boolean): HTMLElement[] {
  const close = (): void => {
    notice = null;
    error = null;
    render();
  };
  if (review) {
    return [h("button", { class: "btn-action", type: "button", onclick: close }, t("notice.ok"))];
  }
  return [
    h("button", { class: "btn-outline-dark", type: "button", disabled: busy, onclick: close }, t("notice.otherProject")),
    h("button", { class: "btn-action", type: "button", disabled: busy, onclick: onConfirmStart }, t("notice.start")),
  ];
}

function managedEnrollView(v: AppView, server: string): HTMLElement {
  const field = (label: string, value: string, set: (s: string) => void, attrs: Record<string, unknown>): HTMLElement =>
    h(
      "label",
      { class: "field" },
      label,
      h("input", { value, disabled: busy, oninput: (e: Event) => set((e.target as HTMLInputElement).value), ...attrs }),
    );
  const askForCode = (e: Event): void => {
    e.preventDefault();
    void run(async () => {
      await invoke("request_email_code", { email: managed.email.trim() });
      managed.step = "code";
    });
  };
  const connect = (e: Event): void => {
    e.preventDefault();
    void run(async () => {
      view = await invoke<AppView>("enroll", { serverUrl: server, code: enrollForm.code, deviceName: opt(enrollForm.name.trim()) });
      enrollForm.code = "";
    });
  };
  const go = (step: typeof managed.step): void => {
    managed.step = step;
    error = null;
    render();
  };
  if (managed.step === "signin")
    return signInView(v, server, false, h("button", { class: "link", type: "button", onclick: () => go("email") }, t("signin.otherWays")));
  const other = h(
    "div",
    { class: "small-links" },
    managed.step === "code"
      ? h("button", { class: "link", type: "button", onclick: () => go("email") }, t("managed.again"))
      : h("button", { class: "link", type: "button", onclick: () => go("signin") }, t("signin.instead")),
    h("button", { class: "link", type: "button", onclick: () => { managed.useAdminCode = true; error = null; render(); } }, t("managed.adminCode")),
  );
  const head = [
    brandHead(),
  ];
  if (managed.step === "email")
    return h(
      "form",
      { class: "popover", onsubmit: askForCode },
      ...head,
      h("h1", { class: "title" }, t("managed.title")),
      h("p", { class: "muted" }, t("managed.intro", { server })),
      v.phase === "error" && v.error && h("p", { class: "error", role: "alert" }, v.error),
      field(t("managed.email"), managed.email, (s) => (managed.email = s), { type: "email", required: true, autocomplete: "email", spellcheck: false }),
      error && h("p", { class: "error", role: "alert" }, error),
      h("div", { class: "actions one" }, h("button", { class: "btn-action", type: "submit", disabled: busy }, busy ? t("managed.sending") : t("managed.send"))),
      other,
    );
  return h(
    "form",
    { class: "popover", onsubmit: connect },
    ...head,
    h("h1", { class: "title" }, t("managed.checkTitle")),
    h("p", { class: "muted" }, t("managed.checkIntro", { email: managed.email })),
    field(t("managed.code"), enrollForm.code, (s) => (enrollForm.code = s), { required: true, autocomplete: "one-time-code", spellcheck: false, placeholder: "ABCD-EFGH-JK" }),
    field(t("enroll.deviceName"), enrollForm.name, (s) => (enrollForm.name = s), { placeholder: t("enroll.deviceNamePlaceholder") }),
    error && h("p", { class: "error", role: "alert" }, error),
    h("div", { class: "actions one" }, h("button", { class: "btn-action", type: "submit", disabled: busy }, busy ? t("enroll.connecting") : t("enroll.connect"))),
    other,
  );
}

/** "track.example.com" for the server line; the address itself when it isn't a URL. */
function hostOf(server: string): string {
  try {
    return new URL(server).host || server;
  } catch {
    return server;
  }
}

// ----- signing in to connect ---------------------------------------------------------

/** A 24px stroke icon from path data (Lucide-style, drawn here; no icon font). */
function icon(paths: string[], size = 18, cls = ""): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  const attrs: Record<string, string> = { width: String(size), height: String(size), viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": "2", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" };
  if (cls) attrs.class = cls;
  for (const [k, v] of Object.entries(attrs)) svg.setAttribute(k, v);
  for (const d of paths) {
    const path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("d", d);
    svg.append(path);
  }
  return svg;
}
const ICONS = {
  external: ["M15 3h6v6", "M10 14 21 3", "M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"],
  lock: ["M7 11V7a5 5 0 0 1 10 0v4", "M5 11h14v10H5z"],
  laptop: ["M4 5h16v10H4z", "M2 19h20"],
  browser: ["M3 4h18v16H3z", "M3 9h18", "M7 6.5h.01", "M10 6.5h.01"],
  check: ["M20 6 9 17l-5-5"],
  eye: ["M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z", "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z"],
  shield: ["M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z", "m9 12 2 2 4-4"],
  alert: ["M12 8v5", "M12 16.5h.01", "M10.3 3.9 1.8 18.5A2 2 0 0 0 3.5 21.5h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"],
};

/** Signing in moves through three steps; the bar shows where the person is. */
function stepsBar(at: 1 | 2 | 3): HTMLElement {
  return h(
    "div",
    { class: "steps-bar", role: "img", "aria-label": t("signin.stepOf", { n: String(at) }) },
    ...[1, 2, 3].map((n) => h("span", { class: n < at ? "done" : n === at ? "on" : "" })),
  );
}

function brandHead(): HTMLElement {
  return h("span", { class: "brand" }, h("img", { src: "img/openkin-mark.svg", alt: "" }), "Clearkin");
}

function alertLine(text: string): HTMLElement {
  return h("p", { class: "alert", role: "alert" }, icon(ICONS.alert, 16), h("span", {}, text));
}

/** "9:41" left until `expiresAt`, or null once it has passed. */
function timeLeft(expiresAt: string): string | null {
  const ms = new Date(expiresAt).getTime() - Date.now();
  if (!Number.isFinite(ms) || ms <= 0) return null;
  const s = Math.ceil(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
// The countdown ticks on its own: the view only arrives when something changes.
setInterval(() => {
  const el = document.getElementById("signin-left");
  const at = el?.dataset.expires;
  if (el && at) el.textContent = t("signin.expiresIn", { left: timeLeft(at) ?? "0:00" });
}, 1000);
// "Browser didn't open?" shows the address to open by hand.
let showLink = false;
// A sign-in was waiting; when the app then starts, say "You're connected" once.
let wasSigningIn = false;
let justConnected = false;

/** Waiting for the person to confirm in the browser: the code to compare, and a way out. */
function signInWaitingView(s: NonNullable<AppView["sign_in"]>): HTMLElement {
  const [a, b] = s.user_code.split("-");
  const tiles = (part: string | undefined): HTMLElement[] => [...(part ?? "")].map((c) => h("span", { class: "tile" }, c));
  return h(
    "section",
    { class: "popover signin" },
    brandHead(),
    stepsBar(2),
    h("h1", { class: "title" }, t("signin.waitTitle")),
    h(
      "div",
      { class: "link-visual", "aria-hidden": "true" },
      h("span", { class: "end" }, icon(ICONS.laptop, 22)),
      h("span", { class: "wire" }, h("span", { class: "spark" })),
      h("span", { class: "end" }, icon(ICONS.browser, 22)),
    ),
    h(
      "div",
      { class: "code-card" },
      h("span", { class: "hint" }, t("signin.codeLabel")),
      h(
        "div",
        { class: "tiles mono", role: "text", "aria-label": s.user_code.split("").join(" ") },
        ...tiles(a),
        h("span", { class: "dash" }, "–"),
        ...tiles(b),
      ),
      h("span", { class: "hint" }, t("signin.codeCheck")),
    ),
    h(
      "p",
      { class: "waiting", role: "status" },
      h("span", { class: "pulse", "aria-hidden": "true" }),
      h("span", {}, t("signin.waiting")),
      h("span", { id: "signin-left", class: "left mono", "data-expires": s.expires_at }, t("signin.expiresIn", { left: timeLeft(s.expires_at) ?? "0:00" })),
    ),
    error && alertLine(error),
    h(
      "div",
      { class: "actions one" },
      h("button", { class: "btn-outline-light with-icon", type: "button", disabled: busy, onclick: () => void run(() => invoke("reopen_sign_in")) }, icon(ICONS.external, 16), t("signin.reopen")),
    ),
    showLink && h("p", { class: "manual-link" }, h("span", { class: "hint" }, t("signin.openByHand")), h("span", { class: "url mono" }, s.approve_url)),
    h(
      "div",
      { class: "small-links" },
      h("button", { class: "link", type: "button", disabled: busy, onclick: () => void run(async () => { showLink = false; wasSigningIn = false; view = await invoke<AppView>("cancel_sign_in"); }) }, t("signin.cancel")),
      !showLink && h("button", { class: "link", type: "button", onclick: () => { showLink = true; render(); } }, t("signin.noBrowser")),
    ),
  );
}

/** Just connected by signing in: say so once, then the main view. */
function connectedView(v: AppView): HTMLElement {
  return h(
    "section",
    { class: "popover signin" },
    brandHead(),
    stepsBar(3),
    h("div", { class: "success-mark", "aria-hidden": "true" }, icon(ICONS.check, 34, "draw")),
    h("h1", { class: "title center" }, t("signin.doneTitle")),
    h("p", { class: "muted center" }, t("signin.doneBody", { host: hostOf(v.server_url ?? "") })),
    h(
      "ul",
      { class: "promise" },
      h("li", {}, icon(ICONS.lock, 16), h("span", {}, t("signin.private"))),
      h("li", {}, icon(ICONS.check, 16), h("span", {}, t("signin.doneWhat"))),
    ),
    h("div", { class: "actions one push" }, h("button", { class: "btn-action", type: "button", onclick: () => { justConnected = false; render(); } }, t("signin.doneButton"))),
  );
}

/**
 * The main way to connect: sign in on the web. `server` is the address to use, or "" when
 * none is known yet (then the field shows); `changeable` lets the person pick another one.
 * `left` is the footer's left link (the other way to connect).
 */
function signInView(v: AppView, server: string, changeable: boolean, left: HTMLElement): HTMLElement {
  if (v.sign_in) return signInWaitingView(v.sign_in);
  const editing = !server || signIn.editing;
  const builtIn = v.default_server_url;
  const submit = (e: Event): void => {
    e.preventDefault();
    const target = (editing ? signIn.server : server).trim();
    void run(async () => {
      showLink = false;
      view = await invoke<AppView>("sign_in", { serverUrl: target, deviceName: null });
      signIn.server = target;
      signIn.editing = false;
    });
  };
  const step = (n: string, title: string, body: string): HTMLElement =>
    h("li", {}, h("span", { class: "num mono" }, n), h("span", { class: "text" }, h("strong", {}, title), h("span", {}, body)));
  let serverPart: HTMLElement | null = null;
  if (editing)
    serverPart = h(
      "div",
      { class: "server-edit" },
      h(
        "label",
        { class: "field" },
        t("enroll.server"),
        h("input", {
          value: signIn.server,
          type: "url",
          placeholder: "https://track.example.com",
          required: true,
          autocomplete: "url",
          spellcheck: false,
          disabled: busy,
          oninput: (e: Event) => (signIn.server = (e.target as HTMLInputElement).value),
        }),
      ),
      builtIn &&
        h("button", { class: "link inline", type: "button", disabled: busy, onclick: () => { signIn.server = builtIn; signIn.editing = false; error = null; render(); } }, t("signin.useDefault", { host: hostOf(builtIn) })),
    );
  else if (server !== builtIn || !changeable)
    serverPart = h(
      "p",
      { class: "server-chip" },
      h("span", { class: "label mono" }, t("signin.serverLabel")),
      h("span", { class: "host" }, hostOf(server)),
      changeable && h("button", { class: "link inline", type: "button", disabled: busy, onclick: () => { signIn.server = server; signIn.editing = true; render(); } }, t("signin.change")),
    );
  const otherServer =
    changeable && !editing && server === builtIn
      ? h("button", { class: "link", type: "button", disabled: busy, onclick: () => { signIn.server = ""; signIn.editing = true; render(); } }, t("signin.otherServer"))
      : h("span", {});
  const problem = (v.phase === "error" && v.error) || error || v.sign_in_error;
  return h(
    "form",
    { class: "popover signin", onsubmit: submit },
    brandHead(),
    stepsBar(1),
    h("h1", { class: "title" }, t("signin.title")),
    h("p", { class: "muted" }, t("signin.intro")),
    h(
      "ol",
      { class: "how" },
      step("1", t("signin.s1"), t("signin.s1b")),
      step("2", t("signin.s2"), t("signin.s2b")),
      step("3", t("signin.s3"), t("signin.s3b")),
    ),
    serverPart,
    problem && alertLine(problem),
    h(
      "div",
      { class: "actions one" },
      h("button", { class: "btn-action with-icon", type: "submit", disabled: busy }, busy ? t("signin.opening") : t("signin.button"), !busy && icon(ICONS.external, 16)),
    ),
    h("p", { class: "privacy" }, icon(ICONS.lock, 14), h("span", {}, t("signin.private"))),
    h("div", { class: "small-links" }, left, otherServer),
  );
}

function enrollView(v: AppView): HTMLElement {
  if (v.deployment && !managed.useAdminCode) return managedEnrollView(v, v.deployment.server_url);
  const p = v.enroll_prefill;
  if (p && `${p.server_url} ${p.code}` !== appliedLink) {
    appliedLink = `${p.server_url} ${p.code}`;
    enrollForm.server = p.server_url;
    enrollForm.code = p.code;
    fromLink = true;
    // A link brings a code: show the code form, filled in.
    signIn.useCode = true;
  }
  if (!signIn.useCode || v.sign_in) {
    const known = signIn.server || v.server_url || v.default_server_url || "";
    return signInView(
      v,
      known,
      true,
      h("button", { class: "link", type: "button", onclick: () => { signIn.useCode = true; error = null; if (!enrollForm.server) enrollForm.server = known; render(); } }, t("signin.haveCode")),
    );
  }
  const input = (key: keyof typeof enrollForm, label: string, attrs: Record<string, unknown>): HTMLElement =>
    h(
      "label",
      { class: "field" },
      label,
      h("input", {
        value: enrollForm[key],
        oninput: (e: Event) => {
          const value = (e.target as HTMLInputElement).value;
          const parts = key === "code" ? linkParts(value) : null;
          if (parts) {
            enrollForm.server = parts.server;
            enrollForm.code = parts.code;
            fromLink = true;
            render();
            return;
          }
          enrollForm[key] = value;
        },
        disabled: busy,
        ...attrs,
      }),
    );
  return h(
    "form",
    {
      class: "popover",
      onsubmit: (e: Event) => {
        e.preventDefault();
        void run(async () => {
          view = await invoke<AppView>("enroll", {
            serverUrl: enrollForm.server,
            code: enrollForm.code,
            deviceName: opt(enrollForm.name.trim()),
          });
          enrollForm.code = "";
        });
      },
    },
    brandHead(),
    h("h1", { class: "title" }, t("enroll.title")),
    h("p", { class: "muted" }, t("enroll.intro")),
    fromLink && h("p", { class: "hint", role: "status" }, t("enroll.fromLink")),
    v.phase === "error" && v.error && h("p", { class: "error", role: "alert" }, v.error),
    input("server", t("enroll.server"), { type: "url", placeholder: "https://track.example.com", required: true, autocomplete: "url", spellcheck: false }),
    input("code", t("enroll.code"), { placeholder: t("enroll.codePlaceholder"), required: true, autocomplete: "one-time-code", spellcheck: false }),
    input("name", t("enroll.deviceName"), { placeholder: t("enroll.deviceNamePlaceholder") }),
    error && h("p", { class: "error", role: "alert" }, error),
    h("div", { class: "actions one" }, h("button", { class: "btn-action", type: "submit", disabled: busy }, busy ? t("enroll.connecting") : t("enroll.connect"))),
    h(
      "div",
      { class: "small-links" },
      h("button", { class: "link", type: "button", onclick: () => { signIn.useCode = false; fromLink = false; error = null; render(); } }, t("signin.instead")),
      h("span", {}),
    ),
  );
}

function revokedView(): HTMLElement {
  return h(
    "section",
    { class: "popover" },
    brandHead(),
    h("h1", { class: "title" }, t("revoked.title")),
    h("p", { class: "muted" }, t("revoked.body")),
    h("div", { class: "actions one" }, h("button", { class: "btn-action", type: "button", onclick: () => void run(async () => { view = await invoke<AppView>("reenroll"); }) }, t("revoked.again"))),
    h("div", { class: "small-links" }, h("span", {}), h("button", { class: "link", type: "button", onclick: () => void invoke("quit_app") }, t("main.quit"))),
  );
}

function simpleView(text: string): HTMLElement {
  return h("section", { class: "popover" }, brandHead(), h("p", { class: "muted" }, text));
}

// ----- child home (family device, OK-203, FR-1, FR-2, FR-7) -------------------------------
// The child's answer to the last "ask for more time", until the loop reports it.
let askMessage: string | null = null;

function minutesText(m: number): string {
  if (m < 60) return t("child.min", { n: String(m) });
  const hh = Math.floor(m / 60);
  const mm = m % 60;
  return mm ? t("child.hmin", { h: String(hh), m: String(mm) }) : t("child.h", { h: String(hh) });
}

function ask(minutes: number): void {
  void run(async () => {
    askMessage = await invoke<string>("ask_more_time", { minutes });
    view = await invoke<AppView>("get_view");
  });
}

function childView(f: FamilyView, version: string): HTMLElement {
  const b = f.budget;
  const tr = f.transparency;
  const left = b?.time_left_minutes ?? null;
  const total = b?.effective_budget ?? null;
  const timeCard =
    left !== null && total
      ? h(
          "div",
          { class: "left-card" },
          h("p", { class: "left-num" }, h("strong", {}, minutesText(left)), h("span", {}, t("child.leftToday"))),
          h(
            "div",
            {
              class: left < 15 ? "meter low" : "meter",
              role: "progressbar",
              "aria-label": t("child.leftToday"),
              "aria-valuemin": "0",
              "aria-valuemax": String(total),
              "aria-valuenow": String(left),
            },
            h("span", { style: `width: ${Math.max(0, Math.min(100, Math.round((left / total) * 100)))}%` }),
          ),
          h("p", { class: "hint" }, t("child.used", { used: minutesText(b?.used_minutes ?? 0), total: minutesText(total) })),
        )
      : h("div", { class: "left-card" }, h("p", { class: "left-num" }, h("strong", {}, t("child.noLimit"))));
  const latest = f.requests?.latest;
  const answer = latest
    ? h("div", { class: "answer", role: "status" }, h("strong", {}, latest.message))
    : null;
  const asking = f.requests_allowed
    ? [
        h("p", { class: "section-h" }, t("child.askMore")),
        h(
          "div",
          { class: "asks" },
          ...[15, 30, 60].map((m) =>
            h("button", { class: "btn-solid-light", type: "button", disabled: busy, onclick: () => ask(m) }, `+${m} min`),
          ),
        ),
        (askMessage ?? f.requests?.message) && h("p", { class: "hint", role: "status" }, askMessage ?? f.requests?.message ?? ""),
      ]
    : [];
  const device = tr?.devices.find((d) => d.name === f.device_name) ?? (tr?.devices.length === 1 ? tr.devices[0] : undefined);
  const seeing = tr
    ? [
        h("h2", { class: "section-h" }, tr.title),
        h("ul", { class: "list" }, ...tr.can_see.map((x) => h("li", {}, icon(ICONS.eye, 16), h("span", {}, x)))),
        h("h2", { class: "section-h" }, t("child.neverSees")),
        h("ul", { class: "list never" }, ...tr.never_sees.map((x) => h("li", {}, icon(ICONS.shield, 16), h("span", {}, x)))),
      ]
    : [h("p", { class: "hint" }, t("child.loading"))];
  return h(
    "section",
    { class: "popover", "aria-label": "Clearkin" },
    h(
      "div",
      { class: "brand-row" },
      brandHead(),
      h("span", { class: "on-pill" }, f.device_name ? t("child.onDevice", { device: f.device_name }) : t("child.on")),
    ),
    f.message && h("p", { class: "alert", role: "status" }, icon(ICONS.alert, 16), h("span", {}, f.message)),
    timeCard,
    answer,
    ...asking,
    error && alertLine(error),
    ...seeing,
    device &&
      device.lines.length > 0 &&
      h("p", { class: "protect" }, icon(ICONS.lock, 14), h("span", {}, device.lines.join(" "))),
    h(
      "div",
      { class: "small-links" },
      h("span", { class: "hint" }, `v${version}`),
      h("button", { class: "link", type: "button", onclick: () => void invoke("open_home") }, t("child.openWindow")),
    ),
  );
}
// ---- Main window (label "home"): sidebar + one big status, in the style of a desktop app. ----
const IS_HOME = new URLSearchParams(location.search).get("w") === "home";
type Tab = "home" | "seeing" | "help";
let tab: Tab = "home";
let picking = false;

const NAV: [Tab, Key, string[]][] = [
  ["home", "nav.home", ["M3 11 12 4l9 7", "M5 10v10h14V10"]],
  ["seeing", "nav.seeing", ICONS.eye],
  ["help", "nav.help", ["M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3", "M12 17h.01", "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z"]],
];

function go(next: Tab): void {
  tab = next;
  picking = false;
  render();
  (document.querySelector(".pane h1") as HTMLElement | null)?.focus();
}

function sidebar(f: FamilyView | null, version: string): HTMLElement {
  return h(
    "nav",
    { class: "side", "aria-label": t("nav.label") },
    h("div", { class: "side-brand" }, h("img", { src: "img/openkin-mark.svg", alt: "" }), h("span", {}, "Clearkin")),
    f &&
      h(
        "ul",
        { class: "side-nav" },
        ...NAV.map(([id, key, paths]) =>
          h(
            "li",
            {},
            h(
              "button",
              { type: "button", class: tab === id ? "on" : "", "aria-current": tab === id ? "page" : null, onclick: () => go(id) },
              icon(paths, 18),
              h("span", {}, t(key)),
            ),
          ),
        ),
      ),
    h(
      "div",
      { class: "side-foot" },
      f && h("span", { class: "on-pill" }, f.device_name ? t("child.onDevice", { device: f.device_name }) : t("child.on")),
      h("span", { class: "hint" }, `v${version}`),
    ),
  );
}

function askBlock(f: FamilyView): Node[] {
  if (!f.requests_allowed) return [];
  const status = askMessage ?? f.requests?.message;
  if (!picking) {
    return [
      h("button", { class: "cta", type: "button", disabled: busy, onclick: () => { picking = true; render(); } }, t("home.ask")),
      status ? h("p", { class: "pane-note", role: "status" }, status) : null,
    ].filter(Boolean) as Node[];
  }
  return [
    h("p", { class: "pane-note" }, t("home.pick")),
    h(
      "div",
      { class: "cta-row" },
      ...[15, 30, 60].map((m) =>
        h("button", { class: "cta small", type: "button", disabled: busy, onclick: () => { picking = false; ask(m); } }, `+${m} min`),
      ),
      h("button", { class: "ghost", type: "button", onclick: () => { picking = false; render(); } }, t("home.cancel")),
    ),
  ];
}

function homePane(f: FamilyView): HTMLElement {
  const b = f.budget;
  const left = b?.time_left_minutes ?? null;
  const total = b?.effective_budget ?? null;
  const latest = f.requests?.latest;
  return h(
    "section",
    { class: "pane center" },
    h(
      "h1",
      { tabindex: "-1" },
      left !== null && total ? h("span", {}, h("strong", {}, minutesText(left)), " ", t("child.leftToday")) : t("child.noLimit"),
    ),
    left !== null && total
      ? h(
          "div",
          { class: left < 15 ? "meter low" : "meter", role: "progressbar", "aria-label": t("child.leftToday"), "aria-valuemin": "0", "aria-valuemax": String(total), "aria-valuenow": String(left) },
          h("span", { style: `width: ${Math.max(0, Math.min(100, Math.round((left / total) * 100)))}%` }),
        )
      : null,
    left !== null && total
      ? h("p", { class: "pane-sub" }, t("child.used", { used: minutesText(b?.used_minutes ?? 0), total: minutesText(total) }))
      : null,
    f.message && h("p", { class: "pane-alert", role: "status" }, icon(ICONS.alert, 16), h("span", {}, f.message)),
    latest && h("p", { class: "pane-answer", role: "status" }, latest.message),
    ...askBlock(f),
    error && h("p", { class: "pane-alert", role: "alert" }, icon(ICONS.alert, 16), h("span", {}, error)),
    h("button", { class: "link-light", type: "button", onclick: () => go("seeing") }, t("home.seeAll"), " →"),
  );
}

function seeingPane(f: FamilyView): HTMLElement {
  const tr = f.transparency;
  const device = tr?.devices.find((d) => d.name === f.device_name) ?? (tr?.devices.length === 1 ? tr.devices[0] : undefined);
  if (!tr) return h("section", { class: "pane" }, h("h1", { tabindex: "-1" }, t("nav.seeing")), h("p", { class: "pane-sub" }, t("child.loading")));
  return h(
    "section",
    { class: "pane" },
    h("h1", { tabindex: "-1" }, tr.title),
    h(
      "div",
      { class: "cols" },
      h("div", { class: "glass" }, h("h2", {}, icon(ICONS.eye, 18), t("see.can")), h("ul", {}, ...tr.can_see.map((x) => h("li", {}, x)))),
      h("div", { class: "glass never" }, h("h2", {}, icon(ICONS.shield, 18), t("child.neverSees")), h("ul", {}, ...tr.never_sees.map((x) => h("li", {}, x)))),
    ),
    device && device.lines.length > 0 && h("p", { class: "pane-note" }, icon(ICONS.lock, 14), " ", device.lines.join(" ")),
  );
}

function helpPane(): HTMLElement {
  return h(
    "section",
    { class: "pane" },
    h("h1", { tabindex: "-1" }, t("help.title")),
    h("div", { class: "glass prose" }, ...(["help.what", "help.see", "help.remove", "help.talk"] as Key[]).map((k) => h("p", {}, t(k)))),
  );
}

function homeWindow(v: AppView | null, fallback: HTMLElement): HTMLElement {
  const f = v?.phase === "running" && !notice ? v.family ?? null : null;
  let pane: HTMLElement;
  if (!f) pane = h("section", { class: "pane center" }, h("div", { class: "card-host" }, fallback));
  else if (tab === "seeing") pane = seeingPane(f);
  else if (tab === "help") pane = helpPane();
  else pane = homePane(f);
  return h("div", { class: "win" }, sidebar(f, v?.version ?? ""), h("main", { class: "stage" }, pane));
}

// The family loop rewrites its status on its own; nothing pushes it, so read it again while open.
setInterval(() => {
  if (view?.family && !busy && !document.hidden) {
    void invoke<AppView>("get_view").then((v) => {
      view = v;
      render();
    }).catch(() => undefined);
  }
}, 30_000);

function render(): void {
  const root = document.getElementById("app");
  if (!root) return;
  const v = view;
  // The person's language from the Rust side; before the first view, the computer's (G27).
  setLang(v?.lang ?? browserLang());
  if (v?.sign_in) wasSigningIn = true;
  else if (v?.sign_in_error) wasSigningIn = false;
  else if (wasSigningIn && v && (v.phase === "starting" || v.phase === "running")) {
    wasSigningIn = false;
    justConnected = true;
  }
  let content: HTMLElement;
  if (!v) content = simpleView(t("app.starting"));
  else if (notice) content = noticeView(notice.data, notice.review);
  else if (justConnected && v.phase !== "enroll" && v.phase !== "revoked") content = connectedView(v);
  else if (v.phase === "enroll" || (v.phase === "error" && !v.server_url)) content = enrollView(v);
  else if (v.phase === "revoked") content = revokedView();
  else if (v.phase === "error") content = simpleView(v.error ?? t("error.couldNotStart"));
  else if (v.phase === "starting") content = simpleView(t("app.starting"));
  else if (v.phase === "stopping") content = simpleView(t("app.stopping"));
  else if (v.family) content = childView(v.family, v.version);
  else content = mainView(v);
  document.body.classList.toggle("light", notice !== null);
  document.body.classList.toggle("home-win", IS_HOME);
  // Keep focus and the select values stable across re-renders.
  const active = document.activeElement as HTMLElement | null;
  const focusKey = active?.closest("label")?.textContent ?? null;
  root.replaceChildren(IS_HOME ? homeWindow(v, content) : content);
  if (focusKey) {
    for (const l of root.querySelectorAll("label")) {
      if (l.textContent === focusKey) (l.querySelector("input,select") as HTMLElement | null)?.focus();
    }
  }
}

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && IS_HOME) {
    if (picking) {
      picking = false;
      render();
    }
  } else if (e.key === "Escape") {
    if (notice) {
      notice = null;
      render();
    } else void invoke("hide_window");
  }
});

void tauri.event.listen<AppView>("view", (e) => {
  view = e.payload;
  // Re-rendering while the employee types or picks would fight their input; the
  // 1 Hz view only needs to repaint the passive parts, so skip while a field is focused.
  const tag = document.activeElement?.tagName;
  if (tag === "INPUT" || tag === "SELECT") return;
  render();
});
void refresh();

export {};
