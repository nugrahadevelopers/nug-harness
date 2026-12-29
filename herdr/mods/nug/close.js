// Closing an item from the panel: nug does it directly, no agent involved.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { notify } from "herdr";
import { closeItem, readItem } from "./data.js";
import { button, itemState, text } from "./ui.js";

const NO_REPO = "bukan repo git"; // what nug says about a folder without git
const CHOICE = {
  close: { ask: "Tutup pekerjaan ini sebagai selesai?", yes: "Tutup pekerjaan" },
  drop: { ask: "Batalkan pekerjaan ini?", yes: "Batalkan pekerjaan" },
};

export class CloseControl {
  constructor(source) {
    this.source = source; // has refresh(cx)
    this.clear();
  }

  clear() {
    this.asking = null; // { id, action, git } while the person confirms
    this.sending = false;
    this.problem = null;
  }

  isAsking(item) {
    return this.asking?.id === item.id;
  }

  ask(item, action, cx) {
    if (this.sending) return;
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
      this.source.refresh(cx);
      cx.notify();
    });
  }

  // Shown in place of the buttons that asked.
  confirmation(item) {
    const choice = CHOICE[this.asking.action];
    const busy = ["working", "blocked"].includes(itemState(item));
    return v_flex().gap(12)
      .child(text(choice.ask, "head"))
      .child(v_flex().gap(4)
        .when(busy, el => el.child(text("Worker belum berhenti, jadi pekerjaannya akan terputus.", "small", "blocked")))
        .child(text(this.asking.git === NO_REPO ? "File di folder proyek tidak dihapus."
          : `Kondisi git: ${this.asking.git ?? "memeriksa..."}. File di folder proyek tidak dihapus.`, "small", "muted"))
        .when(Boolean(this.problem), el => el.child(text(this.problem ?? "", "small", "blocked"))))
      .child(h_flex().gap(12)
        .child(button(`nug-confirm-${item.id}`, this.sending ? "Menutup..." : choice.yes,
          { kind: "primary", disabled: this.sending || !this.asking.git }, (_e, cx) => this.confirm(cx)))
        .child(button(`nug-cancel-${item.id}`, "Tidak jadi", { kind: "quiet", disabled: this.sending },
          (_e, cx) => { this.clear(); cx.notify(); })));
  }

  closeButton(item, place) {
    return button(`nug-close-${place}-${item.id}`, "Tutup pekerjaan", {}, (_e, cx) => this.ask(item, "close", cx));
  }

  // The bar under an item's details.
  footer(item, git) {
    if (this.isAsking(item)) return this.confirmation(item);
    return h_flex().gap(12).items_center()
      .child(text(git ?? "", "small", "dim").flex_1().min_w(0).truncate())
      .child(button(`nug-drop-${item.id}`, "Batalkan", { kind: "quiet" }, (_e, cx) => this.ask(item, "drop", cx)))
      .child(this.closeButton(item, "footer"));
  }
}
