// Shared pieces, so every view speaks and looks the same.
import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { openOverlay, run, theme } from "herdr";

export const openInbox = (selected) =>
  openOverlay({ mod: "nug", props: { view: "inbox", selected }, kind: "dialog", width: 960, height: 640 });
export const openCapture = () =>
  openOverlay({ mod: "nug", props: { view: "capture" }, kind: "dialog", width: 520 });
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

export function until(iso) {
  const minutes = Math.round((Date.parse(iso) - Date.now()) / 60000);
  if (!Number.isFinite(minutes) || minutes <= 0) return null;
  if (minutes < 60) return `pulih ${minutes} menit lagi`;
  if (minutes < 60 * 24) return `pulih ${Math.floor(minutes / 60)} jam lagi`;
  return `pulih ${Math.floor(minutes / 1440)} hari lagi`;
}
