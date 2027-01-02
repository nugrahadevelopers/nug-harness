// Makes the Markdown of agents readable in a narrow place. Pure text in, text out; code blocks stay as they are.

const DIVIDER = /^\s{0,3}\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
const FENCE = /^\s*(`{3,}|~{3,})/;
const WRAPPED = 16; // characters a column needs before wrapping its text gets ugly
const EDGES = 3; // characters lost to the padding of a column

// The cells of a table row; an escaped "\|" belongs to its cell.
function cells(line) {
  const inner = line.trim().replace(/^\|/, "").replace(/(?<!\\)\|$/, "");
  return inner.split(/(?<!\\)\|/).map(cell => cell.trim());
}

// HTML is shown as text, but this one only means a new line.
const withoutBreaks = (line, instead) => line.replace(/(`+)[^`]*?\1|<br\s*\/?>/gi, found => found[0] === "`" ? found : instead);

const shown = (cell) => cell.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/\*\*|`/g, "").length;

function fits(table, room) {
  const width = (column) => Math.min(WRAPPED, Math.max(...table.map(row => shown(row[column] ?? "")))) + EDGES;
  return table[0].reduce((sum, _, column) => sum + width(column), 0) <= room;
}

// One heading per row with the other columns below it, for a table too wide for its place.
function stacked([header, ...rows]) {
  const numbered = header.length > 2 && rows.every(row => /^\d*\.?$/.test(row[0]));
  const first = numbered ? 2 : 1;
  return rows.flatMap(row => [
    `#### ${numbered && row[0] ? `${row[0].replace(".", "")}. ` : ""}${row[first - 1] || "-"}`, "",
    ...header.slice(first).flatMap((name, index) => {
      const value = row[first + index];
      return value ? [`- ${name ? `${name}: ` : ""}${value}`] : [];
    }), ""]);
}

// room: how many characters fit on a line.
export function readable(markdown, room) {
  const lines = markdown.split("\n"), result = [];
  let fence = null;
  for (let at = 0; at < lines.length; at++) {
    const line = lines[at], mark = FENCE.exec(line)?.[1];
    if (fence || mark) {
      if (!fence) fence = mark;
      else if (mark?.startsWith(fence) && line.trim() === mark) fence = null;
      result.push(line);
      continue;
    }
    const divider = lines[at + 1] ?? "";
    if (!/^\s{0,3}\S.*\|/.test(line) && !/^\s{0,3}\|/.test(line) || !divider.includes("|") || !DIVIDER.test(divider)) {
      result.push(withoutBreaks(line, "  \n"));
      continue;
    }
    let end = at + 2;
    while (lines[end]?.includes("|")) end++;
    const table = [line, ...lines.slice(at + 2, end)].map(row => cells(withoutBreaks(row, " ")));
    if (table.length > 1 && !fits(table, room)) result.push("", ...stacked(table));
    else {
      // A table counts only when its divider has as many columns as its header.
      const marks = cells(divider);
      const row = (values) => `| ${values.join(" | ")} |`;
      result.push(row(table[0]), row(table[0].map((_, index) => marks[index] || "---")), ...table.slice(1).map(row));
    }
    at = end - 1;
  }
  return result.join("\n");
}
