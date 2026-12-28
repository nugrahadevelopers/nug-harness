import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { theme } from "herdr";
import { openFolder } from "./data.js";
import { ago, button, dot, itemState, openInbox, phaseLabel, sessionLabel, when } from "./ui.js";

const TABS = [["summary", "Ringkas"], ["detail", "Detail"], ["history", "Riwayat"]];
const EVENT = {
  added: "Dibuat", worker: "Dijalankan", progress: "Kemajuan", report: "Laporan", decision: "Pertanyaan",
  message: "Pesan", undelivered: "Tidak terkirim", ended: "Sesi berakhir", failed: "Gagal", done: "Selesai",
  dropped: "Dibatalkan", cleaned: "Dibersihkan",
};
const RECENT_STEPS = 5;
const CLOSED = ["done", "dropped"];

// source: whoever holds the board and the close control (Side or Kanban).
// actions(item): the buttons beside the title.
export class WorkerDetail {
  constructor(source, actions) {
    this.source = source;
    this.actions = actions;
    this.reset();
  }

  reset() {
    this.tab = "summary";
    this.copied = false;
  }

  tabs(t) {
    return h_flex().gap(18).border_b_1().border_color(t.border).children(TABS.map(([id, label]) => {
      const on = this.tab === id;
      return div().id(`nug-tab-${id}`).pb(8).text_size(13).cursor_pointer().border_b_2()
        .border_color(on ? t.accent : t.chrome).text_color(on ? t.foreground : t.muted)
        .hover(s => s.text_color(t.foreground))
        .on_click((_e, cx) => { this.tab = id; cx.notify(); }).child(label);
    }));
  }

  section(title, content) {
    const t = theme();
    return v_flex().gap(6).child(div().text_size(12).text_color(t.dim).child(title)).child(content);
  }

  text(value) {
    return div().text_size(13).text_color(theme().foreground).child(value);
  }

  facts(rows) {
    const t = theme();
    return v_flex().gap(6).children(rows.filter(([, value]) => value).map(([label, value]) =>
      h_flex().gap(12).items_start().text_size(12.5)
        .child(div().w(84).flex_none().text_color(t.dim).child(label))
        .child(div().flex_1().min_w(0).text_color(t.muted).child(value))));
  }

  events(list, typed) {
    const t = theme();
    if (!list.length) return div().text_size(13).text_color(t.muted).child("Belum ada catatan.");
    return v_flex().gap(12).children(list.map(event => v_flex().gap(2)
      .child(h_flex().gap(8).text_size(12).text_color(t.dim)
        .when(typed, el => el.child(div().text_color(event.type === "decision" ? t.accent
          : event.type === "failed" || event.type === "undelivered" ? t.blocked : t.muted).child(EVENT[event.type] ?? event.type)))
        .child(when(event.created_at)))
      .child(div().text_size(13).text_color(t.foreground).child(event.detail))));
  }

  summary(item, detail) {
    const t = theme();
    const question = this.source.board.inbox.find(entry => entry.item_id === item.id && entry.state === "open");
    const context = detail.usage?.context_percent;
    const cost = detail.usage?.cost_usd;
    const steps = detail.events.filter(event => event.type === "progress").reverse().slice(0, RECENT_STEPS);
    return v_flex().gap(20)
      .when(Boolean(question), el => el.child(v_flex().p(12).gap(10).rounded(8).bg(t.raised)
        .child(div().text_size(13.5).font_medium().child(question?.ask ?? ""))
        .child(h_flex().child(button("nug-worker-answer", "Jawab", { primary: true }, () => openInbox(question.key))))))
      .when(Boolean(detail.next_step), el => el.child(this.section("Langkah berikutnya", this.text(detail.next_step))))
      .when(Boolean(detail.last_report), el => el.child(this.section("Laporan terakhir", this.text(detail.last_report))))
      .child(this.facts([
        ["Agent", detail.last_worker && `${detail.last_worker.agent}, ${detail.last_worker.model ?? "model bawaan"}`],
        // The folder as it is now, which says nothing about work closed earlier.
        ["Git", CLOSED.includes(item.status) ? null : detail.git],
        ["Konteks", context == null ? "tidak tersedia" : `${context.toFixed(1)}% terpakai`],
        ["Biaya", cost == null ? "tidak tersedia" : `$${cost.toFixed(2)}, perkiraan harga API`],
      ]))
      .child(this.section("Kemajuan terbaru", this.events(steps, false)))
      .when(!CLOSED.includes(item.status), el => el.child(this.section("Tutup pekerjaan", this.source.closing.render(item))));
  }

  details(item, detail) {
    const worker = detail.last_worker;
    return v_flex().gap(20)
      .child(this.section("Permintaan awal", this.text(detail.origin || "Tanpa tugas awal; worker siaga.")))
      .child(this.facts([
        ["Item", item.id],
        ["Proyek", item.project],
      ].concat(!worker ? [] : [
        ["Branch", worker.base_branch ? `${worker.branch}, dari ${worker.base_branch}` : worker.branch],
        ["Folder", worker.cwd],
        ["Izin", { ask: "Selalu bertanya", edit: "Boleh mengubah file", auto: "Agent menilai sendiri" }[worker.mode]],
        ["Terminal", worker.terminal],
        ["ID sesi", worker.session_id ?? "belum dilaporkan"],
        ["Dijalankan", when(worker.started_at)],
      ])))
      .when(Boolean(worker), el => el.child(h_flex().gap(8)
        .child(button("nug-worker-folder", "Buka folder", {}, () => openFolder(worker.cwd)))
        .child(button("nug-worker-copy", this.copied ? "Tersalin" : "Salin path", {}, (_e, cx) => {
          cx.write_to_clipboard(worker.cwd);
          this.copied = true;
          cx.notify();
          cx.timer.after(1500, (cx) => { this.copied = false; cx.notify(); });
        }))))
      .child(this.section("Surat tugas", v_flex().gap(3).children((detail.brief ?? "Belum tersedia").split("\n").map(line =>
        div().min_h(8).text_size(12.5).text_color(theme().muted).child(line)))));
  }

  render(item, { value, error }) {
    const t = theme();
    const detail = value?.id === item.id ? value : null; // else it still belongs to the previous item
    const closed = CLOSED.includes(item.status);
    const state = item.worker ? sessionLabel(itemState(item)) : { text: "Sesi tidak berjalan", color: t.dim };
    const status = closed ? `${phaseLabel(item)}, ${ago(item.updated_at)}` : `${state.text}, ${phaseLabel(item).toLowerCase()}`;
    let body = div().text_size(13).text_color(error ? t.blocked : t.muted).child(error ?? "Memuat...");
    if (detail) {
      body = this.tab === "summary" ? this.summary(item, detail)
        : this.tab === "detail" ? this.details(item, detail)
        : this.events([...detail.events].reverse(), true);
    }
    return v_flex().size_full().bg(t.chrome).text_color(t.foreground)
      .child(v_flex().flex_none().px(16).pt(14).gap(12)
        .child(h_flex().gap(10).items_start()
          .child(v_flex().flex_1().min_w(0).gap(4)
            .child(div().text_size(15).font_semibold().child(item.title))
            .child(h_flex().gap(8).items_center().text_size(12.5).text_color(t.muted)
              .when(!closed, el => el.child(dot(state.color))).child(status)))
          .child(this.actions(item)))
        .child(this.tabs(t)))
      // The id differs per tab and item, so each keeps its own scroll position.
      .child(v_flex().id(`nug-worker-${item.id}-${this.tab}`).flex_1().min_h(0).px(16).pt(16).pb(20)
        .overflow_y_scrollbar().child(body));
  }
}
