import fsSync, {
  lstatSync,
  mkdtempSync,
  mkdirSync,
  promises as fs,
  readFileSync,
  renameSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { memoryProjectFiles, textVersion } from "@/lib/project/files";
import { projectFilesContract } from "@/test/projectFilesContract";
import { nodeProjectFiles } from "./projectFiles";

function seedFolder(seed: Record<string, string>) {
  const root = mkdtempSync(path.join(tmpdir(), "exploreda-"));
  for (const [file, text] of Object.entries(seed)) {
    const target = path.join(root, ...file.split("/"));
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, text);
  }
  return root;
}

describe("memory project files", () => {
  projectFilesContract(async (seed) => memoryProjectFiles(seed));
});

describe("node project files", () => {
  projectFilesContract(async (seed) => nodeProjectFiles(seedFolder(seed)));

  afterEach(() => vi.restoreAllMocks());

  /** Runs `outside` once, just before the adapter puts a file in place. */
  function beforeCommit(outside: () => void) {
    let done = false;
    for (const step of ["rename", "link"] as const) {
      const real = fs[step].bind(fs);
      vi.spyOn(fs, step).mockImplementation(async (from, to) => {
        if (!done && !String(to).endsWith(".tmp")) {
          done = true;
          outside();
        }
        return real(from, to);
      });
    }
    const move = fsSync.renameSync;
    vi.spyOn(fsSync, "renameSync").mockImplementation((from, to) => {
      if (!done) {
        done = true;
        outside();
      }
      move(from, to);
    });
  }

  /** As `sed -i`, git and agents save: a new file renamed over the old. */
  function renameOverNow(root: string) {
    writeFileSync(path.join(root, "swap"), "outside\n");
    renameSync(path.join(root, "swap"), path.join(root, "a.eda"));
  }

  it("keeps another program's rename-over save that lands just before the file is replaced", async () => {
    const root = seedFolder({ "a.eda": "one\n" });
    const files = nodeProjectFiles(root);
    beforeCommit(() => renameOverNow(root));
    await expect(
      files.write("a.eda", "mine\n", textVersion("one\n"))
    ).rejects.toMatchObject({ code: "conflict" });
    expect(readFileSync(path.join(root, "a.eda"), "utf8")).toBe("outside\n");
    expect(await files.list()).toEqual(["a.eda"]);
  });

  it("keeps a save that takes the name while the old file is aside", async () => {
    const root = seedFolder({ "a.eda": "one\n" });
    const files = nodeProjectFiles(root);
    const link = fsSync.linkSync;
    let done = false;
    vi.spyOn(fsSync, "linkSync").mockImplementation((from, to) => {
      if (!done) {
        done = true;
        renameOverNow(root);
      }
      link(from, to);
    });
    await expect(
      files.write("a.eda", "mine\n", textVersion("one\n"))
    ).rejects.toMatchObject({ code: "conflict" });
    expect(readFileSync(path.join(root, "a.eda"), "utf8")).toBe("outside\n");
    expect(await files.list()).toEqual(["a.eda"]);
  });

  it("lets one of two saves made at once from the same text win", async () => {
    const root = seedFolder({ "a.eda": "one\n" });
    const files = nodeProjectFiles(root);
    const results = await Promise.allSettled([
      files.write("a.eda", "two\n", textVersion("one\n")),
      files.write("a.eda", "three\n", textVersion("one\n")),
    ]);
    expect(results.map((result) => result.status).sort()).toEqual([
      "fulfilled",
      "rejected",
    ]);
    const lost = results.find((result) => result.status === "rejected");
    expect(lost).toMatchObject({ reason: { code: "conflict" } });
    // The save that was refused is the one that isn't in the file.
    expect(readFileSync(path.join(root, "a.eda"), "utf8")).toBe(
      results[0]!.status === "fulfilled" ? "two\n" : "three\n"
    );
  });

  it("creates a file for one of two saves made at once of a new file", async () => {
    const root = seedFolder({});
    const files = nodeProjectFiles(root);
    const results = await Promise.allSettled([
      files.write("new.eda", "two\n", textVersion(undefined)),
      files.write("new.eda", "three\n", textVersion(undefined)),
    ]);
    expect(results.map((result) => result.status).sort()).toEqual([
      "fulfilled",
      "rejected",
    ]);
    expect(readFileSync(path.join(root, "new.eda"), "utf8")).toBe(
      results[0]!.status === "fulfilled" ? "two\n" : "three\n"
    );
  });

  it("keeps a file another program creates just before a new file is put in place", async () => {
    const root = seedFolder({});
    const files = nodeProjectFiles(root);
    beforeCommit(() => writeFileSync(path.join(root, "new.eda"), "outside\n"));
    await expect(
      files.write("new.eda", "mine\n", textVersion(undefined))
    ).rejects.toMatchObject({ code: "conflict" });
    expect(readFileSync(path.join(root, "new.eda"), "utf8")).toBe("outside\n");
    expect(await files.list()).toEqual(["new.eda"]);
  });

  it("keeps another program's save in place that lands after the version check", async () => {
    const root = seedFolder({ "a.eda": "one\n" });
    const files = nodeProjectFiles(root);
    // As most editors save: new text into the same file.
    beforeCommit(() => writeFileSync(path.join(root, "a.eda"), "outside\n"));
    await expect(
      files.write("a.eda", "mine\n", textVersion("one\n"))
    ).rejects.toMatchObject({ code: "conflict" });
    expect(readFileSync(path.join(root, "a.eda"), "utf8")).toBe("outside\n");
    expect(await files.list()).toEqual(["a.eda"]);
  });

  it("keeps another program's rename-over save that lands after the file was read for its version", async () => {
    const root = seedFolder({ "a.eda": "one\n" });
    const files = nodeProjectFiles(root);
    const read = fs.readFile.bind(fs) as (
      ...args: unknown[]
    ) => Promise<unknown>;
    let done = false;
    vi.spyOn(fs, "readFile").mockImplementation((async (...args: unknown[]) => {
      const text = await read(...args);
      if (!done && String(args[0]).includes("a.eda")) {
        done = true;
        // As `sed -i`, git and agents save: a new file renamed over it.
        writeFileSync(path.join(root, "swap"), "outside\n");
        renameSync(path.join(root, "swap"), path.join(root, "a.eda"));
      }
      return text;
    }) as never);
    await expect(
      files.write("a.eda", "mine\n", textVersion("one\n"))
    ).rejects.toMatchObject({ code: "conflict" });
    expect(readFileSync(path.join(root, "a.eda"), "utf8")).toBe("outside\n");
    expect(await files.list()).toEqual(["a.eda"]);
  });

  it("saves, and refuses a changed file, where hard links don't work", async () => {
    const root = seedFolder({ "a.eda": "one\n" });
    const files = nodeProjectFiles(root);
    // What Windows reports for a FAT volume; the codes differ by system.
    vi.spyOn(fs, "link").mockRejectedValue(
      Object.assign(new Error("EISDIR"), { code: "EISDIR" })
    );
    await files.write("a.eda", "two\n", textVersion("one\n"));
    await files.write("b.eda", "new\n", textVersion(undefined));
    await expect(
      files.write("b.eda", "other\n", textVersion(undefined))
    ).rejects.toMatchObject({ code: "conflict" });
    await expect(
      files.write("a.eda", "three\n", textVersion("one\n"))
    ).rejects.toMatchObject({ code: "conflict" });
    expect(readFileSync(path.join(root, "a.eda"), "utf8")).toBe("two\n");
    expect(await files.list()).toEqual(["a.eda", "b.eda"]);
  });

  it("keeps another program's save that lands just before the file is removed", async () => {
    // Into the same file, and as a new file renamed over it.
    for (const save of [
      (root: string) => writeFileSync(path.join(root, "a.eda"), "outside\n"),
      renameOverNow,
    ]) {
      for (const hardLinks of [true, false]) {
        const root = seedFolder({ "a.eda": "one\n" });
        const files = nodeProjectFiles(root);
        if (!hardLinks) {
          vi.spyOn(fsSync, "linkSync").mockImplementation(() => {
            throw Object.assign(new Error("EPERM"), { code: "EPERM" });
          });
        }
        beforeCommit(() => save(root));
        await expect(
          files.remove("a.eda", textVersion("one\n"))
        ).rejects.toMatchObject({ code: "conflict" });
        vi.restoreAllMocks();
        expect(readFileSync(path.join(root, "a.eda"), "utf8")).toBe(
          "outside\n"
        );
        expect(await files.list()).toEqual(["a.eda"]);
      }
    }
  });

  it("keeps a new file that takes the name while the old one is removed", async () => {
    const root = seedFolder({ "a.eda": "one\n" });
    const files = nodeProjectFiles(root);
    const read = fsSync.readFileSync;
    vi.spyOn(fsSync, "readFileSync").mockImplementation(((
      ...args: Parameters<typeof read>
    ) => {
      writeFileSync(path.join(root, "a.eda"), "outside\n");
      return read(...args);
    }) as typeof read);
    await files.remove("a.eda", textVersion("one\n"));
    vi.restoreAllMocks();
    expect(readFileSync(path.join(root, "a.eda"), "utf8")).toBe("outside\n");
    expect(await files.list()).toEqual(["a.eda"]);
  });

  it("reads a file outside the folder by absolute path", async () => {
    const outside = seedFolder({ "shared.csv": "id\n1\n" });
    const files = nodeProjectFiles(seedFolder({}));
    expect(await files.read(path.join(outside, "shared.csv"))).toBe("id\n1\n");
  });

  it("refuses a write that a link would carry outside the folder", async () => {
    const outside = seedFolder({});
    const root = seedFolder({});
    symlinkSync(outside, path.join(root, "linked"), "dir");
    const files = nodeProjectFiles(root);
    await expect(
      files.write("linked/escape.eda", "x", textVersion(undefined))
    ).rejects.toMatchObject({
      code: "refused",
    });
  });

  it("saves into the file a link names, only inside the folder", async () => {
    const outside = path.join(seedFolder({ "far.eda": "one\n" }), "far.eda");
    const root = seedFolder({ "deep/real.eda": "one\n" });
    symlinkSync("deep/real.eda", path.join(root, "near.eda"));
    symlinkSync(outside, path.join(root, "far.eda"));
    symlinkSync("nowhere.eda", path.join(root, "gone.eda"));
    const files = nodeProjectFiles(root);
    await files.write("near.eda", "two\n", textVersion("one\n"));
    expect(readFileSync(path.join(root, "deep/real.eda"), "utf8")).toBe(
      "two\n"
    );
    await expect(
      files.write("far.eda", "two\n", textVersion("one\n"))
    ).rejects.toMatchObject({
      code: "refused",
      message:
        "far.eda is a link to a file outside the project folder, so it can't be written.",
    });
    expect(readFileSync(outside, "utf8")).toBe("one\n");
    for (const name of ["near.eda", "far.eda", "gone.eda"]) {
      // The name is taken, so a new file goes to the next one.
      await expect(
        files.write(name, "new\n", textVersion(undefined))
      ).rejects.toMatchObject({ code: "conflict" });
      expect(lstatSync(path.join(root, name)).isSymbolicLink()).toBe(true);
    }
    expect(await files.list()).toEqual(["deep/real.eda"]);
  });

  // Root may write any file.
  it.skipIf(process.getuid?.() === 0)(
    "refuses a save over a read-only file",
    async () => {
      const root = seedFolder({ "a.eda": "one\n" });
      const target = path.join(root, "a.eda");
      await fs.chmod(target, 0o444);
      const files = nodeProjectFiles(root);
      await expect(
        files.write("a.eda", "two\n", textVersion("one\n"))
      ).rejects.toMatchObject({
        code: "refused",
        message: "a.eda is read-only, so it wasn't saved.",
      });
      expect(readFileSync(target, "utf8")).toBe("one\n");
      // Its name is taken, and text it already holds needs no save.
      await expect(
        files.write("a.eda", "two\n", textVersion(undefined))
      ).rejects.toMatchObject({ code: "conflict" });
      await files.write("a.eda", "one\n", textVersion(undefined));
      expect(await files.list()).toEqual(["a.eda"]);
    }
  );

  it.skipIf(process.getuid?.() === 0)(
    "doesn't report a file made writable again after it refused a save",
    async () => {
      const root = seedFolder({ "a.eda": "one\n", "empty.eda": "" });
      const files = nodeProjectFiles(root);
      for (const name of ["a.eda", "empty.eda"]) {
        await fs.chmod(path.join(root, name), 0o444);
        const now = await files.read(name);
        await expect(
          files.write(name, "two\n", textVersion(now))
        ).rejects.toMatchObject({ code: "refused" });
      }
      // The events of making the files are over by now.
      await new Promise((resolve) => setTimeout(resolve, 200));
      const seen: string[] = [];
      const stop = files.watch!((paths) => seen.push(...paths));
      await new Promise((resolve) => setTimeout(resolve, 100));
      await fs.chmod(path.join(root, "a.eda"), 0o644);
      await fs.chmod(path.join(root, "empty.eda"), 0o644);
      writeFileSync(path.join(root, "other.eda"), "theirs\n");
      await vi.waitFor(() => expect(seen).toContain("other.eda"));
      expect(seen).toEqual(["other.eda"]);
      // Removing it is a change, though the text was empty.
      await fs.rm(path.join(root, "empty.eda"));
      await vi.waitFor(() => expect(seen).toContain("empty.eda"));
      stop();
    }
  );

  it("keeps who may read, write and run the file through a save", async () => {
    const root = seedFolder({ "a.eda": "one\n" });
    const target = path.join(root, "a.eda");
    for (const mode of [0o600, 0o666, 0o755]) {
      await fs.chmod(target, mode);
      const files = nodeProjectFiles(root);
      const now = await files.read("a.eda");
      await files.write("a.eda", `${now}more\n`, textVersion(now));
      expect((await fs.stat(target)).mode & 0o777).toBe(mode);
    }
  });

  it("leaves no temporary file behind after a write", async () => {
    const root = seedFolder({});
    const files = nodeProjectFiles(root);
    await files.write("a.eda", "x", textVersion(undefined));
    expect(await files.list()).toEqual(["a.eda"]);
  });

  it("reports an editor's rename-over save, but not its own writes", async () => {
    const root = seedFolder({ "orders.eda": "row a\n" });
    const files = nodeProjectFiles(root);
    const seen: string[] = [];
    const stop = files.watch!((paths) => seen.push(...paths));
    await new Promise((resolve) => setTimeout(resolve, 100));
    await files.write("mine.eda", "row b\n", textVersion(undefined));
    writeFileSync(path.join(root, ".orders.eda.swp"), "row c\n");
    renameSync(
      path.join(root, ".orders.eda.swp"),
      path.join(root, "orders.eda")
    );
    await new Promise((resolve) => setTimeout(resolve, 600));
    stop();
    expect(seen).toContain("orders.eda");
    expect(seen).not.toContain("mine.eda");
  });
});
