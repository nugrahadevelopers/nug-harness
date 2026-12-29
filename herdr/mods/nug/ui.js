// Shared pieces, so every view speaks and looks the same.
// One rule holds everywhere: the accent color means "your turn" and nothing else.
import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { agents, openOverlay, run, settings, theme } from "herdr";
import { AGENT_ICONS } from "./config.js";

export const openInbox = (selected) =>
  openOverlay({ mod: "nug", props: { view: "inbox", selected }, kind: "dialog", width: 1000, height: 660 });
export const openCapture = () =>
  openOverlay({ mod: "nug", props: { view: "capture" }, kind: "dialog", width: 580 });
// Sizes up to 1 are a share of the window.
export const openKanban = () =>
  openOverlay({ mod: "nug", props: { view: "kanban" }, kind: "dialog", width: 0.94, height: 0.88 });
export const openCommits = (project) =>
  openOverlay({ mod: "nug", props: { view: "commits", project }, kind: "dialog", width: 0.94, height: 0.88 });
export const openQuota = (height) =>
  openOverlay({ mod: "nug", props: { view: "quota" }, kind: "popup", width: 300, height });
export const openTerminal = (terminal) => run("agent.focus", { terminal });

const SESSION = {
  working: ["Bekerja", "work"], starting: ["Baru dijalankan", "work"], blocked: ["Meminta izin", "you"],
  done: ["Diam", "idle"], idle: ["Diam", "idle"],
};

// The agent Herdr sees right now, which is newer than the last read.
export const liveAgent = (terminal) => agents().find(agent => agent.address === terminal);
export const itemState = (item) => liveAgent(item.worker?.terminal)?.status ?? item.session?.state ?? null;

// kind: the shape drawn by status().
export function sessionLabel(state) {
  const [text, kind] = SESSION[state] ?? ["Tidak melapor", "idle"];
  return { text, kind };
}
export const itemLabel = (item) => item.worker ? sessionLabel(itemState(item)) : { text: "Sesi berakhir", kind: "off" };

const PHASE = { build: "Mengerjakan", ship: "Merilis" };
const STATUS = { queued: "Antre", done: "Selesai", dropped: "Dibatalkan" };
export const phaseLabel = (item) => STATUS[item.status] ?? PHASE[item.phase];
export const isClosed = (item) => item.status === "done" || item.status === "dropped";

// ---------- text ----------

const SIZES = { title: [17, 24], head: [14, 20], body: [14, 20], small: [13, 18], note: [12, 16] };

export function text(value, size = "small", color = "foreground") {
  const [font, line] = SIZES[size];
  const el = div().text_size(font).line_height(`${line}px`).text_color(theme()[color]).child(value);
  return size === "title" || size === "head" ? el.font_bold() : el;
}

export const mono = (value) => text(value, "note").font_family(settings().font_family ?? "Menlo");

export const heading = (title, note) => h_flex().gap(8).items_center()
  .child(text(title, "head").flex_1())
  .when(Boolean(note), el => el.child(text(note, "note", "dim")));

export const labelled = (title, content) => v_flex().gap(4).child(text(title, "note", "dim")).child(content);

// A report can be long; a card only needs its start.
export const shorten = (value, length = 140) => value.length > length ? `${value.slice(0, length - 1).trimEnd()}…` : value;

// ---------- pictures ----------

export const icon = (name, size = 16, color = "muted") =>
  svg(`mods/nug/icons/${name}.svg`).size(size).flex_none().text_color(theme()[color]);

export function agentIcon(agent, size = 14, color = "dim") {
  return AGENT_ICONS.includes(agent) ? icon(`agent-${agent}`, size, color) : div();
}

// Each state has its own shape, so it does not depend on color alone.
export function status(kind) {
  const t = theme();
  const box = h_flex().size(14).flex_none().items_center().justify_center();
  if (kind === "done") return icon("check", 14, "dim");
  if (kind === "you") return box.rounded(7).bg(t.accent).child(div().size(5).rounded(3).bg(t.accent_foreground));
  if (kind === "work") return box.rounded(7).border_1().border_color(`${t.working}90`)
    .child(div().size(7).rounded(4).bg(t.working));
  if (kind === "off") return box.child(div().w(8).h(2).rounded(1).bg(t.dim));
  return box.child(div().size(10).rounded(5).border_1().border_color(t.dim));
}

export function meter(share, width, color = "muted") {
  const t = theme();
  return div().h(4).w(width).flex_none().rounded(2).bg(t.selected)
    .child(div().h_full().rounded(2).w(`${Math.max(2, Math.min(1, share) * 100)}%`).bg(t[color]));
}

// ---------- controls ----------

// kind: plain, primary or quiet (text only)
export function button(id, label, { kind = "plain", disabled = false } = {}, action) {
  const t = theme();
  const [bg, border, color] = {
    plain: [t.hover, t.input, t.foreground], primary: [t.solid, t.solid, t.solid_foreground],
    quiet: ["#00000000", "#00000000", t.muted],
  }[kind];
  return h_flex().id(id).h(32).px(kind === "quiet" ? 4 : 12).flex_none().items_center().justify_center().rounded(8)
    .border_1().border_color(border).bg(bg).text_color(color).text_size(13)
    .when(kind === "primary", el => el.font_bold())
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .when(disabled, el => el.opacity(0.5))
    .when(!disabled, el => el.cursor_pointer()
      .hover(s => kind === "quiet" ? s.text_color(t.foreground) : s.opacity(0.85))
      .on_click((event, cx) => { cx.stop_propagation(); action(event, cx); }))
    .child(label);
}

export function iconButton(id, name, tooltip, action) {
  const t = theme();
  return h_flex().id(id).size(32).flex_none().items_center().justify_center().rounded(8).cursor_pointer()
    .hover(s => s.bg(t.hover)).tooltip(tooltip).on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_click(action).child(icon(name));
}

export const dialogHead = (title, note, ...actions) => h_flex().h(56).flex_none().pl(20).pr(12).gap(12).items_center()
  .border_b_1().border_color(theme().border)
  .child(text(title, "title").flex_none()).child(text(note, "small", "muted").flex_1().min_w(0)).children(actions);

// ---------- time ----------

const minutesSince = (time) =>
  Math.max(0, Math.round((Date.now() - (typeof time === "number" ? time : Date.parse(time))) / 60000));

// time: what nug wrote, or milliseconds from Herdr.
export function ago(time) {
  const minutes = minutesSince(time);
  if (minutes < 1) return "baru saja";
  if (minutes < 60) return `${minutes} menit lalu`;
  if (minutes < 60 * 24) return `${Math.floor(minutes / 60)} jam lalu`;
  return `${Math.floor(minutes / 1440)} hari lalu`;
}

export function age(time) {
  if (!time) return "";
  const minutes = minutesSince(time);
  if (minutes < 1) return "baru";
  if (minutes < 60) return `${minutes} mnt`;
  if (minutes < 60 * 24) return `${Math.floor(minutes / 60)} jam`;
  return `${Math.floor(minutes / 1440)} hari`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];

// "28 Des 21.30", read from the text itself: it was written in local time.
export function when(iso) {
  return `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(11, 16).replace(":", ".")}`;
}

export function until(iso) {
  const minutes = Math.round((Date.parse(iso) - Date.now()) / 60000);
  if (!Number.isFinite(minutes) || minutes <= 0) return null;
  if (minutes < 60) return `Pulih ${minutes} menit lagi`;
  if (minutes < 60 * 24) return `Pulih ${Math.floor(minutes / 60)} jam lagi`;
  return `Pulih ${Math.floor(minutes / 1440)} hari lagi`;
}
