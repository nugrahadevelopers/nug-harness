import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { theme } from "herdr";
import { questionCard } from "./board.js";
import { openFolder } from "./data.js";
import { report } from "./report.js";
import { itemNote, turnOf, turns } from "./turns.js";
import { ago, button, icon, isClosed, itemLabel, labelled, meter, mono, phaseLabel, status, text, when } from "./ui.js";

const TABS = [["summary", "Ringkas"], ["detail", "Detail"], ["history", "Riwayat"]];
const EVENT = {
  added: "Dibuat", worker: "Dijalankan", progress: "Kemajuan", report: "Laporan", decision: "Pertanyaan",
  message: "Pesan", undelivered: "Tidak terkirim", ended: "Sesi berakhir", failed: "Gagal", done: "Selesai",
  dropped: "Dibatalkan", cleaned: "Dibersihkan",
};
const EVENT_COLOR = { decision: "accent", failed: "blocked", undelivered: "blocked" };
const MODE = { ask: "Selalu bertanya", edit: "Boleh mengubah file", auto: "Agent menilai sendiri" };
const RECENT_STEPS = 5;

// source: whoever holds the board, the answers and the close control (Side or Kanban).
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

  tabs() {
    const t = theme();
    return h_flex().gap(20).border_b_1().border_color(t.border).children(TABS.map(([id, label]) => {
      const on = this.tab === id;
      return text(label, "small", on ? "foreground" : "muted").id(`nug-tab-${id}`).pb(8).cursor_pointer().border_b_2()
        .border_color(on ? t.foreground : t.chrome).when(on, el => el.font_bold())
        .hover(s => s.text_color(t.foreground))
        .on_click((_e, cx) => { this.tab = id; cx.notify(); });
    }));
  }

  facts(rows) {
    return v_flex().gap(8).children(rows.filter(([, value]) => value).map(([label, value, extra]) =>
      h_flex().gap(12).items_start()
        .child(text(label, "small", "dim").w(88).flex_none())
        .child(extra ? h_flex().gap(12).items_center().child(text(value, "small", "muted")).child(extra)
          : text(value, "small", "muted").flex_1().min_w(0))));
  }

  // The newest step is lit: in the accent color when it waits for the person.
  steps(list, turn) {
    const t = theme();
    if (!list.length) return text("Belum ada catatan.", "small", "muted");
    return v_flex().gap(8).children(list.map((event, index) => h_flex().gap(12).items_start()
      .child(div().pt(6).child(div().size(7).rounded(4).bg(index ? t.input : turn ? t.accent : t.working)))
      .child(v_flex().flex_1().min_w(0).child(text(event.detail, "small", index ? "muted" : "foreground"))
        .child(text(ago(event.created_at), "note", "dim")))));
  }

  history(list) {
    return v_flex().gap(16).children(list.map(event => v_flex().gap(4)
      .child(h_flex().gap(8).child(text(EVENT[event.type] ?? event.type, "note", EVENT_COLOR[event.type] ?? "muted").font_bold())
        .child(text(when(event.created_at), "note", "dim")))
      .child(event.type === "report" ? report(`nug-event-${event.id}`, event.detail, 13) : text(event.detail))));
  }

  summary(item, detail, turn) {
    const context = detail.usage?.context_percent;
    const cost = detail.usage?.cost_usd;
    const steps = detail.events.filter(event => event.type === "progress").reverse().slice(0, RECENT_STEPS);
    return v_flex().gap(20)
      .when(Boolean(turn?.entry), el => el.child(questionCard(turn, this.source.answers, `Ditanyakan ${ago(turn.time)}`)))
      .when(Boolean(detail.last_report), el => el.child(labelled("Laporan terakhir", report(`nug-last-report-${item.id}`, detail.last_report, 13))))
      .when(Boolean(detail.next_step) && !isClosed(item), el => el.child(labelled("Langkah berikutnya", text(detail.next_step))))
      .child(this.facts([
        ["Agent", detail.last_worker && `${detail.last_worker.agent}, ${detail.last_worker.model ?? "model bawaan"}`],
        // The folder as it is now, which says nothing about work closed earlier.
        ["Git", isClosed(item) ? null : detail.git],
        ["Konteks", context == null ? "tidak tersedia" : `${Math.round(context)}% terpakai`, context == null ? null : meter(context / 100, 90)],
        ["Biaya", cost == null ? null : `$${cost.toFixed(2)}, perkiraan harga API`],
      ]))
      .child(labelled("Kemajuan", this.steps(steps, turn)));
  }

  details(item, detail) {
    const t = theme();
    const worker = detail.last_worker;
    return v_flex().gap(20)
      .child(labelled("Permintaan awal", text(detail.origin || "Tanpa tugas awal; worker siaga.")))
      .child(this.facts([
        ["Item", item.id],
        ["Proyek", item.project],
      ].concat(!worker ? [] : [
        ["Branch", worker.base_branch ? `${worker.branch}, dari ${worker.base_branch}` : worker.branch],
        ["Izin", MODE[worker.mode]],
        ["Dijalankan", when(worker.started_at)],
        ["Terminal", worker.terminal],
        ["ID sesi", worker.session_id ?? "belum dilaporkan"],
      ])))
      .when(Boolean(worker), el => el.child(v_flex().px(12).py(8).gap(4).rounded(8).border_1().border_color(t.border)
        .child(h_flex().gap(8).items_start().child(div().pt(1).child(icon("folder", 15, "dim")))
          .child(mono(worker.cwd).flex_1().min_w(0).text_color(t.muted)))
        .child(h_flex().gap(12).justify_end()
          .child(button("nug-worker-folder", "Buka", { kind: "quiet" }, () => openFolder(worker.cwd)))
          .child(button("nug-worker-copy", this.copied ? "Tersalin" : "Salin path", { kind: "quiet" }, (_e, cx) => {
            cx.write_to_clipboard(worker.cwd);
            this.copied = true;
            cx.notify();
            cx.timer.after(1500, (cx) => { this.copied = false; cx.notify(); });
          })))))
      .child(labelled("Surat tugas", v_flex().gap(4).children((detail.brief ?? "Belum tersedia").split("\n").map(line =>
        text(line, "small", "muted").min_h(8)))));
  }

  render(item, { value, error }) {
    const t = theme();
    const detail = value?.id === item.id ? value : null; // else it still belongs to the previous item
    const closed = isClosed(item);
    const turn = closed ? null : turnOf(turns(this.source.board), item);
    const line = closed ? `${phaseLabel(item)}, ${ago(item.updated_at)}`
      : turn ? itemNote(this.source.board, item, turn) : `${itemLabel(item).text}, ${phaseLabel(item).toLowerCase()}`;
    let body = text(error ?? "Memuat...", "small", error ? "blocked" : "muted");
    if (detail) {
      body = this.tab === "summary" ? this.summary(item, detail, turn)
        : this.tab === "detail" ? this.details(item, detail)
        : this.history([...detail.events].reverse());
    }
    return v_flex().size_full().bg(t.chrome)
      .child(v_flex().flex_none().px(16).pt(16).gap(4)
        .child(h_flex().gap(12).items_start().child(text(item.title, "title").flex_1().min_w(0).pt(4)).child(this.actions(item)))
        .child(h_flex().gap(8).items_center().pb(12)
          .child(status(closed ? (item.status === "done" ? "done" : "off") : turn ? "you" : itemLabel(item).kind))
          .child(text(line, "small", turn ? "accent" : "muted")))
        .child(this.tabs()))
      // The id differs per tab and item, so each keeps its own scroll position.
      .child(v_flex().id(`nug-worker-${item.id}-${this.tab}`).flex_1().min_h(0).px(16).pt(16).pb(20)
        .overflow_y_scrollbar().child(body))
      .when(!closed, el => el.child(div().flex_none().px(16).py(this.source.closing.isAsking(item) ? 16 : 12).border_t_1()
        .border_color(t.border).bg(this.source.closing.isAsking(item) ? t.raised : t.chrome)
        .child(this.source.closing.footer(item, detail?.git))));
  }
}
