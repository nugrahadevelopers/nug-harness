// Worker reports and commit messages are Markdown: drawn in full where they are read, as plain text on cards.
import { div } from "gpui-kit";
import { TextView } from "gpui-base";
import { theme } from "herdr";
import { openLink } from "./data.js";
import { readable } from "./markdown.js";
import { shorten } from "./ui.js";

// Someone else wrote it, so it may not load pictures or HTML; pictures become links.
// id: unique per place and item, because it holds the selection. The side panel, which is narrow, uses size 13.
export function report(id, markdown, size = 14) {
  return div().text_size(size).line_height(`${size + 7}px`).text_color(theme().foreground)
    .child(TextView.markdown(id, readable(markdown, size < 14 ? 45 : 85).replaceAll("![", "[")).raw_html(false).selectable(true)
      .on_link_click((url) => openLink(url)));
}

// The opening without marks; what follows the first heading only when nothing precedes it.
export function preview(markdown, length) {
  const opening = markdown.split(/^#{1,6}\s/m)[0].trim() || markdown;
  const lines = opening.split("\n").filter(line => !/^\s*(#{1,6}\s|```|\|)/.test(line))
    .map(line => line.replace(/^\s*(?:[-*+]|\d+\.|>)\s+/, "").replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/\*\*|`/g, "").trim());
  return shorten(lines.filter(Boolean).join(" "), length);
}
