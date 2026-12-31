import { loadGame, OutdatedError, type SaveFile } from '@hex/sim';

/** What the Save button writes. Auto-save never touches it. */
export const SAVE_KEY = 'hex-tycoon.save';
export const AUTO_KEY = 'hex-tycoon.auto';
/** The last auto-save that could not be read or go on, kept so that nothing is lost for good. */
export const BROKEN_KEY = 'hex-tycoon.auto-unreadable';

/** Names the tab that saves: the one opened last. */
export const TAB_KEY = 'hex-tycoon.tab';

export const AUTO_SAVE_MS = 30_000;

/** The part of `localStorage` this needs. Every call may throw, for example in private windows. */
export type Store = Pick<Storage, 'getItem' | 'setItem'>;

export interface Restored {
  /** Null starts a new game. */
  readonly save: SaveFile | null;
  /** Something the player should know. */
  readonly problem?: string;
}

/** The game to go on with: the auto-save, else what the Save button wrote. */
export function restore(store: Store): Restored {
  let problem: string | undefined;
  for (const key of [AUTO_KEY, SAVE_KEY]) {
    let json: string | null;
    try {
      json = store.getItem(key);
    } catch {
      return { save: null };
    }
    if (json === null) continue;
    try {
      return { save: loadGame(json), ...(problem ? { problem } : {}) };
    } catch (error) {
      problem = error instanceof OutdatedError ? `${error.message}. This is a new one` : 'The last game could not be read';
      if (key !== AUTO_KEY) continue;
      try {
        // The next auto-save overwrites it, and a newer build may still be able to read it.
        store.setItem(BROKEN_KEY, json);
      } catch {
        // Nothing more can be done with a full storage.
      }
    }
  }
  return { save: null, ...(problem ? { problem } : {}) };
}

export interface AutoSave {
  /** Makes this tab the one that saves. */
  takeOver(): void;
  /** Writes the game now, unless another tab has taken over since. */
  save(): void;
  hasYielded(): boolean;
}

/**
 * `tab` names this tab. `read` gives the game as text. `notify` hears about a failure once, until
 * saving works again.
 */
export function createAutoSave(
  store: Store, tab: string, read: () => string, notify: (text: string) => void,
): AutoSave {
  let failed = false;
  const write = (key: string, value: () => string) => {
    try {
      store.setItem(key, value());
      failed = false;
    } catch {
      if (!failed) notify('Auto-save does not work: browser storage is full or blocked');
      failed = true;
    }
  };
  const hasYielded = () => {
    try {
      return (store.getItem(TAB_KEY) ?? tab) !== tab;
    } catch {
      return false;
    }
  };
  return {
    takeOver: () => write(TAB_KEY, () => tab),
    save() {
      if (!hasYielded()) write(AUTO_KEY, read);
    },
    hasYielded,
  };
}

const OTHER_TAB = 'The game is open in another tab. This one no longer saves itself';

/** Saves at a fixed rate while the page is visible, and whenever it is left. */
export function startAutoSave(autoSave: AutoSave, notify: (text: string) => void): void {
  autoSave.takeOver();
  autoSave.save();
  setInterval(() => {
    if (!document.hidden) autoSave.save();
  }, AUTO_SAVE_MS);
  const warn = () => {
    if (autoSave.hasYielded()) notify(OTHER_TAB);
  };
  // Phones often close a page in the background without any further event.
  document.addEventListener('visibilitychange', () => (document.hidden ? autoSave.save() : warn()));
  addEventListener('pagehide', () => autoSave.save());
  // Other tabs hear about it, the one that writes does not.
  addEventListener('storage', ({ key }) => {
    if (key === TAB_KEY) warn();
  });
}
