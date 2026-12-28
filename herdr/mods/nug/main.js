// One mod, several views: the layout and the overlays choose with props().view.
import { View } from "gpui-kit";
import { props } from "herdr";
import { Bar } from "./bar.js";
import { Board } from "./board.js";
import { Capture } from "./capture.js";
import { Inbox } from "./inbox.js";
import { Sessions } from "./sessions.js";

const VIEWS = { bar: Bar, board: Board, capture: Capture, inbox: Inbox, sessions: Sessions };

export default class Nug extends View {
  init(_props, cx) {
    this.view = new (VIEWS[props()?.view] ?? Inbox)(cx);
  }

  render(cx) {
    return this.view.render(cx);
  }
}
