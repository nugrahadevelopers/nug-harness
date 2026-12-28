import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { focused, run, setBadge, spaces, theme } from "herdr";
import { follow } from "./data.js";
import { button, openCapture, openInbox, openKanban } from "./ui.js";

export class Bar {
  constructor(cx) {
    follow(this, cx);
  }

  render() {
    const t = theme();
    const space = spaces().find(s => s.id === focused()?.space) ?? spaces().find(s => s.active);
    const tab = space?.tabs.find(one => one.active);
    const waiting = (this.board?.inbox ?? []).filter(entry => entry.state === "open").length;
    setBadge(waiting ? String(waiting) : null);
    return h_flex().size_full().px(14).gap(8).items_center().text_size(13).text_color(t.foreground)
      .child(div().flex_1().min_w(0).truncate().font_medium().child(tab?.name ?? "Belum ada tab"))
      .child(button("nug-capture", "Catat", {}, openCapture))
      .child(button("nug-inbox", waiting ? `Inbox ${waiting}` : "Inbox", { primary: waiting > 0 }, () => openInbox()))
      .child(button("nug-kanban", "Kanban", {}, openKanban))
      .child(button("nug-toggle-board", "Board", {}, () => run("layout.toggle", { id: "nug-board" })));
  }
}
