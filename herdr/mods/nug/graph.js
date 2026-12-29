// The commit graph of one row: its lines and its dot. nug has already chosen the lanes.
import { div, PathBuilder } from "gpui-kit";
import { theme } from "herdr";

export const ROW = 36;
const FIRST = 20, STEP = 18, LINE = 2, SHOWN = 10; // more lanes than this run off to the right
const MIDDLE = ROW / 2;
const x = (lane) => FIRST + lane * STEP;

export const gutter = (lanes) => x(Math.min(lanes, SHOWN) - 1) + 20;

// Not the accent color (your turn), nor the colors of a worker's state.
function laneColor(color) {
  const t = theme();
  return color === 0 ? t.foreground : [t.ansi4, t.ansi5, t.ansi2, t.ansi6, t.ansi13][(color - 1) % 5];
}

function line([from, to, part, color, dashed]) {
  const top = part === "bottom" ? MIDDLE : 0, bottom = part === "top" ? MIDDLE : ROW;
  let path = PathBuilder.stroke(LINE);
  if (dashed) path = path.dash_array([3, 4]);
  path = path.move_to(x(from), top);
  path = from === to ? path.line_to(x(to), bottom)
    : path.cubic_bezier_to(x(to), bottom, x(from), top + 12, x(to), bottom - 12);
  return globalThis.window.paint_path(path.build(), dashed ? theme().dim : laneColor(color))
    .absolute().top(0).left(0).size_full();
}

// kind: draft (not committed), local (not pushed), merge or pushed
export function dot(kind, color = 0) {
  const t = theme();
  const ink = laneColor(color);
  const el = div().flex_none().rounded(7);
  if (kind === "draft") return el.size(12).border_2().border_dashed().border_color(t.dim).bg(t.popover);
  if (kind === "local") return el.size(12).border_2().border_color(ink).bg(t.popover);
  if (kind === "merge") return el.size(8).bg(ink);
  return el.size(11).bg(ink);
}

const kindOf = (row) => row.folder ? "draft" : !row.pushed ? "local" : row.parents.length > 1 ? "merge" : "pushed";

export function graph(row, lanes, lines = true) {
  const kind = kindOf(row);
  const size = { draft: 12, local: 12, merge: 8, pushed: 11 }[kind];
  return div().relative().w(gutter(lanes)).h(ROW).flex_none().overflow_hidden()
    .children(lines ? row.lines.map(line) : [])
    .child(div().absolute().left(x(row.lane) - size / 2).top(MIDDLE - size / 2).child(dot(kind, row.color)));
}

export { laneColor };
