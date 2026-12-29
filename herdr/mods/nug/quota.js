// What is left of each agent's limits: a summary under the sessions, details in a popup.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { theme } from "herdr";
import { follow } from "./data.js";
import { ago, agentIcon, icon, meter, openQuota, text, until } from "./ui.js";

const LOW = 0.15;
const left = (limit) => Math.max(0, Math.min(1, limit.remaining ?? 0));
const percent = (limit) => `${Math.round(left(limit) * 100)}%`;
const color = (limit) => left(limit) < LOW ? "blocked" : "muted";

// One line per agent: the limit that will run out first.
export function quotaSummary(quota) {
  const t = theme();
  const shown = quota.filter(one => one.limits.length > 0);
  if (!shown.length) return div();
  const rows = shown.reduce((sum, one) => sum + one.limits.length, 0);
  return v_flex().id("nug-quota").flex_none().px(20).pt(12).pb(16).gap(8).border_t_1().border_color(t.border).cursor_pointer()
    .hover(s => s.bg(t.hover)).on_click(() => openQuota(24 + rows * 57 + shown.length * 48))
    .child(h_flex().items_center().child(text("Sisa kuota", "note", "dim").flex_1()).child(icon("chevron-right", 12, "dim")))
    .children(shown.map(({ agent, limits }) => {
      const tight = limits.reduce((a, b) => left(b) < left(a) ? b : a);
      return h_flex().gap(8).items_center().child(agentIcon(agent))
        .child(text(tight.label, "note", "muted").flex_1().min_w(0).truncate())
        .child(meter(left(tight), 56, color(tight)))
        .child(h_flex().w(32).flex_none().justify_end().child(text(percent(tight), "note")));
    }));
}

export class Quota {
  constructor(cx) {
    follow(this, cx);
  }

  render() {
    const t = theme();
    const root = v_flex().id("nug-quota-details").size_full().p(16).gap(16).bg(t.popover).overflow_y_scrollbar();
    const board = this.board ?? this.spaces[0]?.board;
    if (!board) return root.child(text(this.error ?? "Memuat...", "small", "muted"));
    return root.children(board.quota.filter(one => one.limits.length > 0).map(({ agent, captured_at, limits }) =>
      v_flex().gap(12)
        .child(h_flex().gap(8).items_center().child(agentIcon(agent, 15, "foreground")).child(text(agent, "head").flex_1())
          .child(text(ago(captured_at), "note", "dim")))
        .children(limits.map(limit => v_flex().gap(4)
          .child(h_flex().gap(8).child(text(limit.label, "small", "muted").flex_1()).child(text(`sisa ${percent(limit)}`).font_bold()))
          .child(meter(left(limit), "100%", color(limit)))
          .child(text((limit.resets_at && until(limit.resets_at)) || (left(limit) === 1 ? "Belum terpakai" : "Menunggu data baru"), "note", "dim"))))));
  }
}
