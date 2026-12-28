// "Giliran Anda": everything that waits for the person, in one list for every view.
import { itemState, liveAgent, sessionLabel } from "./ui.js";

const NOTE = { question: "Menunggu jawaban Anda", permission: "Meminta izin", report: "Laporan siap dibaca" };

// Each turn: { key, kind, title, note, time, item?, entry?, terminal?, message? }
// kind: question, permission, report or todo (the person's own note)
export function turns(board) {
  if (!board) return [];
  const open = board.inbox.filter(entry => entry.state === "open");
  const permissions = [], questions = [], reports = [];
  const { coordinator } = board;
  if (coordinator && (liveAgent(coordinator.terminal)?.status ?? coordinator.session?.state) === "blocked") {
    permissions.push(permission(null, coordinator.name, coordinator.terminal, coordinator.session?.message));
  }
  for (const item of board.items) {
    const entry = board.inbox.find(one => one.item_id === item.id && one.kind === "decision");
    if (item.worker && itemState(item) === "blocked") {
      permissions.push(permission(item, item.title, item.worker.terminal, item.session?.message));
    }
    // A question closed in the inbox without an answer still holds its worker up.
    if (item.status === "needs_decision" && !entry) {
      questions.push({ key: `question-${item.id}`, kind: "question", item, title: item.decision ?? item.title,
        note: item.title, time: item.updated_at, terminal: item.worker?.terminal });
    } else if (item.reported_at && item.status !== "needs_decision") {
      reports.push({ key: `report-${item.id}`, kind: "report", item, title: item.title, note: NOTE.report,
        time: item.reported_at, terminal: item.worker?.terminal });
    }
  }
  const entries = open.map(entry => {
    const item = board.items.find(one => one.id === entry.item_id);
    return { key: entry.key, kind: entry.kind === "decision" ? "question" : "todo", entry, item, title: entry.ask ?? entry.title,
      note: entry.ask ? entry.title : "Catatan Anda", time: entry.created_at, terminal: item?.worker?.terminal };
  });
  const urgent = entries.filter(turn => turn.entry.urgency === "urgent");
  const rest = entries.filter(turn => turn.entry.urgency !== "urgent");
  return [...urgent, ...rest.filter(turn => turn.kind === "question"), ...questions, ...permissions, ...reports,
    ...rest.filter(turn => turn.kind === "todo")];
}

function permission(item, name, terminal, message) {
  return { key: `permission-${item?.id ?? "coordinator"}`, kind: "permission", item, title: `${name} meminta izin`,
    note: name, time: liveAgent(terminal)?.since ?? null, terminal, message };
}

export const turnOf = (list, item) => list.find(turn => turn.item?.id === item.id && turn.kind !== "todo") ?? null;

// What an item is doing, in one line, for lists and cards.
export function itemNote(board, item, turn) {
  if (turn) return NOTE[turn.kind];
  const answered = board.inbox.find(entry => entry.item_id === item.id && entry.state === "answered");
  if (answered) return "Jawaban terkirim";
  if (item.next_step) return item.phase === "ship" ? `Merilis, ${item.next_step}` : item.next_step;
  if (!item.worker) return "Sesi berakhir";
  return item.status === "queued" ? "Belum ada tugas" : sessionLabel(itemState(item)).text;
}
