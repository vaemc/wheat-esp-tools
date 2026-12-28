import { defineStore } from "pinia";
import { basename, getProjectLabel } from "@/utils/path";

export interface HistoryPathItem {
  key: string;
  path: string;
  title: string;
  description: string;
  note: string;
  pinned: boolean;
  configType: "idf" | "pio";
}

function toHistoryItem(
  path: string,
  notes: Record<string, string>,
  pinned: Set<string>
): HistoryPathItem {
  const name = basename(path);
  const configType = name === "idedata.json" ? "pio" : "idf";
  return {
    key: path,
    path,
    title: getProjectLabel(path),
    description: path,
    note: typeof notes[path] === "string" ? notes[path] : "",
    pinned: pinned.has(path),
    configType,
  };
}

function orderedPaths(paths: string[], pinned: string[]): string[] {
  const pathSet = new Set(paths);
  const pinnedOrdered = pinned.filter((path) => pathSet.has(path));
  const pinnedSet = new Set(pinnedOrdered);
  return [...pinnedOrdered, ...paths.filter((path) => !pinnedSet.has(path))];
}

function sanitizeHistoryState(store: Record<string, unknown>) {
  const paths = Array.isArray(store.paths)
    ? [...new Set(store.paths.filter((path): path is string => typeof path === "string" && path.length > 0))]
    : [];
  const pathSet = new Set(paths);
  const rawNotes =
    store.notes && typeof store.notes === "object" && !Array.isArray(store.notes)
      ? (store.notes as Record<string, unknown>)
      : {};
  const notes: Record<string, string> = {};
  for (const [path, note] of Object.entries(rawNotes)) {
    if (pathSet.has(path) && typeof note === "string" && note.trim()) {
      notes[path] = note.trim();
    }
  }
  const pinned = Array.isArray(store.pinned)
    ? [
        ...new Set(
          store.pinned.filter(
            (path): path is string => typeof path === "string" && pathSet.has(path)
          )
        ),
      ]
    : [];
  store.paths = paths;
  store.notes = notes;
  store.pinned = pinned;
}

export const useHistoryStore = defineStore("history", {
  state: () => ({
    paths: [] as string[],
    notes: {} as Record<string, string>,
    pinned: [] as string[],
    keyword: "",
  }),

  getters: {
    filteredItems(state): HistoryPathItem[] {
      const q = state.keyword.trim().toLowerCase();
      const notes = state.notes || {};
      const pinnedList = state.pinned || [];
      const pinned = new Set(pinnedList);
      const items = orderedPaths(state.paths || [], pinnedList).map((path) =>
        toHistoryItem(path, notes, pinned)
      );
      if (!q) {
        return items;
      }
      return items.filter(
        (item) =>
          item.title.toLowerCase().includes(q) ||
          item.path.toLowerCase().includes(q) ||
          item.note.toLowerCase().includes(q)
      );
    },
  },

  actions: {
    addPath(path: string) {
      if (!path) {
        return;
      }
      this.paths = [path, ...this.paths.filter((item) => item !== path)];
    },

    removePath(path: string) {
      this.paths = this.paths.filter((item) => item !== path);
      if (this.notes) {
        delete this.notes[path];
      }
      if (this.pinned) {
        this.pinned = this.pinned.filter((item) => item !== path);
      }
    },

    setNote(path: string, note: string) {
      if (!this.paths.includes(path)) {
        return;
      }
      if (!this.notes) {
        this.notes = {};
      }
      const trimmed = note.trim();
      if (!trimmed) {
        delete this.notes[path];
        return;
      }
      this.notes[path] = trimmed;
    },

    togglePin(path: string) {
      if (!this.paths.includes(path)) {
        return;
      }
      if (!this.pinned) {
        this.pinned = [];
      }
      if (this.pinned.includes(path)) {
        this.pinned = this.pinned.filter((item) => item !== path);
        return;
      }
      this.pinned = [path, ...this.pinned.filter((item) => item !== path)];
    },
  },

  persist: {
    pick: ["paths", "notes", "pinned"],
    afterHydrate(ctx) {
      sanitizeHistoryState(ctx.store as Record<string, unknown>);
    },
  },
});
