import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { theme } from "herdr";
import { AGENT_ICONS } from "./config.js";
import { preview } from "./report.js";
import { turns } from "./turns.js";
import { ago, button, heading, icon, mono, openInbox, status, text } from "./ui.js";

const RECENT = 5;
const UNREADABLE = "Data nug tidak terbaca";

// The question itself with its choices; also used on the worker's own page.
export function questionCard(turn, answers, note) {
  const t = theme();
  const { entry } = turn;
  return v_flex().px(16).pt(16).pb(12).gap(12).rounded(12).border_1().border_color(t.accent).bg(t.raised)
    .child(v_flex().gap(4).child(text(turn.title, "title")).child(text(note, "small", "muted")))
    .when(entry.options.length > 0, el => el.child(answers.options(entry, "card")))
    .children([answers.status(entry)].filter(Boolean))
    .child(h_flex().gap(12)
      .child(button(`nug-reply-${entry.key}`, turn.kind === "todo" ? "Buka catatan" : "Tulis jawaban sendiri", { kind: "quiet" },
        () => openInbox(entry.key)))
      .when(Boolean(entry.context), el => el.child(button(`nug-context-${entry.key}`, "Lihat konteks", { kind: "quiet" },
        () => openInbox(entry.key)))));
}

// The right side while no worker is in front. Draws what Side has read; it keeps no data of its own.
export class Board {
  constructor(source) {
    this.source = source;
  }

  card(turn, ...content) {
    return v_flex().p(16).gap(12).rounded(12).bg(theme().raised)
      .child(v_flex().gap(4).child(text(turn.title, "head")).children(content)).id(`nug-turn-${turn.key}`);
  }

  turn(turn, first) {
    const t = theme();
    const { closing, answers } = this.source;
    if (turn.entry && first) return questionCard(turn, answers, turn.kind === "todo" ? `Catatan Anda, ${ago(turn.time)}` : `Dari ${turn.note}, ${ago(turn.time)}`);
    let card;
    if (turn.entry) {
      const note = turn.kind === "todo" ? `Catatan Anda, ${ago(turn.time)}` : `Dari ${turn.note}, ${ago(turn.time)}`;
      card = this.card(turn, text(note, "small", "muted"))
        .when(turn.entry.options.length > 0, el => el.child(answers.options(turn.entry, "card")))
        .children([answers.status(turn.entry)].filter(Boolean))
        .child(h_flex().child(button(`nug-reply-${turn.key}`, turn.kind === "todo" ? "Buka catatan" : "Tulis jawaban sendiri",
          { kind: "quiet" }, () => openInbox(turn.key))));
    } else if (turn.kind === "report") {
      card = this.card(turn, text(`Laporan, ${ago(turn.time)}`, "small", "muted"), text(preview(turn.item.last_report ?? "", 180), "small", "muted"))
        .child(closing.isAsking(turn.item) ? closing.confirmation(turn.item) : h_flex().gap(12)
          .child(closing.closeButton(turn.item, "card"))
          .child(button(`nug-read-${turn.key}`, "Baca laporan", { kind: "quiet" }, () => openInbox(turn.key))));
    } else {
      card = this.card(turn, text(turn.kind === "permission" ? "Jawab langsung di tab-nya." : `Dari ${turn.note}`, "small", "muted"))
        .when(Boolean(turn.message), el => el.child(div().px(12).py(8).rounded(4).bg(t.background).child(mono(turn.message))))
        .when(Boolean(turn.terminal), el => el.child(h_flex().child(button(`nug-open-${turn.key}`, "Buka tab untuk menjawab", {},
          (_e, cx) => this.source.showWorker(turn.terminal, cx)))));
    }
    return first ? card.border_1().border_color(t.accent) : card;
  }

  // Nothing runs: show how a task is written.
  examples() {
    const t = theme();
    const project = this.source.board.closed[0]?.project ?? "nama-proyek";
    return v_flex().gap(8).children([
      [`Di ${project}, jalankan semua tes`, "Memakai agent dan model bawaan"],
      [`Di ${project}, perbaiki tes yang gagal. Pakai ${AGENT_ICONS.at(-1) ?? "agent lain"}`, "Memilih agent untuk satu worker"],
      [`Di ${project}, rapikan README. Gunakan worktree`, "Bekerja di salinan terpisah"],
    ].map(([task, why], index) => h_flex().id(`nug-example-${index}`).px(12).py(12).gap(12).items_center().rounded(12).bg(t.raised)
      .cursor_pointer().hover(s => s.bg(t.hover)).tooltip("Salin").on_click((_e, cx) => {
        cx.write_to_clipboard(task);
        this.source.flash(index, cx);
      })
      .child(v_flex().flex_1().min_w(0).gap(4).child(text(task)).child(text(why, "note", "dim")))
      .child(icon(this.source.copied === index ? "check" : "copy", 15, "dim"))));
  }

  failure(title, message) {
    const t = theme();
    return v_flex().p(16).gap(12).rounded(12).bg(t.raised)
      .child(h_flex().gap(8).items_center().child(icon("warning", 16, "blocked")).child(text(title, "head")))
      .child(text("Worker yang sedang berjalan tidak terpengaruh.", "small", "muted"))
      .child(div().px(12).py(8).rounded(4).bg(t.background).child(mono(message)))
      .child(h_flex().gap(12)
        .child(button("nug-retry", "Coba lagi", { kind: "primary" }, (_e, cx) => this.source.refresh(cx)))
        .child(button("nug-copy-error", "Salin pesan", { kind: "quiet" }, (_e, cx) => cx.write_to_clipboard(message))));
  }

  render() {
    const t = theme();
    const { board, error, boardFor } = this.source;
    const root = v_flex().id("nug-board").size_full().px(16).pt(20).pb(20).gap(12).bg(t.chrome).overflow_y_scrollbar();
    if (this.source.foreign) return root.child(text("Space ini tidak memakai nug.", "title"))
      .child(text("Giliran Anda di space lain ditandai kuning di kiri bawah.", "small", "muted"));
    if (!board) return root.child(error ? this.failure(UNREADABLE, error) : text("Memuat...", "small", "muted"));
    const waiting = turns(board);
    const hidden = board.items.find(item => item.worker && item.worker.terminal === boardFor);
    const problem = error ?? board.warning;
    return root
      .when(Boolean(hidden), el => el.child(h_flex().child(button("nug-board-back", "Kembali ke rincian worker", {},
        (_e, cx) => this.source.showWorker(hidden.worker.terminal, cx)))))
      .when(Boolean(problem), el => el.child(this.failure(error ? UNREADABLE : "Status sesi tidak terbaca", problem ?? "")))
      .child(heading("Giliran Anda", board.snoozed ? `${board.snoozed} ditunda` : null))
      .children(waiting.length ? waiting.map((turn, index) => this.turn(turn, index === 0))
        : problem ? [text("Belum diketahui sampai datanya terbaca lagi.", "small", "muted")] : [v_flex().gap(4)
        .child(text("Tidak ada yang menunggu Anda.", "title"))
        .child(text("Pertanyaan, permintaan izin, dan laporan worker akan muncul di sini.", "small", "muted"))])
      .when(!board.items.length && !waiting.length && !problem, el => el
        .child(heading("Contoh tugas", "ketik di tab koordinator").pt(16)).child(this.examples()))
      .when(board.closed.length > 0, el => el.child(heading("Baru ditutup").pt(16))
        .children(board.closed.slice(0, RECENT).map(item => h_flex().gap(12).items_center()
          .child(status(item.status === "done" ? "done" : "off"))
          .child(text(item.title, "small", "muted").flex_1().min_w(0).truncate())
          .child(text(ago(item.updated_at), "note", "dim").flex_none()))));
  }
}
