import {
  ProjectFileError,
  type ForeignKey,
  type ProjectFileErrorCode,
  type ProjectFiles,
  type SnapshotInfo,
} from "exploreda";
import { readWatch, type ReadWatch, type RunningRead } from "./readProgress";

/** Must match the server's TOKEN_HEADER. */
const TOKEN_HEADER = "x-exploreda-token";
/** Must match the server's IF_VERSION_HEADER. */
const IF_VERSION_HEADER = "x-exploreda-if-version";

export interface ServerInfo {
  name: string;
  /** The folder on disk; empty on a team server. */
  root: string;
  version: string;
  /** Where a new project keeps its text: the root, or `.exploreda/`. */
  layout: "visible" | "hidden";
  /** On a team server: what the signed-in person may do here. */
  role?: "author" | "viewer";
  account?: { name: string; email: string };
  /** False when database passwords are an admin's to enter. */
  canEnterSecrets?: boolean;
}

export type ThemePreference = "system" | "light" | "dark";

export interface GlobalConfig {
  theme: ThemePreference;
}

/** Where a downloaded data file came from; the server records it. */
export interface FetchedRecord {
  url: string;
  fetchedAt: string;
  bytes: number;
  etag?: string;
}

/** Adding data files from outside the folder, on a team server. */
export interface DataIntake {
  upload(file: Blob, path: string): Promise<void>;
  /** Downloads `url`, or downloads `path`'s recorded URL again. */
  fetchUrl(input: { url?: string; path?: string }): Promise<string>;
  /** Every downloaded file's record, by path. */
  fetched(): Promise<Record<string, FetchedRecord>>;
}

/** A refresh the server couldn't finish, with what to do about it. */
export class RefreshError extends Error {
  constructor(
    message: string,
    readonly suggestion?: string,
    readonly code?: string,
    /** The connection the error belongs to, when there is one. */
    readonly connection?: string
  ) {
    super(message);
    this.name = "RefreshError";
  }
}

/** Reading database sources again, on a server that holds their secrets. */
export interface DatabaseRefresh {
  refresh(sourceId: string): Promise<SnapshotInfo>;
  /** The reads `refresh` has running, with their rows so far, and Cancel. */
  watch: ReadWatch;
  /** Checks a connection's password, then keeps it on the server. */
  saveSecret(connectionId: string, secret: string): Promise<void>;
  /** The tables and views a connection can read. */
  listTables(connectionId: string): Promise<DatabaseTable[]>;
  /** A table's columns and database types, without reading its rows. */
  tableColumns(connectionId: string, table: string): Promise<TableColumn[]>;
  /** The foreign keys a connection declares. */
  foreignKeys(connectionId: string): Promise<ForeignKey[]>;
}

export interface DatabaseTable {
  name: string;
  schema?: string;
  kind: "table" | "view";
  /** Its row count, for local database files. */
  rows?: number;
}

export interface TableColumn {
  name: string;
  type: string;
}

export type AppFiles = Omit<ProjectFiles, "watch"> & {
  intake?: DataIntake;
  databases?: DatabaseRefresh;
  info(): Promise<ServerInfo>;
  config(): Promise<GlobalConfig>;
  setConfig(change: Partial<GlobalConfig>): Promise<GlobalConfig>;
  /**
   * `by` names who saved, when another person's save changed the files.
   * `onGap` runs when word of changes starts again after it stopped: the
   * changes made meanwhile were never reported.
   */
  watch?(
    onChange: (paths: string[], by?: string) => void,
    onGap?: () => void
  ): () => void;
};

interface HttpFilesOptions {
  /** Where the project's API routes start, such as `/api`. */
  api: string;
  headers: Record<string, string>;
  /** The event stream's address; EventSource can't send headers. */
  events: string;
  config?: Pick<AppFiles, "config" | "setConfig">;
}

function createHttpFiles({ api, headers, events, config }: HttpFilesOptions) {
  const call = async (url: string, path = "", init: RequestInit = {}) => {
    const response = await fetch(url, {
      ...init,
      headers: { ...init.headers, ...headers },
    });
    if (!response.ok) {
      const body = (await response.json().catch(() => ({}))) as {
        code?: ProjectFileErrorCode;
        error?: string;
      };
      throw new ProjectFileError(
        body.code ?? (response.status === 404 ? "missing" : "unreadable"),
        path,
        body.error ?? `${response.status} ${response.statusText}`
      );
    }
    return response;
  };
  const files: AppFiles = {
    async info() {
      return (await call(`${api}/info`)).json() as Promise<ServerInfo>;
    },
    async config() {
      if (config) {
        return config.config();
      }
      return (await call(`${api}/config`)).json() as Promise<GlobalConfig>;
    },
    async setConfig(change) {
      if (config) {
        return config.setConfig(change);
      }
      return (
        await call(`${api}/config`, "", {
          method: "PUT",
          body: JSON.stringify(change),
        })
      ).json() as Promise<GlobalConfig>;
    },
    async list() {
      return (await call(`${api}/files`)).json() as Promise<string[]>;
    },
    async read(path) {
      return (
        await call(`${api}/file?path=${encodeURIComponent(path)}`, path)
      ).text();
    },
    async write(path, text, ifVersion) {
      await call(`${api}/file?path=${encodeURIComponent(path)}`, path, {
        method: "PUT",
        body: text,
        headers: { [IF_VERSION_HEADER]: ifVersion },
      });
    },
    async remove(path, ifVersion) {
      await call(`${api}/file?path=${encodeURIComponent(path)}`, path, {
        method: "DELETE",
        headers: { [IF_VERSION_HEADER]: ifVersion },
      });
    },
    watch(onChange, onGap) {
      const source = new EventSource(events);
      // The browser connects again by itself after an error.
      let lost = false;
      source.addEventListener("error", () => {
        lost = true;
      });
      source.addEventListener("open", () => {
        if (lost) onGap?.();
        lost = false;
      });
      source.addEventListener("change", (event) => {
        const { paths, by } = JSON.parse(
          (event as MessageEvent<string>).data
        ) as { paths: string[]; by?: string };
        onChange(paths, by);
      });
      return () => source.close();
    },
  };
  return files;
}

/** Asks a server to read a database source again. */
export function databaseRefresh(
  api: string,
  headers: Record<string, string>
): DatabaseRefresh {
  const call = async (url: string, init: RequestInit) => {
    const response = await fetch(url, {
      ...init,
      headers: { ...headers, ...init.headers },
    });
    const reply = (await response.json().catch(() => ({}))) as {
      error?: string;
      suggestion?: string;
      code?: string;
      connection?: string;
    };
    if (!response.ok) {
      throw new RefreshError(
        reply.error ?? `${response.status} ${response.statusText}`,
        reply.suggestion,
        reply.code,
        reply.connection
      );
    }
    return reply;
  };
  const watch = readWatch({
    reading: async () =>
      (await call(`${api}/sources/reading`, {
        method: "GET",
      })) as unknown as RunningRead[],
    cancel: async (sourceId) => {
      await call(`${api}/sources/${encodeURIComponent(sourceId)}/cancel`, {
        method: "POST",
      });
    },
  });
  return {
    watch,
    refresh(sourceId) {
      return watch.track(
        sourceId,
        call(`${api}/sources/${encodeURIComponent(sourceId)}/refresh`, {
          method: "POST",
        }) as Promise<unknown> as Promise<SnapshotInfo>
      );
    },
    async listTables(connectionId) {
      return (await call(
        `${api}/connections/${encodeURIComponent(connectionId)}/tables`,
        { method: "GET" }
      )) as unknown as DatabaseTable[];
    },
    async tableColumns(connectionId, table) {
      return (await call(
        `${api}/connections/${encodeURIComponent(connectionId)}/tables/${encodeURIComponent(table)}`,
        { method: "GET" }
      )) as unknown as TableColumn[];
    },
    async foreignKeys(connectionId) {
      return (await call(
        `${api}/connections/${encodeURIComponent(connectionId)}/keys`,
        { method: "GET" }
      )) as unknown as ForeignKey[];
    },
    async saveSecret(connectionId, secret) {
      await call(
        `${api}/connections/${encodeURIComponent(connectionId)}/secret`,
        {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ secret }),
        }
      );
    },
  };
}

/** The project's files, through the local server that `exploreda` starts. */
export function httpProjectFiles(token: string, base = "") {
  const headers = { [TOKEN_HEADER]: token };
  const files = createHttpFiles({
    api: `${base}/api`,
    headers,
    events: `${base}/api/events?token=${encodeURIComponent(token)}`,
  });
  files.databases = databaseRefresh(`${base}/api`, headers);
  return files;
}

/** Must match the team server's CLIENT_HEADER. */
const CLIENT_HEADER = "x-exploreda-client";
const THEME_KEY = "exploreda.theme";

/** Theme follows this browser on a team server; it isn't anyone's file. */
const browserConfig: Pick<AppFiles, "config" | "setConfig"> = {
  async config() {
    try {
      const theme = localStorage.getItem(THEME_KEY);
      if (theme === "light" || theme === "dark") {
        return { theme };
      }
    } catch {
      // Storage may be blocked; the default holds.
    }
    return { theme: "system" };
  },
  async setConfig(change) {
    const theme = change.theme ?? "system";
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {
      // Storage may be blocked; the choice lasts for this page.
    }
    return { theme };
  },
};

/**
 * A team server project's files. `client` names this page, so the server
 * doesn't announce this page's own saves back to it.
 */
export function teamProjectFiles(projectId: string, client: string) {
  const api = `/api/projects/${encodeURIComponent(projectId)}`;
  const files = createHttpFiles({
    api,
    headers: { [CLIENT_HEADER]: client },
    events: `${api}/events?client=${encodeURIComponent(client)}`,
    config: browserConfig,
  });
  const post = async (url: string, body: BodyInit, json = false) => {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        [CLIENT_HEADER]: client,
        ...(json ? { "content-type": "application/json" } : {}),
      },
      body,
    });
    const reply = (await response.json().catch(() => ({}))) as {
      error?: string;
      saved?: string;
    };
    if (!response.ok) {
      throw new Error(
        reply.error ?? `${response.status} ${response.statusText}`
      );
    }
    return reply;
  };
  files.databases = databaseRefresh(api, { [CLIENT_HEADER]: client });
  files.intake = {
    async upload(file, path) {
      await post(`${api}/upload?path=${encodeURIComponent(path)}`, file);
    },
    async fetchUrl(input) {
      return (await post(`${api}/fetch`, JSON.stringify(input), true)).saved!;
    },
    async fetched() {
      try {
        return JSON.parse(
          await files.read(".exploreda/fetched.json")
        ) as Record<string, FetchedRecord>;
      } catch {
        return {};
      }
    },
  };
  return files;
}

const TOKEN_KEY = "exploreda.token";

/**
 * This run's key: from the link the command printed, then from the tab's
 * session. The link's copy is removed from the address bar.
 */
export function takeToken(): string | undefined {
  const url = new URL(window.location.href);
  const fromLink = url.searchParams.get("token");
  try {
    if (fromLink) {
      sessionStorage.setItem(TOKEN_KEY, fromLink);
      url.searchParams.delete("token");
      window.history.replaceState(null, "", url.pathname + url.search);
      return fromLink;
    }
    return sessionStorage.getItem(TOKEN_KEY) ?? undefined;
  } catch {
    return fromLink ?? undefined;
  }
}
