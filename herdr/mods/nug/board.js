import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { agents, theme } from "herdr";
import { follow } from "./data.js";
import { ago, button, dot, openInbox, openTerminal, sessionLabel, until } from "./ui.js";

const PHASE = { build: "Mengerjakan", ship: "Merilis" };

export class Board {
  constructor(cx) {
    follow(this, cx);
  }

  state(item) {
    return agents().find(agent => agent.address === item.worker?.terminal)?.status ?? item.session?.state ?? null;
  }

  // The things only the user can resolve, in the order they block work.
  waiting(t, permissions, entries) {
    if (!permissions.length && !entries.length) {
      return div().py(4).text_size(13).text_color(t.muted).child("Tidak ada yang menunggu Anda.");
    }
    return v_flex().gap(8)
      .children(permissions.map(({ id, name, terminal, message }) => v_flex().p(12).gap(8).rounded(8).bg(t.raised)
        .child(div().text_size(13).font_medium().child(`${name} meminta izin`))
        .when(Boolean(message), el => el.child(div().text_size(12).text_color(t.muted).child(message)))
        .child(h_flex().child(button(`nug-permission-${id}`, "Buka tab", { primary: true }, () => openTerminal(terminal))))))
      .children(entries.map(entry => v_flex().id(`nug-entry-${entry.key}`).p(12).gap(4).rounded(8).bg(t.raised)
        .cursor_pointer().hover(s => s.bg(t.hover)).on_click(() => openInbox(entry.key))
        .child(div().text_size(13).font_medium().child(entry.ask ?? entry.title))
        .child(div().text_size(12).text_color(t.muted)
          .child(entry.urgency === "urgent" ? `Mendesak, ${ago(entry.created_at)}` : ago(entry.created_at)))));
  }

  item(t, item) {
    const label = item.worker ? sessionLabel(this.state(item)) : { text: "Sesi tidak berjalan", color: t.dim };
    const context = item.usage?.context_percent;
    const cost = item.usage?.cost_usd;
    const facts = [label.text, item.worker?.agent, context == null ? null : `konteks ${Math.round(context)}%`,
      cost == null ? null : `$${cost.toFixed(2)}`].filter(Boolean).join(", ");
    return v_flex().id(`nug-item-${item.id}`).py(10).gap(3).border_b_1().border_color(t.border)
      .when(Boolean(item.worker), el => el.cursor_pointer().hover(s => s.opacity(0.8))
        .on_click(() => openTerminal(item.worker.terminal)))
      .child(h_flex().gap(8).items_center().child(dot(label.color))
        .child(div().flex_1().min_w(0).truncate().text_size(13).font_medium().child(item.title))
        .child(div().flex_none().text_size(12).text_color(t.dim).child(item.status === "queued" ? "Antre" : PHASE[item.phase])))
      .when(Boolean(item.next_step), el => el.child(div().pl(16).text_size(12.5).text_color(t.muted).child(item.next_step)))
      .child(div().pl(16).text_size(12).text_color(t.dim).child(facts));
  }

  limit(t, { label, remaining, resets_at }) {
    const share = Math.max(0, Math.min(1, remaining ?? 0));
    const reset = resets_at ? until(resets_at) : null;
    return v_flex().gap(5)
      .child(h_flex().text_size(12).child(div().flex_1().text_color(t.muted).child(label))
        .child(div().text_color(t.foreground).child(`sisa ${Math.round(share * 100)}%`)))
      .child(div().h(4).w_full().rounded(2).bg(t.raised).child(div().h_full().rounded(2)
        .w(`${Math.max(1, share * 100)}%`).bg(share < 0.15 ? t.blocked : t.accent)))
      .when(Boolean(reset), el => el.child(div().text_size(11.5).text_color(t.dim).child(reset)));
  }

  render() {
    const t = theme();
    const root = v_flex().id("nug-board").size_full().px(16).pt(14).pb(20).gap(8).bg(t.chrome).text_color(t.foreground)
      .overflow_y_scrollbar();
    if (!this.board) return root.child(div().text_size(13).text_color(t.muted).child(this.error ?? "Memuat..."));
    const { items, coordinator, inbox, workers, quota, snoozed } = this.board;
    const permissions = [
      ...(coordinator ? [{ id: "coordinator", name: coordinator.name, terminal: coordinator.terminal, session: coordinator.session }] : []),
      ...items.filter(item => item.worker).map(item => ({ id: item.id, name: item.title, terminal: item.worker.terminal, session: item.session })),
    ].filter(one => (agents().find(agent => agent.address === one.terminal)?.status ?? one.session?.state) === "blocked")
      .map(one => ({ ...one, message: one.session?.message }));
    const entries = inbox.filter(entry => entry.state === "open");
    const problem = this.error ?? this.board.warning;
    const heading = (text, note) => h_flex().pt(14).pb(2).items_center()
      .child(div().flex_1().text_size(14).font_semibold().child(text))
      .when(Boolean(note), el => el.child(div().text_size(12).text_color(t.dim).child(note)));

    return root
      .when(Boolean(problem), el => el.child(div().p(10).rounded(8).bg(t.raised).text_size(12).text_color(t.blocked).child(problem)))
      .child(heading("Menunggu Anda", snoozed ? `${snoozed} ditunda` : null).pt(0))
      .child(this.waiting(t, permissions, entries))
      .child(heading("Pekerjaan", `${workers.running} dari ${workers.max} worker`))
      .child(items.length ? v_flex().children(items.map(item => this.item(t, item)))
        : div().py(4).text_size(13).text_color(t.muted).child("Belum ada pekerjaan. Beri tugas di tab koordinator."))
      .when(quota.length > 0, el => el.child(heading("Kuota", `dicatat ${ago(quota[0].captured_at)}`))
        .child(v_flex().gap(12).children(quota.flatMap(one => one.limits.map(limit => this.limit(t, limit))))));
  }
}
