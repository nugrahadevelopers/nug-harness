// Answering a question, shared by the right side and the inbox.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { theme } from "herdr";
import { answerOption } from "./data.js";
import { text } from "./ui.js";

export class Answers {
  constructor(source) {
    this.source = source; // has refresh(cx)
    this.sending = null;
    this.problem = null; // { key, text }
  }

  // action: sends something about this entry; after: runs only when that worked.
  send(entry, cx, action, after) {
    if (this.sending) return;
    this.sending = entry.key;
    this.problem = null;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        await action();
        after?.();
      } catch (error) {
        this.problem = { key: entry.key, text: String(error?.message ?? error) };
      }
      this.sending = null;
      this.source.refresh(cx);
      cx.notify();
    });
  }

  // place: tells apart the same question drawn twice in one view.
  options(entry, place) {
    const t = theme();
    const ready = entry.state === "open" && !this.sending;
    return v_flex().gap(8).children(entry.options.map((option, index) =>
      h_flex().id(`nug-${place}-${entry.key}-${index}`).px(12).py(8).gap(12).items_center().rounded(8)
        .border_1().border_color(t.border).bg(t.chrome)
        .when(!ready, el => el.opacity(0.5))
        .when(ready, el => el.cursor_pointer().hover(s => s.border_color(t.accent).bg(t.hover))
          .on_click((_e, cx) => { cx.stop_propagation(); this.send(entry, cx, () => answerOption(entry, index + 1)); }))
        .child(h_flex().size(22).flex_none().items_center().justify_center().text_size(12).font_bold()
          .text_color(t.accent).child(String(index + 1)))
        .child(text(option, "body").flex_1().min_w(0))));
  }

  status(entry) {
    if (this.sending === entry.key) return text("Mengirim...", "small", "muted");
    return this.problem?.key === entry.key ? text(this.problem.text, "small", "blocked") : null;
  }
}
