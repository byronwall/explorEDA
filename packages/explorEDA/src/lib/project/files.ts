/**
 * The project's files, by path relative to the project folder, with `/`
 * between parts. The server reads them from disk, the demo through the
 * browser's folder access, and tests from memory. An absolute path names a
 * file outside the project, which can be read but never written.
 *
 * No write or removal is blind: each names the version of the text its
 * caller read (see `textVersion`), so it never destroys text the caller
 * hasn't seen. `checkVersion` holds the rule for every adapter.
 */
export interface ProjectFiles {
  /** Every file in the folder, skipping `.git` and `node_modules`. */
  list(): Promise<string[]>;
  /** Throws a `ProjectFileError` with code `missing` when there is none. */
  read(path: string): Promise<string>;
  /**
   * Writes only while the file still holds the text `ifVersion` names, or
   * already holds `text`. Otherwise another program changed the file, and
   * the write throws a `ProjectFileError` with code `conflict` and leaves
   * the file alone. `textVersion(undefined)` only makes a new file.
   */
  write(path: string, text: string, ifVersion: string): Promise<void>;
  /** As `write`: only while the file holds that text, or is already gone. */
  remove(path: string, ifVersion: string): Promise<void>;
  /** Calls back with the paths that changed outside this adapter's writes. */
  watch?(onChange: (paths: string[]) => void): () => void;
}

export type ProjectFileErrorCode =
  | "missing"
  | "refused"
  | "unreadable"
  | "conflict";

export class ProjectFileError extends Error {
  constructor(
    readonly code: ProjectFileErrorCode,
    readonly path: string,
    message: string
  ) {
    super(message);
    this.name = "ProjectFileError";
  }
}

/**
 * A short tag for a file's text, to tell whether the file changed. Texts
 * that differ get different tags, but for a chance far below one in a
 * billion. A missing file has its own tag. A leading byte order mark doesn't
 * count: a browser drops it from the text it reads.
 */
export function textVersion(text: string | undefined): string {
  if (text === undefined) {
    return "none";
  }
  let high = 0xdeadbeef;
  let low = 0x41c6ce57;
  for (
    let index = text.charCodeAt(0) === 0xfeff ? 1 : 0;
    index < text.length;
    index++
  ) {
    const code = text.charCodeAt(index);
    high = Math.imul(high ^ code, 2654435761);
    low = Math.imul(low ^ code, 1597334677);
  }
  high =
    Math.imul(high ^ (high >>> 16), 2246822507) ^
    Math.imul(low ^ (low >>> 13), 3266489909);
  low =
    Math.imul(low ^ (low >>> 16), 2246822507) ^
    Math.imul(high ^ (high >>> 13), 3266489909);
  return `${text.length}.${(high >>> 0).toString(36)}.${(low >>> 0).toString(36)}`;
}

/** Another program changed the file; `text` is undefined for a removal. */
export function conflictError(path: string, text: string | undefined) {
  return new ProjectFileError(
    "conflict",
    path,
    `${path} changed on disk, so it wasn't ${text === undefined ? "removed" : "saved over"}.`
  );
}

/**
 * Throws a `conflict` when `current`, the text a file holds now, is neither
 * the text `ifVersion` names nor `text`, which the file is about to hold:
 * undefined when it is about to be removed.
 */
export function checkVersion(
  path: string,
  current: string | undefined,
  text: string | undefined,
  ifVersion: string
) {
  const version = textVersion(current);
  if (version !== ifVersion && version !== textVersion(text)) {
    throw conflictError(path, text);
  }
}

/**
 * Ends a move: `to` was made from `from`, whose text is the one read then.
 * `from` goes only while it still holds that. When another program saved it
 * since, the copy goes instead and the move is a `conflict`. The save isn't
 * copied over: an editor may be halfway through it, and the rest would then
 * go into a removed file.
 */
export async function removeMoved(
  files: ProjectFiles,
  from: { path: string; text: string },
  to: { path: string; text: string }
) {
  try {
    await files.remove(from.path, textVersion(from.text));
  } catch (error) {
    // By code, not class: an adapter can be in another bundle.
    if ((error as Partial<ProjectFileError>).code !== "conflict") throw error;
    // A copy someone already edits stays.
    await files.remove(to.path, textVersion(to.text)).catch(() => {});
    throw new ProjectFileError(
      "conflict",
      from.path,
      `${from.path} changed on disk, so it wasn't renamed.`
    );
  }
}

/** Folders a project never lists. */
export const SKIPPED_FOLDERS = new Set([".git", "node_modules"]);

/**
 * The running `exploreda` server's address and key, for `exploreda mcp`.
 * It belongs to the run, not the project, so no adapter lists it.
 */
export const SERVER_FILE = ".exploreda/server.json";

/**
 * Leaves out the files of folders that are projects of their own, such as
 * a copied example: a subfolder with its own `exploreda.eda` or
 * `.exploreda/`.
 */
export function withoutNestedProjects(paths: readonly string[]): string[] {
  const roots = paths.flatMap((path) => {
    // A running server's records alone don't make a folder a project.
    const match =
      /^(.+?)\/(?:exploreda\.eda$|\.exploreda\/(?!server\.json$|\.gitignore$|feedback\/))/.exec(
        path
      );
    return match ? [`${match[1]}/`] : [];
  });
  return roots.length
    ? paths.filter((path) => !roots.some((root) => path.startsWith(root)))
    : [...paths];
}

/** True for a path that starts at a drive or the file-system root. */
export function isAbsolutePath(path: string) {
  return /^([A-Za-z]:[\\/]|[\\/])/.test(path);
}

/**
 * A project-relative path with `/` separators, or undefined when it leaves
 * the folder, as `../data.csv` does.
 */
export function normalizeProjectPath(path: string): string | undefined {
  const parts: string[] = [];
  for (const part of path.replace(/\\/g, "/").split("/")) {
    if (!part || part === ".") {
      continue;
    }
    if (part === "..") {
      if (!parts.length) {
        return undefined;
      }
      parts.pop();
      continue;
    }
    parts.push(part);
  }
  return parts.length ? parts.join("/") : undefined;
}

export interface MemoryProjectFiles extends ProjectFiles {
  /** The current files, for checks in tests. */
  snapshot(): Record<string, string>;
  /** Changes a file as another program would, and tells watchers. */
  editOutside(path: string, text: string | undefined): void;
}

/**
 * Files in memory. `refuse` makes chosen writes fail, so a test can check
 * how the app treats a refused save.
 */
export function memoryProjectFiles(
  initial: Record<string, string> = {},
  { refuse }: { refuse?: (path: string) => boolean } = {}
): MemoryProjectFiles {
  const files = new Map(Object.entries(initial));
  const watchers = new Set<(paths: string[]) => void>();
  const writable = (path: string) => {
    const normalized = isAbsolutePath(path)
      ? undefined
      : normalizeProjectPath(path);
    if (!normalized || refuse?.(normalized)) {
      throw new ProjectFileError(
        "refused",
        path,
        `${path} is outside the project folder, so it can't be written.`
      );
    }
    return normalized;
  };
  return {
    async list() {
      return [...files.keys()]
        .filter(
          (path) =>
            !isAbsolutePath(path) &&
            !path.split("/").some((part) => SKIPPED_FOLDERS.has(part))
        )
        .sort();
    },
    async read(path) {
      const key = isAbsolutePath(path)
        ? path
        : (normalizeProjectPath(path) ?? path);
      const text = files.get(key);
      if (text === undefined) {
        throw new ProjectFileError("missing", path, `${path} doesn't exist.`);
      }
      return text;
    },
    async write(path, text, ifVersion) {
      const key = writable(path);
      checkVersion(path, files.get(key), text, ifVersion);
      files.set(key, text);
    },
    async remove(path, ifVersion) {
      const key = writable(path);
      checkVersion(path, files.get(key), undefined, ifVersion);
      files.delete(key);
    },
    watch(onChange) {
      watchers.add(onChange);
      return () => watchers.delete(onChange);
    },
    snapshot() {
      return Object.fromEntries(files);
    },
    editOutside(path, text) {
      if (text === undefined) {
        files.delete(path);
      } else {
        files.set(path, text);
      }
      for (const watcher of watchers) {
        watcher([path]);
      }
    },
  };
}
