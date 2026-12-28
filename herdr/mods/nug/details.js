// One item's full record, reloaded on demand. Call select from a timer, task or
// click handler: a task started while drawing never runs.
import { readItem } from "./data.js";

export class Details {
  constructor(onChange) {
    this.onChange = onChange;
    this.id = null;
    this.value = null;
    this.error = null;
  }

  // The same id again refreshes it without going blank.
  select(id, cx) {
    if (id !== this.id) {
      this.id = id;
      this.value = null;
      this.error = null;
      this.onChange();
    }
    if (!id) return;
    cx.spawn(async (cx) => {
      let value = null, error = null;
      try {
        value = await readItem(id);
      } catch (failure) {
        error = String(failure?.message ?? failure);
      }
      if (this.id !== id) return; // another item was chosen meanwhile
      this.value = value ?? this.value;
      this.error = error;
      cx.notify();
    });
  }
}
