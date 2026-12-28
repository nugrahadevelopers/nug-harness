// Closing an item from the panel: nug does it directly, no agent involved.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { notify, theme } from "herdr";
import { closeItem, readItem } from "./data.js";
import { button, itemState } from "./ui.js";

const CHOICE = {
  close: { ask: "Tutup sebagai selesai?", yes: "Ya, selesai" },
  drop: { ask: "Batalkan pekerjaan ini?", yes: "Ya, batalkan" },
};

export class CloseControl {
  constructor(side) {
    this.side = side;
    this.clear();
  }

  clear() {
    this.asking = null; // { id, action, git } while the person confirms
    this.sending = false;
    this.problem = null;
  }

  ask(item, action, cx) {
    this.clear();
    this.asking = { id: item.id, action, git: null };
    cx.notify();
    // What is not committed may have changed since the panel last read it.
    const asked = this.asking;
    cx.spawn(async (cx) => {
      try {
        asked.git = (await readItem(item.id)).git ?? "belum pernah berjalan";
      } catch (error) {
        asked.git = String(error?.message ?? error);
      }
      cx.notify();
    });
  }

  confirm(cx) {
    if (!this.asking || this.sending) return;
    const { id, action } = this.asking;
    this.sending = true;
    this.problem = null;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const [title, ...body] = (await closeItem(id, action)).split("\n");
        notify({ title, body: body.join(" "), level: "success" });
        this.clear();
      } catch (error) {
        this.problem = String(error?.message ?? error);
        this.sending = false;
      }
      this.side.refresh(cx);
      cx.notify();
    });
  }

  // The two choices, or the confirmation once one is picked.
  render(item) {
    if (this.asking?.id !== item.id) {
      return h_flex().gap(8)
        .child(button(`nug-close-${item.id}`, "Selesai", {}, (_e, cx) => this.ask(item, "close", cx)))
        .child(button(`nug-drop-${item.id}`, "Batalkan", {}, (_e, cx) => this.ask(item, "drop", cx)));
    }
    const t = theme();
    const choice = CHOICE[this.asking.action];
    const busy = ["working", "blocked"].includes(itemState(item));
    return v_flex().p(12).gap(8).rounded(8).bg(t.raised)
      .child(div().text_size(13).font_medium().child(choice.ask))
      .when(busy, el => el.child(div().text_size(12.5).text_color(t.blocked).child("Worker belum berhenti. Pekerjaannya akan terputus.")))
      .child(div().text_size(12.5).text_color(t.muted)
        .child(`Sesi worker dihentikan. Kondisi git: ${this.asking.git ?? "memeriksa..."}.`))
      .when(Boolean(this.problem), el => el.child(div().text_size(12.5).text_color(t.blocked).child(this.problem)))
      .child(h_flex().gap(8)
        .child(button(`nug-confirm-${item.id}`, this.sending ? "Menutup..." : choice.yes,
          { primary: true, disabled: this.sending || !this.asking.git }, (_e, cx) => this.confirm(cx)))
        .child(button(`nug-cancel-${item.id}`, "Tidak jadi", { disabled: this.sending },
          (_e, cx) => { this.clear(); cx.notify(); })));
  }
}
