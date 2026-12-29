// One mod, several views: the layout and the overlays choose with props().view.
import { View } from "gpui-kit";
import { props } from "herdr";
import { Bar } from "./bar.js";
import { Capture } from "./capture.js";
import { Commits } from "./commits.js";
import { FileMenu, Files } from "./files.js";
import { Inbox } from "./inbox.js";
import { Kanban } from "./kanban.js";
import { Quota } from "./quota.js";
import { Sessions } from "./sessions.js";
import { Side } from "./side.js";
import { NewSpace, RemoveSpace, RenameSpace, SpaceMenu, SpaceProjects } from "./spaces.js";

const VIEWS = {
  bar: Bar, board: Side, capture: Capture, commits: Commits, inbox: Inbox, kanban: Kanban, quota: Quota, sessions: Sessions,
  files: Files, "file-menu": FileMenu, "new-space": NewSpace, "remove-space": RemoveSpace, "rename-space": RenameSpace, "space-menu": SpaceMenu, "space-projects": SpaceProjects,
};

export default class Nug extends View {
  init(_props, cx) {
    this.view = new (VIEWS[props()?.view] ?? Inbox)(cx);
  }

  render(cx) {
    return this.view.render(cx);
  }
}
