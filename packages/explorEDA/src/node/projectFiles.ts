/**
 * Project files on disk, for the command line and the local server. Reads
 * may name a file outside the folder by absolute path; writes stay inside
 * it, after symbolic links are resolved.
 */
import { createHash } from "node:crypto";
import fsSync, { watch as watchFolder, promises as fs } from "node:fs";
import path from "node:path";
import {
  isAbsolutePath,
  normalizeProjectPath,
  ProjectFileError,
  SERVER_FILE,
  SKIPPED_FOLDERS,
  checkVersion,
  conflictError,
  type ProjectFiles,
} from "../lib/project/files";

export interface NodeProjectFiles extends ProjectFiles {
  root: string;
  /** The absolute path a project path names, if it stays in the folder. */
  resolve(projectPath: string): string | undefined;
}

/** How long to gather file events before reporting them together. */
const SETTLE_MS = 120;

/** A file's text in brief: "" when there is no file. */
const hash = (text: string | undefined) =>
  text === undefined ? "" : createHash("sha1").update(text).digest("hex");

/**
 * Runs writes and removals one at a time, for every folder this process
 * serves, so one save's version check and its commit never straddle
 * another's.
 */
let lastWrite: Promise<unknown> = Promise.resolve();
function inTurn<T>(run: () => Promise<T>): Promise<T> {
  const next = lastWrite.then(run);
  lastWrite = next.catch(() => {});
  return next;
}

const errorCode = (error: unknown) => (error as NodeJS.ErrnoException).code;
const orMissing = (error: unknown) => {
  if (errorCode(error) === "ENOENT") return undefined;
  throw error;
};

/**
 * Puts `temporary` at `target` only while the file still holds the text
 * `ifVersion` names. Saves through this process run one at a time, so they
 * can't cross. Node has no call that replaces a file only if it is
 * unchanged, so for another program's save this does the most it can:
 *
 * - A new file is made with a hard link, which fails if the name is taken.
 *   A file another program just made there is never replaced.
 * - An existing file gets a second name that keeps it as it was read. The
 *   file is then moved aside, whichever file has the name by now, and the
 *   new one is linked in, which fails if the name was taken meanwhile. A
 *   file another program renamed into place, before or after the move, is
 *   put back or left alone.
 * - A save that another program wrote into the old file meanwhile is found
 *   under the second name and put back.
 *
 * The move and the link are synchronous, so this process never reads the
 * folder between them. Another program can find the name missing for that
 * moment, and a crash in it leaves the old text beside the name in a `.tmp`
 * file.
 *
 * What is left: a program that keeps the file open and writes into it after
 * this returns writes into the old file, as with any save by rename. Where
 * hard links don't work, as on FAT, a save another program renames into
 * place between the last look and the rename is replaced.
 */
async function commitIfUnchanged(
  projectPath: string,
  temporary: string,
  target: string,
  text: string,
  ifVersion: string,
  onCommit: () => void
) {
  const conflict = () => conflictError(projectPath, text);
  const before = await fs.lstat(target).catch(orMissing);
  if (!before) {
    checkVersion(projectPath, undefined, text, ifVersion);
    onCommit();
    try {
      await fs.link(temporary, target).catch((error) => {
        if (errorCode(error) === "EEXIST") throw error;
        // No hard links here, as on FAT: make the file directly. That
        // also fails when the name is taken.
        return fs.writeFile(target, text, { encoding: "utf8", flag: "wx" });
      });
    } catch (error) {
      if (errorCode(error) === "EEXIST") throw conflict();
      throw error;
    }
    return;
  }
  const kept = `${temporary.slice(0, -".tmp".length)}.kept.tmp`;
  const pinned = await fs.link(target, kept).then(
    () => true,
    (error) => {
      if (errorCode(error) === "ENOENT") throw conflict();
      // No hard links here, as on FAT: the look before the rename is all.
      return false;
    }
  );
  try {
    const current = await fs
      .readFile(pinned ? kept : target, "utf8")
      .catch(orMissing);
    checkVersion(projectPath, current, text, ifVersion);
    const now = await fs.lstat(target).catch(orMissing);
    if (
      !now ||
      now.ino !== before.ino ||
      now.dev !== before.dev ||
      now.mtimeMs !== before.mtimeMs ||
      now.size !== before.size
    ) {
      throw conflict();
    }
    onCommit();
    if (pinned) {
      if (!swapFile(temporary, target, before)) throw conflict();
    } else {
      await fs.rename(temporary, target);
    }
    if (pinned && (await fs.readFile(kept, "utf8")) !== current) {
      // Another program wrote into the old file: its save goes back.
      await fs.rename(kept, target);
      throw conflict();
    }
  } finally {
    await fs.rm(kept, { force: true });
  }
}

/**
 * Puts `temporary` at `target` in place of the file `expected` describes.
 * Returns false, with the other file at `target`, when another program put
 * one there or removed it.
 */
function swapFile(
  temporary: string,
  target: string,
  expected: { ino: number; dev: number }
) {
  const aside = `${temporary.slice(0, -".tmp".length)}.aside.tmp`;
  /** Links `from` in as the file, unless the name is taken. */
  const claim = (from: string) => {
    try {
      fsSync.linkSync(from, target);
      return true;
    } catch (error) {
      if (errorCode(error) === "EEXIST") return false;
      throw error;
    }
  };
  try {
    fsSync.renameSync(target, aside);
  } catch (error) {
    if (errorCode(error) === "ENOENT") return false;
    throw error;
  }
  let claimed = false;
  try {
    const moved = fsSync.lstatSync(aside);
    if (moved.ino === expected.ino && moved.dev === expected.dev) {
      claimed = claim(temporary);
      return claimed;
    }
    return false;
  } finally {
    // The file that was there goes back, unless a newer one took its name.
    if (!claimed) claim(aside);
    fsSync.rmSync(aside, { force: true });
  }
}

/**
 * Removes the file at `target` only while it holds the text `ifVersion`
 * names. The file is moved aside and read there, so the text that is checked
 * is the text that goes, and a file another program puts at the name
 * meanwhile stays. Text the caller didn't read goes back, unless a newer
 * file took its name. As with a save, a program that keeps the file open and
 * writes into it later writes into the removed file.
 */
async function removeIfUnchanged(
  projectPath: string,
  target: string,
  ifVersion: string,
  onRemove: () => void
) {
  // A changed file is refused here without its name ever going missing.
  const current = await fs.readFile(target, "utf8").catch(orMissing);
  checkVersion(projectPath, current, undefined, ifVersion);
  onRemove();
  const aside = `${target}.${process.pid}.${Date.now()}.aside.tmp`;
  try {
    fsSync.renameSync(target, aside);
  } catch (error) {
    if (errorCode(error) === "ENOENT") return;
    throw error;
  }
  try {
    const moved = fsSync.readFileSync(aside, "utf8");
    checkVersion(projectPath, moved, undefined, ifVersion);
  } catch (error) {
    putBack(aside, target);
    throw error;
  }
  fsSync.rmSync(aside);
}

/** Gives a file moved aside its name again, unless a newer file has it. */
function putBack(aside: string, target: string) {
  try {
    fsSync.linkSync(aside, target);
  } catch (error) {
    if (errorCode(error) !== "EEXIST") {
      // No hard links here, as on FAT. A copy also fails on a taken name.
      try {
        fsSync.copyFileSync(aside, target, fsSync.constants.COPYFILE_EXCL);
      } catch (failed) {
        if (errorCode(failed) !== "EEXIST") throw failed;
      }
    }
  }
  fsSync.rmSync(aside);
}

export function nodeProjectFiles(folder: string): NodeProjectFiles {
  const root = path.resolve(folder);
  /** Text this adapter wrote, by path, so its own writes aren't reported. */
  const written = new Map<string, string>();
  const resolve = (projectPath: string) => {
    if (isAbsolutePath(projectPath)) {
      return undefined;
    }
    const normalized = normalizeProjectPath(projectPath);
    return normalized ? path.join(root, ...normalized.split("/")) : undefined;
  };
  const readable = (projectPath: string) =>
    isAbsolutePath(projectPath)
      ? path.resolve(projectPath)
      : resolve(projectPath);

  /** Whether a path with no links left in it is inside the folder. */
  const isInside = async (real: string) => {
    const relative = path.relative(await fs.realpath(root), real);
    return !relative.startsWith("..") && !path.isAbsolute(relative);
  };

  /** The absolute path to write, or a refusal when it leaves the folder. */
  const writable = async (projectPath: string) => {
    const target = resolve(projectPath);
    if (target) {
      // A link inside the folder must not lead a write outside it.
      let existing = path.dirname(target);
      while (!(await exists(existing))) {
        existing = path.dirname(existing);
      }
      if (await isInside(await fs.realpath(existing))) {
        return target;
      }
    }
    throw new ProjectFileError(
      "refused",
      projectPath,
      `${projectPath} is outside the project folder, so it can't be written.`
    );
  };

  /**
   * The file a save to `target` replaces: the one a link names, so the link
   * stays. `refusal` says why that file can't be replaced.
   */
  const replaced = async (projectPath: string, target: string) => {
    let file = target;
    const named = await fs.lstat(target).catch(orMissing);
    if (named?.isSymbolicLink()) {
      const real = await fs.realpath(target).catch(orMissing);
      // A link to a file that isn't there. The name is taken all the same.
      if (!real) throw conflictError(projectPath, "");
      if (!(await isInside(real))) {
        return {
          file: real,
          refusal: `${projectPath} is a link to a file outside the project folder, so it can't be written.`,
        };
      }
      file = real;
    }
    // A save puts a new file in the old one's place, which the old one's
    // own permissions wouldn't stop.
    const refusal = await fs.access(file, fs.constants.W_OK).then(
      () => undefined,
      (error) => {
        if (errorCode(error) === "ENOENT") return undefined;
        return `${projectPath} is read-only, so it wasn't saved.`;
      }
    );
    return { file, refusal };
  };

  return {
    root,
    resolve,
    async list() {
      const found: string[] = [];
      const walk = async (directory: string, prefix: string) => {
        const entries = await fs.readdir(directory, { withFileTypes: true });
        for (const entry of entries) {
          if (SKIPPED_FOLDERS.has(entry.name)) {
            continue;
          }
          const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
          if (relative === SERVER_FILE) {
            continue;
          }
          if (entry.isDirectory()) {
            await walk(path.join(directory, entry.name), relative);
          } else if (entry.isFile()) {
            found.push(relative);
          }
        }
      };
      await walk(root, "");
      return found.sort();
    },
    async read(projectPath) {
      const target = readable(projectPath);
      if (!target) {
        throw new ProjectFileError(
          "missing",
          projectPath,
          `${projectPath} isn't a file path.`
        );
      }
      try {
        return await fs.readFile(target, "utf8");
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        throw new ProjectFileError(
          code === "ENOENT" ? "missing" : "unreadable",
          projectPath,
          code === "ENOENT"
            ? `${projectPath} doesn't exist.`
            : `${projectPath} can't be read (${code ?? "unknown error"}).`
        );
      }
    },
    write(projectPath, text, ifVersion) {
      return inTurn(async () => {
        const named = await writable(projectPath);
        const { file: target, refusal } = await replaced(projectPath, named);
        if (refusal) {
          // Text the caller hasn't read is a conflict first, so a caller
          // that makes a new file goes on to the next free name.
          const current = await fs.readFile(target, "utf8");
          checkVersion(projectPath, current, text, ifVersion);
          if (current === text) return;
          // The caller knows this text. Making the file writable again
          // isn't a change to report, which would drop the refused edit.
          written.set(normalizeProjectPath(projectPath)!, hash(current));
          throw new ProjectFileError("refused", projectPath, refusal);
        }
        await fs.mkdir(path.dirname(target), { recursive: true });
        // Write beside the file, then rename, so a reader never sees half.
        const temporary = `${target}.${process.pid}.${Date.now()}.tmp`;
        const old = await fs.stat(target).catch(orMissing);
        const mode = old && old.mode & 0o7777;
        const mine = () =>
          written.set(normalizeProjectPath(projectPath)!, hash(text));
        try {
          await fs.writeFile(temporary, text, { encoding: "utf8", mode });
          // The new file keeps who may read, write or run the old one. The
          // process's mask can take some of that from the mode above.
          if (mode !== undefined) await fs.chmod(temporary, mode);
          await commitIfUnchanged(
            projectPath,
            temporary,
            target,
            text,
            ifVersion,
            mine
          );
        } finally {
          await fs.rm(temporary, { force: true });
        }
      });
    },
    remove(projectPath, ifVersion) {
      return inTurn(async () => {
        await removeIfUnchanged(
          projectPath,
          await writable(projectPath),
          ifVersion,
          () => written.set(normalizeProjectPath(projectPath)!, hash(undefined))
        );
      });
    },
    watch(onChange) {
      const pending = new Set<string>();
      let timer: ReturnType<typeof setTimeout> | undefined;
      const report = async () => {
        timer = undefined;
        const changed: string[] = [];
        for (const projectPath of pending) {
          const text = await fs
            .readFile(path.join(root, ...projectPath.split("/")), "utf8")
            .catch(() => undefined);
          // An event for a file this adapter just wrote is its own echo.
          if (written.get(projectPath) === hash(text)) {
            continue;
          }
          written.delete(projectPath);
          changed.push(projectPath);
        }
        pending.clear();
        if (changed.length) {
          onChange(changed.sort());
        }
      };
      const watcher = watchFolder(
        root,
        { recursive: true },
        (_event, filename) => {
          if (!filename) {
            return;
          }
          const projectPath = filename.toString().split(path.sep).join("/");
          const parts = projectPath.split("/");
          if (
            parts.some((part) => SKIPPED_FOLDERS.has(part)) ||
            projectPath === SERVER_FILE ||
            projectPath.endsWith(".tmp") ||
            // macOS names the folder itself when a file is linked into it.
            (projectPath === path.basename(root) &&
              !fsSync.existsSync(path.join(root, projectPath)))
          ) {
            return;
          }
          pending.add(projectPath);
          if (timer) {
            clearTimeout(timer);
          }
          timer = setTimeout(() => void report(), SETTLE_MS);
        }
      );
      return () => {
        if (timer) {
          clearTimeout(timer);
        }
        watcher.close();
      };
    },
  };
}

async function exists(target: string) {
  try {
    await fs.stat(target);
    return true;
  } catch {
    return false;
  }
}
