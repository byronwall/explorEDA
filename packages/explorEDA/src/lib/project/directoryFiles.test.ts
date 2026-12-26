import { describe, expect, it, vi } from "vitest";
import { projectFilesContract } from "@/test/projectFilesContract";
import { textVersion } from "./files";
import {
  directoryProjectFiles,
  type DirectoryHandleLike,
  type FileHandleLike,
} from "./directoryFiles";

let clock = 1;

function notFound(name: string) {
  const error = new Error(`${name} not found`);
  error.name = "NotFoundError";
  return error;
}

/** A folder in memory that behaves like a FileSystemDirectoryHandle. */
function fakeDirectory(name = "root"): DirectoryHandleLike & {
  touch(path: string, text: string): void;
} {
  const children = new Map<string, DirectoryHandleLike | FileHandleLike>();
  const directory = {
    kind: "directory" as const,
    name,
    async *entries() {
      for (const entry of children) {
        yield entry;
      }
    },
    async getDirectoryHandle(child: string, options?: { create?: boolean }) {
      const found = children.get(child);
      if (found?.kind === "directory") {
        return found;
      }
      if (found || !options?.create) {
        throw notFound(child);
      }
      const created = fakeDirectory(child);
      children.set(child, created);
      return created;
    },
    async getFileHandle(child: string, options?: { create?: boolean }) {
      const found = children.get(child);
      if (found?.kind === "file") {
        return found;
      }
      if (found || !options?.create) {
        throw notFound(child);
      }
      let text = "";
      let lastModified = clock++;
      const file: FileHandleLike = {
        kind: "file",
        name: child,
        async getFile() {
          return { text: async () => text, lastModified };
        },
        async createWritable() {
          let pending = "";
          return {
            write: async (data: string) => {
              pending += data;
            },
            close: async () => {
              text = pending;
              lastModified = clock++;
            },
            abort: async () => {},
          };
        },
      };
      children.set(child, file);
      return file;
    },
    async removeEntry(child: string) {
      if (!children.delete(child)) {
        throw notFound(child);
      }
    },
    touch(path: string, text: string) {
      void (async () => {
        const names = path.split("/");
        let folder: DirectoryHandleLike = directory;
        for (const part of names.slice(0, -1)) {
          folder = await folder.getDirectoryHandle(part, { create: true });
        }
        const handle = await folder.getFileHandle(names.at(-1)!, {
          create: true,
        });
        const writable = await handle.createWritable();
        await writable.write(text);
        await writable.close();
      })();
    },
  };
  return directory;
}

async function seeded(seed: Record<string, string>) {
  const root = fakeDirectory();
  const files = directoryProjectFiles(root);
  for (const [path, text] of Object.entries(seed)) {
    // Seed through the fake so skipped folders exist too.
    root.touch(path, text);
  }
  await new Promise((resolve) => setTimeout(resolve, 0));
  return files;
}

describe("folder opened in the browser", () => {
  projectFilesContract(seeded);

  it("can't read outside the opened folder", async () => {
    const files = await seeded({});
    await expect(files.read("/etc/hosts")).rejects.toMatchObject({
      code: "missing",
    });
  });

  it("lets one of two tabs create a new file", async () => {
    // The browser's lock, shared by every tab of the site.
    const queues = new Map<string, Promise<unknown>>();
    vi.stubGlobal("navigator", {
      locks: {
        request: (name: string, run: () => Promise<unknown>) => {
          const next = (queues.get(name) ?? Promise.resolve()).then(run);
          queues.set(
            name,
            next.catch(() => {})
          );
          return next;
        },
      },
    });
    const root = fakeDirectory();
    const saves = ["one\n", "two\n"].map((text) =>
      directoryProjectFiles(root).write("new.eda", text, textVersion(undefined))
    );
    const results = await Promise.allSettled(saves);
    vi.unstubAllGlobals();
    expect(results).toMatchObject([
      { status: "fulfilled" },
      { status: "rejected", reason: { code: "conflict" } },
    ]);
    expect(await directoryProjectFiles(root).read("new.eda")).toBe("one\n");
  });

  it("keeps another program's save that lands while the page writes", async () => {
    // Another program saves, makes or removes the file mid-write.
    for (const [before, during] of [
      ["one\n", "outside\n"],
      [undefined, "outside\n"],
      ["one\n", undefined],
    ] as const) {
      const root = fakeDirectory();
      if (before) root.touch("a.eda", before);
      await new Promise((resolve) => setTimeout(resolve, 0));
      const get = root.getFileHandle;
      const racing: DirectoryHandleLike = {
        ...root,
        getFileHandle: async (name, options) => {
          const handle = await get(name, options);
          return {
            ...handle,
            createWritable: async () => {
              const writable = await handle.createWritable();
              return {
                ...writable,
                write: async (text) => {
                  await writable.write(text);
                  if (during) root.touch(name, during);
                  else await root.removeEntry(name);
                  await new Promise((resolve) => setTimeout(resolve, 0));
                },
              };
            },
          };
        },
      };
      await expect(
        directoryProjectFiles(racing).write(
          "a.eda",
          "mine\n",
          textVersion(before)
        )
      ).rejects.toMatchObject({ code: "conflict" });
      const files = directoryProjectFiles(root);
      expect(await files.list()).toEqual(during ? ["a.eda"] : []);
      if (during) expect(await files.read("a.eda")).toBe(during);
    }
  });

  it("reports files another program changed, but not its own writes", async () => {
    vi.useFakeTimers();
    const root = fakeDirectory();
    root.touch("orders.eda", "row a\n");
    await vi.advanceTimersByTimeAsync(0);
    const files = directoryProjectFiles(root, { pollMs: 100 });
    const seen: string[][] = [];
    const stop = files.watch!((paths) => seen.push(paths));
    await vi.advanceTimersByTimeAsync(10);
    await files.write("mine.eda", "row b\n", textVersion(undefined));
    root.touch("orders.eda", "row c\n");
    await vi.advanceTimersByTimeAsync(150);
    stop();
    vi.useRealTimers();
    expect(seen).toEqual([["orders.eda"]]);
  });
});
