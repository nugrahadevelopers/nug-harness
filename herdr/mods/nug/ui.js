// Shared pieces, so every view speaks and looks the same.
import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { agents, openOverlay, run, theme } from "herdr";

export const openInbox = (selected) =>
  openOverlay({ mod: "nug", props: { view: "inbox", selected }, kind: "dialog", width: 960, height: 640 });
export const openCapture = () =>
  openOverlay({ mod: "nug", props: { view: "capture" }, kind: "dialog", width: 520 });
// Sizes up to 1 are a share of the window.
export const openKanban = () =>
  openOverlay({ mod: "nug", props: { view: "kanban" }, kind: "dialog", width: 0.94, height: 0.9 });
export const openTerminal = (terminal) => run("agent.focus", { terminal });

const SESSION = {
  working: ["Bekerja", "working"],
  blocked: ["Menunggu izin", "blocked"],
  done: ["Selesai, belum dilihat", "done"],
  idle: ["Diam", "idle"],
  starting: ["Baru dijalankan", "working"],
};

// live: the state Herdr sees right now, which is newer than the last read.
export function sessionLabel(state) {
  const [text, color] = SESSION[state] ?? ["Tidak melapor", "unknown"];
  return { text, color: theme()[color] ?? theme().muted };
}

// What Herdr sees now, else what the last read said.
export function itemState(item) {
  return agents().find(agent => agent.address === item.worker?.terminal)?.status ?? item.session?.state ?? null;
}

const PHASE = { build: "Mengerjakan", ship: "Merilis" };
const STATUS = { queued: "Antre", done: "Selesai", dropped: "Dibatalkan" };
export const phaseLabel = (item) => STATUS[item.status] ?? PHASE[item.phase];

export function dot(color) {
  return div().size(8).flex_none().rounded(4).bg(color);
}

export function button(id, text, { primary = false, disabled = false } = {}, action) {
  const t = theme();
  return h_flex().id(id).h(30).px(12).flex_none().items_center().justify_center().rounded(7).border_1()
    .border_color(primary ? t.solid : t.input).bg(primary ? t.solid : t.raised)
    .text_color(primary ? t.solid_foreground : t.foreground).text_size(12.5).font_medium()
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .when(disabled, el => el.opacity(0.5))
    .when(!disabled, el => el.cursor_pointer().hover(s => s.opacity(0.85)).on_click(action))
    .child(text);
}

export function ago(iso) {
  const minutes = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
  if (minutes < 1) return "baru saja";
  if (minutes < 60) return `${minutes} menit lalu`;
  if (minutes < 60 * 24) return `${Math.floor(minutes / 60)} jam lalu`;
  return `${Math.floor(minutes / 1440)} hari lalu`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];

// "28 Des 21.30", read from the text itself: it was written in local time.
export function when(iso) {
  return `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(11, 16).replace(":", ".")}`;
}

export function until(iso) {
  const minutes = Math.round((Date.parse(iso) - Date.now()) / 60000);
  if (!Number.isFinite(minutes) || minutes <= 0) return null;
  if (minutes < 60) return `pulih ${minutes} menit lagi`;
  if (minutes < 60 * 24) return `pulih ${Math.floor(minutes / 60)} jam lagi`;
  return `pulih ${Math.floor(minutes / 1440)} hari lagi`;
}
