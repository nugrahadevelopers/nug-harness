// Reads and writes everything through the nug command line; no logic of its own.
import { checking, exec, home, watchFolder } from "herdr";
import { NUG, NUG_HOME } from "./config.js";

const SAFETY_REFRESH = 30000; // snoozed notes come back without any file changing
const root = () => NUG_HOME ?? `${home()}/.nug-harness`;

async function call(args) {
  // "env" passes a custom home along without a shell, so no text is ever interpreted.
  const [program, rest] = NUG_HOME ? ["env", [`NUG_HOME=${NUG_HOME}`, NUG, ...args]] : [NUG, args];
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

// Keeps view.board (or view.error) current for as long as the view exists.
// Every view reads for itself: a shared promise would never settle once the copy
// that started it is reloaded or closed, and the others would wait forever.
// afterwards: called with a fresh cx each time the board was read again.
export function follow(view, cx, afterwards) {
  const refresh = async (cx) => {
    try {
      view.board = JSON.parse(await call(["board"]));
      view.error = null;
    } catch (error) {
      view.error = String(error?.message ?? error);
    }
    cx.notify();
    afterwards?.(cx);
  };
  view.refresh = (cx) => cx.spawn(refresh);
  view.refresh(cx);
  if (checking()) return;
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
