import { div } from "gpui-kit";
import { h_flex, v_flex, InputState, Input } from "gpui-base";
import { closeOverlay, notify, props, theme } from "herdr";
import { addNote } from "./data.js";
import { button, iconButton, text } from "./ui.js";

// Added to the end of the note, where nug reads the time.
const TIMES = [["Sekarang", ""], ["2 jam lagi", " 2j"], ["Besok pukul 9", " besok 9"], ["Jumat", " jumat"]];

export class Capture {
  constructor(cx) {
    this.urgent = false;
    this.tell = true;
    this.time = "";
    this.sending = false;
    this.problem = null;
    this.handle = cx.focus_handle();
    this.input = InputState.new({ placeholder: "Misalnya: balas Andi soal harga grosir" });
    this.input.on("submit", (event, cx) => this.save(cx, this.urgent || Boolean(event.shift)));
    this.input.focus();
  }

  save(cx, urgent) {
    const value = this.input.value().trim();
    if (!value || this.sending) return;
    this.sending = true;
    this.problem = null;
    cx.notify();
    const overlay = props().overlay;
    cx.spawn(async (cx) => {
      try {
        const [title, ...body] = (await addNote(value + this.time, { urgent, noteOnly: !this.tell })).split("\n");
        notify({ title, body: body.join(" "), level: "success" });
        closeOverlay(overlay);
      } catch (error) {
        this.problem = String(error?.message ?? error);
        this.sending = false;
        cx.notify();
      }
    });
  }

  toggle(id, field, label) {
    const t = theme();
    const on = this[field];
    return h_flex().id(id).gap(8).items_center().cursor_pointer()
      .on_click((_e, cx) => { this[field] = !on; cx.notify(); })
      .child(h_flex().w(32).h(18).p(2).flex_none().items_center().rounded(9).bg(on ? t.solid : t.selected)
        .when(on, el => el.justify_end())
        .child(div().size(14).rounded(7).bg(on ? t.solid_foreground : t.muted)))
      .child(text(label));
  }

  times() {
    const t = theme();
    return h_flex().gap(8).children(TIMES.map(([label, value]) => {
      const on = this.time === value;
      return h_flex().id(`nug-capture-time-${label}`).h(30).px(12).items_center().rounded(15).border_1().cursor_pointer()
        .border_color(on ? t.solid : t.input).when(on, el => el.bg(t.solid)).hover(s => s.opacity(0.85))
        .on_click((_e, cx) => { this.time = value; cx.notify(); })
        .child(text(label, "small", on ? "solid_foreground" : "muted").when(on, el => el.font_bold()));
    }));
  }

  render() {
    const t = theme();
    return v_flex().id("nug-capture-root").track_focus(this.handle).w_full().p(20).gap(16).bg(t.popover)
      .on_key_down((e, cx) => {
        if (e.key !== "escape") return;
        closeOverlay(props().overlay);
        cx.stop_propagation();
      })
      .child(h_flex().items_center().child(text("Catat sesuatu", "title").flex_1())
        .child(iconButton("nug-capture-esc", "close", "Tutup", () => closeOverlay(props().overlay))))
      .child(Input.new(this.input).h(44).px(12).rounded(8).border_1().border_color(t.foreground).bg(t.chrome)
        .text_size(14).text_color(t.foreground))
      .child(v_flex().gap(8).child(text("Kapan muncul di Giliran Anda", "small", "muted")).child(this.times())
        .child(text("Bisa juga diketik di akhir catatan, misalnya \"2j\" atau \"jumat\".", "note", "dim")))
      .when(Boolean(this.problem), el => el.child(text(this.problem ?? "", "small", "blocked")))
      .child(h_flex().pt(4).gap(20).items_center()
        .child(this.toggle("nug-capture-urgent", "urgent", "Mendesak"))
        .child(this.toggle("nug-capture-tell", "tell", "Kabari koordinator"))
        .child(div().flex_1())
        .child(button("nug-capture-save", this.sending ? "Menyimpan..." : "Simpan catatan", { kind: "primary", disabled: this.sending },
          (_e, cx) => this.save(cx, this.urgent))));
  }
}
