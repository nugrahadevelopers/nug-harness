// The right side: what waits for the person, or one worker's details while its tab is in front.
import { checking, focused } from "herdr";
import { Answers } from "./answer.js";
import { Board } from "./board.js";
import { CloseControl } from "./close.js";
import { follow } from "./data.js";
import { Details } from "./details.js";
import { button, openTerminal } from "./ui.js";
import { WorkerDetail } from "./worker.js";

// Herdr has no event for a tab change, so a timer notices it.
// It compares two ids and redraws nothing unless they differ.
const TAB_CHECK = 200;

export class Side {
  constructor(cx) {
    this.boardFor = null; // the terminal for which the person asked to see the board instead
    this.copied = null; // the example just copied
    this.answers = new Answers(this);
    this.closing = new CloseControl(this);
    this.boardView = new Board(this);
    this.workerView = new WorkerDetail(this, () =>
      button("nug-worker-board", "Semua", {}, (_e, cx) => this.showBoard(cx)));
    this.details = new Details(() => this.workerView.reset());
    const load = (cx) => this.details.select(this.item()?.id ?? null, cx);
    follow(this, cx, load);
    if (checking()) return;
    cx.timer.every(TAB_CHECK, (cx) => {
      if ((this.item()?.id ?? null) !== this.details.id) load(cx);
    });
  }

  spaceChanged(cx) {
    this.boardFor = null;
    this.closing.clear();
    // The same item name may exist in both spaces.
    this.details.select(null, cx);
    this.details.select(this.item()?.id ?? null, cx);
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

  flash(index, cx) {
    this.copied = index;
    cx.notify();
    cx.timer.after(1500, (cx) => { this.copied = null; cx.notify(); });
  }

  render() {
    const item = this.item();
    return item ? this.workerView.render(item, this.details) : this.boardView.render();
  }
}
