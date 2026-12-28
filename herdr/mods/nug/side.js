// The right side: the board, or one worker's details while its tab is in front.
import { checking, focused } from "herdr";
import { Board } from "./board.js";
import { CloseControl } from "./close.js";
import { follow, readItem } from "./data.js";
import { openTerminal } from "./ui.js";
import { WorkerDetail } from "./worker.js";

// A task started while drawing never runs, so a tab change is noticed by a timer.
// It compares two ids and redraws nothing unless they differ.
const TAB_CHECK = 200;

export class Side {
  constructor(cx) {
    this.boardFor = null; // the terminal for which the person asked to see the board instead
    this.loading = null;
    this.closing = new CloseControl(this);
    this.boardView = new Board(this);
    this.workerView = new WorkerDetail(this);
    follow(this, cx, (cx) => this.load(cx));
    if (checking()) return;
    cx.timer.every(TAB_CHECK, (cx) => {
      if ((this.item()?.id ?? null) !== this.loading) this.load(cx);
    });
  }

  // The item whose worker runs in the focused tab.
  item() {
    const terminal = focused()?.terminal;
    if (terminal !== this.boardFor) this.boardFor = null;
    if (!terminal || this.boardFor) return null;
    return this.board?.items.find(item => item.worker?.terminal === terminal) ?? null;
  }

  showBoard(cx) {
    this.boardFor = focused()?.terminal ?? null;
    cx.notify();
  }

  // From the board back to a worker, also when its tab is already in front.
  showWorker(terminal, cx) {
    this.boardFor = null;
    openTerminal(terminal);
    cx.notify();
  }

  load(cx) {
    const id = this.item()?.id ?? null;
    if (id !== this.loading) {
      this.loading = id;
      this.detail = null;
      this.detailError = null;
      this.workerView.reset();
    }
    if (!id) return;
    cx.spawn(async (cx) => {
      try {
        const detail = await readItem(id);
        if (this.loading !== id) return; // another tab came to the front meanwhile
        this.detail = detail;
        this.detailError = null;
      } catch (error) {
        if (this.loading !== id) return;
        this.detailError = String(error?.message ?? error);
      }
      cx.notify();
    });
  }

  render() {
    const item = this.item();
    if (!item) return this.boardView.render();
    // Until the timer notices the new tab, the details still belong to the previous one.
    const current = this.loading === item.id;
    return this.workerView.render(item, current ? this.detail : null, current ? this.detailError : null);
  }
}
