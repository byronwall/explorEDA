import { memoryProjectFiles } from "exploreda";
import { describe, expect, it, vi } from "vitest";
import { FolderSaver, type SaveState } from "./saver";

describe("FolderSaver", () => {
  it("writes the last change once, after the pause", async () => {
    vi.useFakeTimers();
    const files = memoryProjectFiles({ "a.eda": "one\n" });
    const states: SaveState["status"][] = [];
    const saver = new FolderSaver(files, (state) => states.push(state.status));
    saver.known("a.eda", "one\n", "one\n");
    saver.queue("a.eda", "two\n");
    saver.queue("a.eda", "three\n");
    await vi.advanceTimersByTimeAsync(1000);
    expect(files.snapshot()["a.eda"]).toBe("three\n");
    expect(states.at(-1)).toBe("saved");
    vi.useRealTimers();
  });

  it("leaves a file alone when its text matches the disk", async () => {
    const write = vi.fn(async () => {});
    const saver = new FolderSaver(
      { ...memoryProjectFiles(), write },
      () => {},
      0
    );
    saver.known("a.eda", "same\n", "same\n");
    saver.queue("a.eda", "same\n");
    await saver.flush();
    expect(write).not.toHaveBeenCalled();
  });

  it("writes a return to the old text queued while a write is under way", async () => {
    const files = memoryProjectFiles({ "a.eda": "one\n" });
    let release = () => {};
    const write = files.write;
    const saver = new FolderSaver(
      {
        ...files,
        write: async (path, text, version) => {
          if (text === "two\n") {
            await new Promise<void>((resolve) => (release = resolve));
          }
          await write(path, text, version);
        },
      },
      () => {},
      0
    );
    saver.known("a.eda", "one\n", "one\n");
    saver.queue("a.eda", "two\n");
    const first = saver.flush();
    await Promise.resolve();
    // An undo puts the file back while "two" is still being written.
    saver.queue("a.eda", "one\n");
    release();
    await first;
    await saver.flush();
    expect(files.snapshot()["a.eda"]).toBe("one\n");
  });

  it("ends on the last change when writes of the same text overlap", async () => {
    const files = memoryProjectFiles({ "a.eda": "A" });
    const gates: (() => void)[] = [];
    const write = files.write;
    const saver = new FolderSaver(
      {
        ...files,
        write: async (path, text, version) => {
          if (text === "B") await new Promise<void>((r) => gates.push(r));
          await write(path, text, version);
        },
      },
      () => {},
      0
    );
    saver.known("a.eda", "A", "A");
    // Undo and Redo back and forth while the first write hangs.
    for (const text of ["B", "A", "B"]) {
      saver.queue("a.eda", text);
      saver.flush();
    }
    while (gates.length < 1) await Promise.resolve();
    gates.shift()!();
    while (gates.length < 1) await new Promise((r) => setTimeout(r, 0));
    saver.queue("a.eda", "A");
    gates.shift()!();
    await saver.flush();
    expect(files.snapshot()["a.eda"]).toBe("A");
  });

  it("reads the folder again when a change is made during the read", async () => {
    const files = memoryProjectFiles({ "a.eda": "A0", "b.eda": "B0" });
    const saver = new FolderSaver(files, () => {});
    saver.known("a.eda", "A0", "A0");
    saver.known("b.eda", "B0", "B0");
    // Another program changed a.eda, so the app reads the folder again.
    files.editOutside("a.eda", "outside");
    saver.cancel("a.eda");
    let reads = 0;
    const read = await saver.reading(async () => {
      reads += 1;
      const seen = files.snapshot();
      // While the first read is under way, the page changes b.eda.
      if (reads === 1) saver.queue("b.eda", "B1");
      return seen;
    });
    // The page starts over from this read, so the change must be in it.
    expect(read).toEqual({ "a.eda": "outside", "b.eda": "B1" });
    expect(reads).toBe(2);
  });

  it("asks for one reload when a file that changed outside is edited during its reload", async () => {
    const files = memoryProjectFiles({ "a.eda": "A0" });
    const saver = new FolderSaver(files, () => {});
    const conflicts: string[] = [];
    saver.onConflict = (path) => conflicts.push(path);
    saver.known("a.eda", "A0", "A0");
    files.editOutside("a.eda", "outside");
    saver.cancel("a.eda");
    await saver.reading(async () => {
      // The page is behind the file, and the read under way will fix that.
      saver.queue("a.eda", "mine");
    });
    expect(conflicts).toEqual([]);
    // No read is under way now, so the edit asks for one.
    saver.queue("a.eda", "mine");
    expect(conflicts).toEqual(["a.eda"]);
    expect(files.snapshot()["a.eda"]).toBe("outside");
  });

  it("writes a change made while an earlier change is written", async () => {
    const files = memoryProjectFiles({ "a.eda": "A0", "b.eda": "B0" });
    let release = () => {};
    const write = files.write;
    const saver = new FolderSaver(
      {
        ...files,
        write: async (path, ...rest) => {
          if (path === "a.eda") {
            await new Promise<void>((resolve) => (release = resolve));
          }
          await write(path, ...rest);
        },
      },
      () => {}
    );
    saver.known("a.eda", "A0", "A0");
    saver.known("b.eda", "B0", "B0");
    saver.queue("a.eda", "A1");
    const flushed = saver.flush();
    await Promise.resolve();
    saver.queue("b.eda", "B1");
    release();
    await flushed;
    expect(files.snapshot()).toEqual({ "a.eda": "A1", "b.eda": "B1" });
  });

  // What the app does when the folder watcher reports an outside edit.
  const reloadAfterOutsideEdit = async (saver: FolderSaver, path: string) => {
    saver.cancel(path);
    await saver.flush();
  };

  it("drops a queued write when its file changes outside", async () => {
    const files = memoryProjectFiles({ p: "P0", "a.eda": "A0" });
    let release = () => {};
    const write = files.write;
    const saver = new FolderSaver(
      {
        ...files,
        write: async (path, ...rest) => {
          if (path === "p") {
            await new Promise<void>((resolve) => (release = resolve));
          }
          await write(path, ...rest);
        },
      },
      () => {},
      0
    );
    saver.known("p", "P0", "P0");
    saver.known("a.eda", "A0", "A0");
    // A slow save holds the queue, and an Undo of the analysis waits in it.
    saver.queue("p", "P1");
    saver.queue("a.eda", "undo");
    const first = saver.flush();
    await Promise.resolve();
    files.editOutside("a.eda", "outside");
    const reload = reloadAfterOutsideEdit(saver, "a.eda");
    release();
    await Promise.all([first, reload]);
    expect(files.snapshot()).toEqual({ p: "P1", "a.eda": "outside" });
  });

  it("keeps an outside edit that lands while a write is at the file", async () => {
    const files = memoryProjectFiles({ "a.eda": "A0" });
    let release = () => {};
    const write = files.write;
    const states: SaveState["status"][] = [];
    const saver = new FolderSaver(
      {
        ...files,
        // The request is on its way when the other program saves.
        write: async (...args) => {
          await new Promise<void>((resolve) => (release = resolve));
          await write(...args);
        },
      },
      (state) => states.push(state.status),
      0
    );
    const conflicts: string[] = [];
    saver.onConflict = (path) => conflicts.push(path);
    saver.known("a.eda", "A0", "A0");
    saver.queue("a.eda", "mine");
    const flushed = saver.flush();
    await Promise.resolve();
    files.editOutside("a.eda", "outside");
    release();
    await flushed;
    expect(files.snapshot()["a.eda"]).toBe("outside");
    // The page is behind the file: the app reads the folder again.
    expect(conflicts).toEqual(["a.eda"]);
    expect(states.at(-1)).toBe("saved");
    // Until it has, a later edit to the file can't write over it either.
    saver.queue("a.eda", "mine again");
    await saver.flush();
    expect(files.snapshot()["a.eda"]).toBe("outside");
  });

  it("removes a file only while it holds the text the page knows", async () => {
    const files = memoryProjectFiles({ "a.eda": "A0", "b.eda": "B0" });
    const saver = new FolderSaver(files, () => {}, 0);
    saver.known("a.eda", "A0", "A0");
    saver.known("b.eda", "B0", "B0");
    // Another program's save, which the watcher hasn't reported yet, or has.
    files.editOutside("a.eda", "outside");
    await expect(saver.remove("a.eda")).rejects.toMatchObject({
      code: "conflict",
    });
    await expect(saver.remove("a.eda")).rejects.toMatchObject({
      code: "conflict",
    });
    // The page's own save is no conflict.
    saver.queue("b.eda", "B1");
    await saver.flush();
    await saver.remove("b.eda");
    expect(files.snapshot()).toEqual({ "a.eda": "outside" });
  });

  it("reports a refused save with its file", async () => {
    const files = memoryProjectFiles({}, { refuse: () => true });
    let last: SaveState | undefined;
    const saver = new FolderSaver(files, (state) => (last = state), 0);
    saver.queue("a.eda", "x\n");
    await saver.flush().catch(() => {});
    expect(last).toMatchObject({ status: "failed", path: "a.eda" });
  });

  it("writes in queue order, one file at a time", async () => {
    const order: string[] = [];
    let open = 0;
    const write = vi.fn(async (path: string) => {
      open += 1;
      expect(open).toBe(1);
      await new Promise((resolve) => setTimeout(resolve, path === "p" ? 5 : 0));
      order.push(path);
      open -= 1;
    });
    const saver = new FolderSaver(
      { ...memoryProjectFiles(), write },
      () => {},
      0
    );
    saver.queue("p", "project\n");
    saver.queue("a.eda", "analysis\n");
    await saver.flush();
    expect(order).toEqual(["p", "a.eda"]);
  });

  it("rejects a flush that couldn't write, and keeps the change to retry", async () => {
    let refuse = true;
    const files = memoryProjectFiles({}, { refuse: () => refuse });
    const saver = new FolderSaver(files, () => {}, 0);
    saver.queue("a.eda", "x\n");
    await expect(saver.flush()).rejects.toThrow("a.eda");
    refuse = false;
    await saver.flush();
    expect(files.snapshot()["a.eda"]).toBe("x\n");
  });

  it("has nothing left to save after an undo of a refused save", async () => {
    const files = memoryProjectFiles(
      { "a.eda": "A0", "b.eda": "B0" },
      { refuse: () => true }
    );
    const states: SaveState[] = [];
    const saver = new FolderSaver(files, (state) => states.push(state), 0);
    saver.known("a.eda", "A0", "A0");
    saver.known("b.eda", "B0", "B0");
    saver.queue("a.eda", "A1");
    saver.queue("b.eda", "B1");
    await expect(saver.flush()).rejects.toThrow("a.eda");
    // The other file's change still waits.
    saver.queue("a.eda", "A0");
    await expect(saver.flush()).rejects.toThrow("b.eda");
    expect(states.at(-1)).toMatchObject({ status: "failed", path: "b.eda" });
    saver.queue("b.eda", "B0");
    await saver.flush();
    expect(states.at(-1)).toEqual({ status: "saved" });

    // Nor after another program's text takes the edit's place.
    saver.queue("a.eda", "A2");
    await expect(saver.flush()).rejects.toThrow("a.eda");
    saver.cancel("a.eda");
    expect(states.at(-1)).toEqual({ status: "saved" });
  });

  it("knows its own save when the answer to it was lost", async () => {
    const files = memoryProjectFiles({ "a.eda": "A0", "b.eda": "B0" });
    let lose = true;
    let offline = false;
    const saver = new FolderSaver(
      {
        ...files,
        read: async (path) => {
          if (offline) throw new TypeError("Failed to fetch");
          return files.read(path);
        },
        write: async (...args) => {
          await files.write(...args);
          if (lose) throw new TypeError("Failed to fetch");
        },
      },
      () => {},
      0
    );
    const conflicts: string[] = [];
    saver.onConflict = (path) => conflicts.push(path);
    saver.known("a.eda", "A0", "A0");
    saver.known("b.eda", "B0", "B0");
    saver.queue("a.eda", "A1");
    await expect(saver.flush()).rejects.toThrow("a.eda");
    expect(await saver.changedOutside()).toEqual([]);
    lose = false;
    // The undo must reach the file, which holds the change.
    saver.queue("a.eda", "A0");
    await saver.flush();
    expect(files.snapshot()["a.eda"]).toBe("A0");
    expect(conflicts).toEqual([]);

    files.editOutside("a.eda", "outside");
    files.editOutside("b.eda", undefined);
    expect(await saver.changedOutside()).toEqual(["a.eda", "b.eda"]);
    // A file that can't be read isn't a removed one.
    offline = true;
    expect(await saver.changedOutside()).toEqual([]);
  });

  it("never writes when it is read-only", async () => {
    const write = vi.fn(async () => {});
    const states: SaveState["status"][] = [];
    const saver = new FolderSaver(
      { ...memoryProjectFiles(), write },
      (state) => states.push(state.status),
      0,
      true
    );
    saver.known("a.eda", "one\n", "one\n");
    saver.queue("a.eda", "two\n");
    await saver.flush();
    expect(write).not.toHaveBeenCalled();
    expect(states).toEqual([]);
  });

  // The page knows a file in the form it writes, which drops comments and
  // spacing a person added by hand. The file's own text decides a conflict.
  it("saves an edit to a file written by hand, and to a missing file", async () => {
    const files = memoryProjectFiles({ "a.eda": "# note\nA0\n" });
    const conflicts: string[] = [];
    const saver = new FolderSaver(files, () => {}, 0);
    saver.onConflict = (path) => conflicts.push(path);
    saver.known("a.eda", "A0\n", "# note\nA0\n");
    saver.known("p.eda", "", undefined);
    saver.queue("a.eda", "A1\n");
    saver.queue("p.eda", "P1\n");
    await saver.flush();
    expect(conflicts).toEqual([]);
    expect(files.snapshot()["a.eda"]).toBe("A1\n");
    expect(files.snapshot()["p.eda"]).toBe("P1\n");
  });
});
