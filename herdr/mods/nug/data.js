// Reads and writes everything through the nug command line; no logic of its own.
import { checking, exec, home, run, spaces, watchFolder } from "herdr";
import { NUG, NUG_HOME } from "./config.js";

const SAFETY_REFRESH = 30000; // snoozed notes come back without any file changing
const SPACE_CHECK = 200; // Herdr has no event for a space change
export const root = () => NUG_HOME ?? `${home()}/.nug-harness`;

// What the last read said about every space. Plain data, so each copy of the panel keeps its own.
let known = [];

const shownSpace = () => spaces().find(one => one.active)?.id ?? null;

// The nug space in front, or null while a Herdr space without nug is shown.
export function currentSpace() {
  const shown = shownSpace();
  return shown ? known.find(space => space.herdr === shown) ?? null : known[0] ?? null;
}

// space: an id, or null for commands that belong to no space.
async function call(args, space = currentSpace()?.id ?? null) {
  const full = space ? ["--space", space, ...args] : args;
  // "env" passes a custom home along without a shell, so no text is ever interpreted.
  const [program, rest] = NUG_HOME ? ["env", [`NUG_HOME=${NUG_HOME}`, NUG, ...full]] : [NUG, full];
  const result = await exec(program, rest, { timeout: 120000 });
  if (result.code !== 0) throw new Error(result.stderr.trim().replace(/^nug: /, "") || "nug gagal dijalankan");
  return result.stdout.trim();
}

export const readItem = async (id) => JSON.parse(await call(["show", id, "--json"]));

export const readCommits = async (project) => JSON.parse(await call(["commits", ...(project ? [project] : [])]));
export const readCommit = async (project, hash) => JSON.parse(await call(["commit", project, "--hash", hash]));
export const readChanges = async (project, folder) => JSON.parse(await call(["commit", project, "--folder", folder]));
export const fetchProject = (project) => call(["fetch", project]);

export function openFolder(path) {
  exec("open", [path]);
}

// Keeps the view current for as long as it exists:
//   view.spaces  every nug space, each with its board
//   view.board   the board of the space in front, or null
//   view.error   why there is none
//   view.foreign the space in front does not use nug
// Every view reads for itself: a shared promise would never settle once the copy
// that started it is reloaded or closed, and the others would wait forever.
// afterwards: called with a fresh cx each time everything was read again.
// view.spaceChanged(cx), when there is one, is called after another space came to the front.
export function follow(view, cx, afterwards) {
  let problem = null, loaded = false;
  Object.defineProperties(view, {
    spaces: { get: () => known },
    board: { get: () => currentSpace()?.board ?? null },
    error: { get: () => problem ?? currentSpace()?.error ?? null },
    foreign: { get: () => loaded && !problem && !currentSpace() },
  });
  const refresh = async (cx) => {
    try {
      known = JSON.parse(await call(["boards"], null)).spaces;
      problem = null;
    } catch (error) {
      problem = String(error?.message ?? error);
    }
    loaded = true;
    cx.notify();
    afterwards?.(cx);
  };
  view.refresh = (cx) => cx.spawn(refresh);
  view.refresh(cx);
  if (checking()) return;
  let shown = shownSpace();
  cx.timer.every(SPACE_CHECK, (cx) => {
    if (shownSpace() === shown) return;
    shown = shownSpace();
    view.spaceChanged?.(cx);
    cx.notify();
  });
  cx.timer.every(SAFETY_REFRESH, (cx) => view.refresh(cx));
  cx.spawn(async (cx) => {
    for (;;) {
      try {
        await watchFolder(`${root()}/signal`);
      } catch {
        return; // the folder does not exist yet; the timer still refreshes
      }
      await refresh(cx);
    }
  });
}

// ---------- files ----------

// options: flags; names: everything the person wrote, which may start with a dash.
export const fileCommand = (space, action, options, ...names) => call(["file", action, ...options, "--", ...names], space);
export const readFiles = async (...args) => JSON.parse(await fileCommand(...args));

export function openWithSystem(path, reveal = false) {
  exec("open", reveal ? ["-R", path] : [path]);
}

// ---------- spaces ----------

export const startCoordinator = (space) => call(["coordinator", "start"], space);
export const stopCoordinator = (space) => call(["coordinator", "stop"], space);
export const addProject = (space, folder) => call(["project-add", "--", folder], space);
export const removeProject = (space, name) => call(["project-remove", "--", name], space);
export const renameSpace = (space, name) => call(["space", "rename", "--", space, name], null);
export const checkRemoval = async (space) => JSON.parse(await call(["space", "remove", space, "--check"], null));
export const removeSpace = (space) => call(["space", "remove", space], null);

// Returns the id of the new space.
export async function addSpace(name, folders, herdr) {
  const said = await call(["space", "add", ...folders.map(folder => `--folder=${folder}`), ...(herdr ? [`--herdr=${herdr}`] : []),
    "--", name], null);
  return /\((s\d+)\)/.exec(said.slice(said.lastIndexOf("' dibuat")))[1];
}

// Shows a space, starting its coordinator first when it has no tabs to show.
export async function enterSpace(space) {
  if (!spaces().some(one => one.id === space.herdr)) await startCoordinator(space.id);
  run("space.select", { id: space.herdr });
}

export function openLink(url) {
  if (/^https?:\/\//.test(url)) exec("open", [url]);
}

export const answerOption = (entry, number) => call(["inbox", "answer", entry.key, "--option", String(number)]);
export const answerText = (entry, text) => call(["inbox", "answer", entry.key, `--text=${text}`]);
export const closeEntry = (entry) => call(["inbox", "close", entry.key, "--note", "Ditutup dari panel"]);
// action: "close" (done) or "drop" (cancelled)
export const closeItem = (id, action) => call([action, id, "--note", "Ditutup dari panel"]);
export const addNote = (text, { urgent, noteOnly }) =>
  call(["inbox", "add", ...(urgent ? ["--urgent"] : []), ...(noteOnly ? ["--note"] : []), "--", text]);
