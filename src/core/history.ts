/**
 * Undo/redo over immutable snapshots.
 *
 * Because the project document is immutable with structural sharing, a snapshot costs
 * only the objects that changed — no deep cloning, and runtime media never enters history.
 */
export interface HistoryEntry<T, M = unknown> {
  state: T;
  label: string;
  /** Arbitrary metadata restored alongside the state (e.g. selection). */
  meta?: M;
}

export class History<T, M = unknown> {
  private past: HistoryEntry<T, M>[] = [];
  private future: HistoryEntry<T, M>[] = [];

  constructor(private readonly limit = 200) {}

  get canUndo(): boolean {
    return this.past.length > 0;
  }
  get canRedo(): boolean {
    return this.future.length > 0;
  }
  get undoLabel(): string | null {
    return this.past.at(-1)?.label ?? null;
  }
  get redoLabel(): string | null {
    return this.future.at(-1)?.label ?? null;
  }

  /** Record `previous` as an undo point before a change labelled `label`. */
  push(previous: T, label: string, meta?: M): void {
    this.past.push({ state: previous, label, meta });
    if (this.past.length > this.limit) this.past.shift();
    this.future = [];
  }

  /** Returns the state to restore, or null. `current` becomes the redo point. */
  undo(current: T, currentMeta?: M): HistoryEntry<T, M> | null {
    const e = this.past.pop();
    if (!e) return null;
    this.future.push({ state: current, label: e.label, meta: currentMeta });
    return e;
  }

  redo(current: T, currentMeta?: M): HistoryEntry<T, M> | null {
    const e = this.future.pop();
    if (!e) return null;
    this.past.push({ state: current, label: e.label, meta: currentMeta });
    return e;
  }

  clear(): void {
    this.past = [];
    this.future = [];
  }
}
