// What differs between the text git has and the text in the editor, line by line.

const LIMIT = 1500; // edits; past this the middle counts as one change

// Myers' shortest edit script. Returns the lines both have, as pairs of indexes.
function common(a, b) {
  const size = a.length + b.length;
  const reach = new Int32Array(2 * size + 3).fill(-1);
  const trail = [];
  const center = size + 1;
  reach[center + 1] = 0;
  for (let edits = 0; edits <= Math.min(size, LIMIT); edits += 1) {
    trail.push(reach.slice(center - edits - 1, center + edits + 2));
    for (let k = -edits; k <= edits; k += 2) {
      let x = k === -edits || (k !== edits && reach[center + k - 1] < reach[center + k + 1]) ? reach[center + k + 1] : reach[center + k - 1] + 1;
      let y = x - k;
      while (x < a.length && y < b.length && a[x] === b[y]) { x += 1; y += 1; }
      reach[center + k] = x;
      if (x >= a.length && y >= b.length) return walk(trail, a, b);
    }
  }
  return [];
}

function walk(trail, a, b) {
  const pairs = [];
  let x = a.length, y = b.length;
  for (let edits = trail.length - 1; edits >= 0; edits -= 1) {
    const at = (k) => trail[edits][k + edits + 1];
    const k = x - y;
    const before = k === -edits || (k !== edits && at(k - 1) < at(k + 1)) ? k + 1 : k - 1;
    const fromX = edits ? at(before) : 0, fromY = edits ? fromX - before : 0;
    while (x > fromX && y > fromY && x > 0 && y > 0 && a[x - 1] === b[y - 1]) { x -= 1; y -= 1; pairs.push([x, y]); }
    x = fromX;
    y = fromY;
  }
  return pairs.reverse();
}

// Each change: { at, count } lines of the new text, and the old lines they replace.
export function changes(oldText, newText) {
  if (oldText === newText) return [];
  const a = oldText.split("\n"), b = newText.split("\n");
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head += 1;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail += 1;
  const oldMiddle = a.slice(head, a.length - tail), newMiddle = b.slice(head, b.length - tail);
  const found = [];
  let x = 0, y = 0;
  for (const [nextX, nextY] of [...common(oldMiddle, newMiddle), [oldMiddle.length, newMiddle.length]]) {
    if (nextX > x || nextY > y) found.push({ at: head + y, count: nextY - y, old: oldMiddle.slice(x, nextX) });
    x = nextX + 1;
    y = nextY + 1;
  }
  return found;
}

export const kindOf = (change) => !change.old.length ? "new" : !change.count ? "gone" : "changed";

// The text with one change taken back.
export function without(text, change) {
  const lines = text.split("\n");
  lines.splice(change.at, change.count, ...change.old);
  return lines.join("\n");
}

// The part that differs between two versions of one line: [before, middle, after] of each.
export function within(a, b) {
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head += 1;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail += 1;
  const cut = (line) => [line.slice(0, head), line.slice(head, line.length - tail), line.slice(line.length - tail)];
  return [cut(a), cut(b)];
}
