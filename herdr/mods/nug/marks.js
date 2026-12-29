// The editor with a mark beside every changed line, and what it looked like before.
import { div } from "gpui-kit";
import { h_flex, v_flex, Editor } from "gpui-base";
import { settings, theme } from "herdr";
import { kindOf, within } from "./diff.js";
import { BELOW, lineHeight } from "./document.js";
import { button, text } from "./ui.js";

const COLOR = { new: "ansi2", changed: "ansi4", gone: "blocked" };
const WHAT = { new: "Baris baru", changed: "Baris diubah", gone: "Baris dihapus" };
const TALLEST = 14; // lines of before and after shown without scrolling

function mark(document, change, index) {
  const t = theme(), height = lineHeight();
  const kind = kindOf(change), color = t[COLOR[kind]];
  const on = document.shownChange === index;
  // Deleted lines have no line of their own, so their mark sits between two.
  const top = kind === "gone" ? change.at * height - 4 : change.at * height;
  return div().id(`nug-change-${index}`).absolute().left(0).top(Math.max(0, top)).w(16).h(kind === "gone" ? 8 : change.count * height).cursor_pointer()
    .tooltip(`${WHAT[kind]}. Klik untuk melihat sebelumnya`).on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_click((_e, cx) => { cx.stop_propagation(); document.shownChange = on ? null : index; cx.notify(); })
    .child(div().absolute().left(0).top(0).h_full().w(on ? 6 : 4).rounded(kind === "gone" ? 2 : 0).bg(color));
}

function line(parts, color, sign) {
  const t = theme();
  const piece = (value, strong) => div().flex_none().whitespace_nowrap().when(strong, el => el.bg(`${color}55`)).child(value.replaceAll("\t", "    "));
  return h_flex().h(lineHeight()).flex_none().min_w_full().bg(`${color}1c`)
    .child(div().w(24).flex_none().text_center().text_color(color).child(sign))
    .children(parts.map((value, index) => value ? piece(value, parts.length > 1 && index === 1) : null).filter(Boolean)).pr(12).text_color(t.foreground);
}

// Laid over the changed lines: first as git has them, then as they are now.
function beforeAndAfter(document, change, actions) {
  const t = theme(), height = lineHeight();
  const now = document.state.value().split("\n").slice(change.at, change.at + change.count);
  // Lines are compared one by one only when their number stayed the same.
  const pairs = change.old.length === now.length ? now.map((after, index) => within(change.old[index], after)) : null;
  const before = change.old.map((value, index) => line(pairs ? pairs[index][0] : [value], t.ansi1, "-"));
  const after = now.map((value, index) => line(pairs ? pairs[index][1] : [value], t.ansi2, "+"));
  const rows = before.length + after.length;
  return v_flex().id("nug-change-shown").absolute().left(20).right(12).top(change.at * height).rounded(8).border_1().border_color(t.input).bg(t.popover)
    .overflow_hidden().shadow_lg().on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .child(v_flex().id("nug-change-lines").h(Math.min(rows, TALLEST) * height).flex_none().overflow_scroll()
      .font_family(settings().font_family ?? "Menlo").text_size(settings().font_size ?? 13).line_height(`${height}px`).children([...before, ...after]))
    .child(h_flex().px(12).py(8).gap(12).items_center().border_t_1().border_color(t.border)
      .child(text(WHAT[kindOf(change)], "small", "muted").flex_1()).children(actions));
}

function scrollbar(document) {
  const t = theme();
  const full = document.lines * lineHeight() + BELOW;
  if (full <= document.height) return null;
  const size = Math.max(32, document.height * document.height / full), room = document.height - size;
  const move = (event, cx) => {
    if (!document.dragging) return;
    if (event.pressed_button !== "left") { document.dragging = null; return; }
    const { from, top } = document.dragging;
    document.scrollTo(top + (event.position.y - from) / (settings().zoom ?? 1) * (full - document.height) / room);
    cx.notify();
  };
  return div().id("nug-editor-scrollbar").absolute().right(2).top(document.top / (full - document.height) * room).w(8).h(size).rounded(4)
    .bg(`${t.dim}66`).hover(s => s.bg(`${t.dim}aa`))
    .on_mouse_down("left", (event, cx) => { cx.stop_propagation(); document.dragging = { from: event.position.y, top: document.top }; })
    .on_window_mouse_move(move).on_mouse_up("left", () => { document.dragging = null; });
}

const CONTEXT = "NugFile", UP = "nug-page-up", DOWN = "nug-page-down";

// The editor believes all its lines are on screen, so its own paging would jump to the end.
export function bindEditorKeys(cx) {
  cx.bind_keys(["Input", "Editor"].flatMap(inner => [
    { keystroke: "pageup", action: UP, context: `${CONTEXT} > ${inner}` },
    { keystroke: "pagedown", action: DOWN, context: `${CONTEXT} > ${inner}` }]));
}

export function markedEditor(document, id) {
  const height = lineHeight();
  const { shownChange } = document;
  const change = shownChange === null ? null : document.changes[shownChange];
  const act = (action) => (_e, cx) => { action(); cx.notify(); };
  return div().id(id).flex_1().min_h(0).relative().overflow_hidden().key_context(CONTEXT)
    .on_action(UP, act(() => document.page(-1))).on_action(DOWN, act(() => document.page(1)))
    .on_size_change((size, cx) => {
      const now = size.height / (settings().zoom ?? 1);
      if (now === document.height) return;
      document.height = now;
      document.scrollTo(document.top);
      cx.notify();
    })
    .child(div().absolute().left(0).right(0).top(-document.top).h(Math.max(document.height, document.lines * height + BELOW))
      .child(div().size_full().pl(12).child(Editor.new(document.state).size_full().line_height(`${height}px`)))
      // Lies over the editor for the wheel only: the editor would scroll itself, away from the marks.
      .child(div().absolute().inset_0().on_scroll_wheel((event, cx) => {
        if (!event.delta.y) return; // sideways stays with the editor
        cx.stop_propagation();
        const before = document.top;
        document.scrollTo(document.top - event.delta.y / (settings().zoom ?? 1));
        if (document.top !== before) cx.notify();
      }))
      .children(document.changes.map((one, index) => mark(document, one, index)))
      .children(change ? [beforeAndAfter(document, change, [
        button("nug-change-revert", "Kembalikan", {}, act(() => document.revert(shownChange))),
        button("nug-change-close", "Tutup", { kind: "quiet" }, act(() => { document.shownChange = null; }))])] : []))
    .children([scrollbar(document)].filter(Boolean));
}

// Going from one change to the next.
export function changeSteps(document) {
  const count = document.changes.length;
  if (!count) return null;
  const step = (by) => (_e, cx) => {
    const here = document.shownChange ?? document.changes.findIndex(one => one.at >= document.line() - 1) - (by > 0 ? 1 : 0);
    document.showChange((here + by + count) % count);
    cx.notify();
  };
  return h_flex().gap(4).items_center().child(text(`${count} perubahan`, "small", "dim"))
    .child(button("nug-change-previous", "Sebelumnya", { kind: "quiet" }, step(-1)))
    .child(button("nug-change-next", "Berikutnya", { kind: "quiet" }, step(1)));
}
