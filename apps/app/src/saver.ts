import {
  textVersion,
  type ProjectFileError,
  type ProjectFiles,
} from "exploreda";

/** A file couldn't be written; its change is kept to try again. */
export class SaveFailed extends Error {}

export type SaveState =
  | { status: "saved" }
  | { status: "saving" }
  | { status: "failed"; path: string; message: string };

/**
 * Writes changed files a moment after the last edit. A file whose text
 * matches what is on disk isn't written, so opening a project, or undoing
 * back to the saved state, leaves the folder alone. A read-only saver,
 * for someone who may only view the project, never writes.
 *
 * Writes run one at a time, in the order files were queued, so a project
 * file queued before an analysis that reads it is on disk first. A write
 * that fails keeps its text, and the next flush tries it again.
 *
 * Another program's edit to a file wins over the page's. Each write names
 * the text the page last knew the file to hold, and the file adapter
 * refuses it when the file holds something else. The saver then drops the
 * page's change and asks for the folder to be read again (`onConflict`).
 */
export class FolderSaver {
  private readonly onDisk = new Map<string, string>();
  /** Each file's own text, whose version a write names. */
  private readonly texts = new Map<string, string | undefined>();
  private readonly pending = new Map<
    string,
    { text: string; timer?: ReturnType<typeof setTimeout> }
  >();
  /** The last write sent to each file that hasn't finished. */
  private readonly inFlight = new Map<string, { id: number; text: string }>();
  private writes = 0;
  /** Each cancelled file's newest write at that time; it and older ones are void. */
  private readonly dropped = new Map<string, number>();
  /** Files that changed on disk since the page read them. */
  private readonly stale = new Set<string>();
  /**
   * Called when a file changed on disk under a change the page made. The
   * change is dropped; the host reads the folder again.
   */
  onConflict?: (path: string) => void;
  /** Counts the changes taken for writing. */
  private edits = 0;
  /** How many `reading` calls are under way. */
  private reads = 0;
  private chain: Promise<void> = Promise.resolve();
  private writing = 0;
  private failure?: { path: string; message: string };

  constructor(
    private readonly files: ProjectFiles,
    private readonly onState: (state: SaveState) => void,
    private readonly delay = 1000,
    private readonly readOnly = false
  ) {}

  /**
   * Records what a file holds: `text` in the form a save would write it,
   * and `disk`, the file's own text (undefined when it doesn't exist).
   * They differ when a person wrote the file by hand.
   */
  known(path: string, text: string, disk: string | undefined) {
    this.onDisk.set(path, text);
    this.texts.set(path, disk);
    this.stale.delete(path);
  }

  /**
   * Reads the folder with every change the page has made in it. It writes
   * what waits, then reads. A change made meanwhile is written and the
   * folder is read again, so a page that starts over from the result loses
   * none. Rejects with `SaveFailed` when a file couldn't be written.
   */
  async reading<T>(read: () => Promise<T>): Promise<T> {
    this.reads += 1;
    try {
      for (;;) {
        await this.flush();
        const seen = this.edits;
        const result = await read();
        if (this.edits === seen && !this.pending.size && !this.writing) {
          return result;
        }
      }
    } finally {
      this.reads -= 1;
    }
  }

  queue(path: string, text: string) {
    if (this.readOnly) {
      return;
    }
    // The page shows this file as it was before it changed on disk, so an
    // edit to it has nothing current to save over. A read under way will
    // show the file as it is; asking for another would drop later edits.
    if (this.stale.has(path)) {
      if (!this.reads) {
        this.onConflict?.(path);
      }
      return;
    }
    const waiting = this.pending.get(path);
    if (waiting) {
      clearTimeout(waiting.timer);
      this.pending.delete(path);
    }
    // Text a write under way is about to put there counts as on disk.
    const latest = this.inFlight.has(path)
      ? this.inFlight.get(path)!.text
      : this.onDisk.get(path);
    if (latest === text) {
      this.settle();
      return;
    }
    this.edits += 1;
    this.onState({ status: "saving" });
    this.pending.set(path, {
      text,
      timer: setTimeout(() => void this.start([path]), this.delay),
    });
  }

  /**
   * Drops a file's unsaved change, as when the file changed on disk: the
   * change still waiting, and every write of it in the queue. A write
   * already at the file adapter is refused there unless it got in first.
   * Later changes to the file are ignored until `known` gives its new text.
   */
  cancel(path: string) {
    const waiting = this.pending.get(path);
    if (waiting) {
      clearTimeout(waiting.timer);
      this.pending.delete(path);
    }
    this.dropped.set(path, this.writes);
    this.inFlight.delete(path);
    this.stale.add(path);
    this.onDisk.delete(path);
    this.texts.delete(path);
    if (this.failure?.path === path) {
      this.failure = undefined;
    }
    this.settle();
  }

  /**
   * Removes a file with its unsaved change, only while it still holds the
   * text the page last knew. A file the page doesn't know as it is now, as
   * one that changed outside, is refused.
   */
  async remove(path: string) {
    const version = this.knownVersion(path);
    this.cancel(path);
    await this.files.remove(path, version);
  }

  /**
   * The file's own text as the page last read or saved it. Undefined when
   * there is no file, or when it changed outside since.
   */
  knownText(path: string) {
    return this.texts.get(path);
  }

  private knownVersion(path: string) {
    return textVersion(this.knownText(path));
  }

  /**
   * Writes every waiting change now, after any write already under way,
   * with the changes made while it writes. Rejects when a file couldn't be
   * written; its change stays waiting.
   */
  async flush() {
    do {
      this.start([...this.pending.keys()]);
      await this.chain;
      if (this.failure) {
        throw new SaveFailed(
          `Couldn't save ${this.failure.path}: ${this.failure.message}`
        );
      }
    } while (this.pending.size || this.writing);
  }

  /** Adds the waiting changes to these files to the write queue. */
  private start(paths: string[]) {
    for (const path of paths) {
      const waiting = this.pending.get(path);
      if (!waiting) {
        continue;
      }
      clearTimeout(waiting.timer);
      this.pending.delete(path);
      this.writing += 1;
      const id = ++this.writes;
      this.inFlight.set(path, { id, text: waiting.text });
      this.chain = this.chain.then(() => this.write(path, waiting.text, id));
    }
  }

  private async write(path: string, text: string, id: number) {
    const latest = () => this.inFlight.get(path)?.id === id;
    // Cancelled since it was queued: the file belongs to whoever changed it.
    const dropped = () => id <= (this.dropped.get(path) ?? 0);
    try {
      if (dropped()) {
        return;
      }
      await this.files.write(path, text, this.knownVersion(path));
      if (dropped()) {
        return;
      }
      this.onDisk.set(path, text);
      this.texts.set(path, text);
      if (this.failure?.path === path) {
        this.failure = undefined;
      }
    } catch (error) {
      if (dropped()) {
        return;
      }
      if ((error as Partial<ProjectFileError>).code === "conflict") {
        this.cancel(path);
        this.onConflict?.(path);
        return;
      }
      const message = error instanceof Error ? error.message : String(error);
      this.failure = { path, message };
      // A newer edit to the file replaces this text; otherwise keep it.
      if (!this.pending.has(path) && latest()) {
        this.pending.set(path, { text });
      }
    } finally {
      if (latest()) this.inFlight.delete(path);
      this.writing -= 1;
      this.settle();
    }
  }

  private settle() {
    if (this.failure) {
      this.onState({ status: "failed", ...this.failure });
    } else if (!this.pending.size && !this.writing) {
      this.onState({ status: "saved" });
    }
  }
}
