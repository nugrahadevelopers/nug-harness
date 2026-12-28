import { div } from "gpui-kit";
import { h_flex, v_flex, InputState, Input } from "gpui-base";
import { closeOverlay, notify, props, theme } from "herdr";
import { addNote } from "./data.js";
import { button } from "./ui.js";

export class Capture {
  constructor(cx) {
    this.urgent = false;
    this.noteOnly = false;
    this.sending = false;
    this.problem = null;
    this.handle = cx.focus_handle();
    this.input = InputState.new({ placeholder: "Misalnya: balas Andi soal PR 139 besok 9" });
    this.input.on("submit", (event, cx) => this.save(cx, this.urgent || Boolean(event.shift)));
    this.input.focus();
  }

  save(cx, urgent) {
    const text = this.input.value().trim();
    if (!text || this.sending) return;
    this.sending = true;
    this.problem = null;
    cx.notify();
    const overlay = props().overlay;
    cx.spawn(async (cx) => {
      try {
        const [title, ...body] = (await addNote(text, { urgent, noteOnly: this.noteOnly })).split("\n");
        notify({ title, body: body.join(" "), level: "success" });
        closeOverlay(overlay);
      } catch (error) {
        this.problem = String(error?.message ?? error);
        this.sending = false;
        cx.notify();
      }
    });
  }

  toggle(id, field, text) {
    const t = theme();
    const on = this[field];
    return h_flex().id(id).gap(8).items_center().cursor_pointer().text_size(13)
      .on_click((_e, cx) => { this[field] = !on; cx.notify(); })
      .child(h_flex().size(16).flex_none().items_center().justify_center().rounded(4).border_1()
        .border_color(on ? t.accent : t.input).bg(on ? t.accent : t.background)
        .text_size(11).text_color(t.accent_foreground).child(on ? "✓" : ""))
      .child(text);
  }

  render() {
    const t = theme();
    return v_flex().id("nug-capture-root").track_focus(this.handle).w_full().p(18).gap(14).bg(t.popover).text_color(t.foreground)
      .on_key_down((e, cx) => {
        if (e.key !== "escape") return;
        closeOverlay(props().overlay);
        cx.stop_propagation();
      })
      .child(div().text_size(15).font_semibold().child("Catat sesuatu"))
      .child(Input.new(this.input).h(38).px(10).rounded(8).border_1().border_color(t.accent).bg(t.background)
        .text_size(13.5).text_color(t.foreground))
      .child(h_flex().gap(20)
        .child(this.toggle("nug-capture-urgent", "urgent", "Mendesak"))
        .child(this.toggle("nug-capture-note", "noteOnly", "Simpan saja, jangan kabari koordinator")))
      .when(Boolean(this.problem), el => el.child(div().text_size(12.5).text_color(t.blocked).child(this.problem)))
      .child(h_flex().gap(8).items_center()
        .child(div().flex_1().text_size(12).text_color(t.dim).child("Akhiri dengan waktu, seperti 2j atau jumat, untuk menundanya."))
        .child(button("nug-capture-save", this.sending ? "Menyimpan..." : "Simpan", { primary: true, disabled: this.sending },
          (_e, cx) => this.save(cx, this.urgent))));
  }
}
