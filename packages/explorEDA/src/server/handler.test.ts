import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { textVersion } from "../lib/project/files";
import { nodeProjectFiles } from "../node/projectFiles";
import { memorySecretStore } from "../node/secrets";
import { writeContractSqlite } from "./sources/fixtures/sqliteContract";
import { loadSqlite } from "./team/sqliteStore";
import { isLocalHost, TOKEN_HEADER } from "./handler";
import { startServer, type StartedServer } from "./server";

const token = "test-token-0123456789";
let server: StartedServer;
let root: string;
const secrets = memorySecretStore();

/** A raw request, so the test can send any Host header. */
function get(
  pathname: string,
  headers: Record<string, string> = {},
  method = "GET",
  body?: string
): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: "127.0.0.1",
        port: server.port,
        path: pathname,
        method,
        headers: { host: `127.0.0.1:${server.port}`, ...headers },
      },
      (res) => {
        let body = "";
        res.on("data", (chunk) => (body += chunk));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, body }));
      }
    );
    req.on("error", reject);
    req.end(body);
  });
}

beforeAll(async () => {
  root = mkdtempSync(path.join(tmpdir(), "exploreda-server-"));
  mkdirSync(path.join(root, "data"));
  writeFileSync(path.join(root, "data/sales.csv"), "id,revenue\nA,1\n");
  const appDir = mkdtempSync(path.join(tmpdir(), "exploreda-app-"));
  writeFileSync(path.join(appDir, "index.html"), "<!doctype html>app");
  server = await startServer({
    files: nodeProjectFiles(root),
    token,
    version: "test",
    appDir,
    port: 0,
    secrets,
    loadMcp: () => import("../mcp/server"),
  });
});

afterAll(async () => {
  await server.close();
});

describe("local server", () => {
  it("lists and reads files for a request with the run's key", async () => {
    const auth = { [TOKEN_HEADER]: token };
    expect(JSON.parse((await get("/api/files", auth)).body)).toEqual([
      "data/sales.csv",
    ]);
    expect(await get("/api/file?path=data/sales.csv", auth)).toEqual({
      status: 200,
      body: "id,revenue\nA,1\n",
    });
    expect((await get("/api/file?path=nope.csv", auth)).status).toBe(404);
  });

  it("saves one of two PUTs sent at once from the same text", async () => {
    const auth = { [TOKEN_HEADER]: token };
    writeFileSync(path.join(root, "race.eda"), "one\n");
    const put = (text: string) =>
      get(
        "/api/file?path=race.eda",
        { ...auth, "x-exploreda-if-version": textVersion("one\n") },
        "PUT",
        text
      );
    const [first, second] = await Promise.all([put("two\n"), put("three\n")]);
    expect([first!.status, second!.status].sort()).toEqual([200, 409]);
    expect(readFileSync(path.join(root, "race.eda"), "utf8")).toBe(
      first!.status === 200 ? "two\n" : "three\n"
    );
  });

  it("refuses API requests without the key", async () => {
    expect((await get("/api/files")).status).toBe(403);
    expect((await get("/api/files", { [TOKEN_HEADER]: "wrong" })).status).toBe(
      403
    );
  });

  it("refuses requests addressed to another host name", async () => {
    const response = await get("/api/files", {
      [TOKEN_HEADER]: token,
      host: "attacker.example:80",
    });
    expect(response.status).toBe(403);
    expect((await get("/", { host: "evil.test" })).status).toBe(403);
  });

  it("serves the app page for any other path", async () => {
    expect(await get("/")).toEqual({
      status: 200,
      body: "<!doctype html>app",
    });
    expect((await get("/some/route")).body).toBe("<!doctype html>app");
  });

  it("saves and removes files inside the folder only", async () => {
    const auth = { [TOKEN_HEADER]: token };
    const saved = await get(
      "/api/file?path=sales.eda",
      auth,
      "PUT",
      "hist revenue\n"
    );
    expect(saved.status).toBe(200);
    expect(readFileSync(path.join(root, "sales.eda"), "utf8")).toBe(
      "hist revenue\n"
    );
    expect(
      (await get("/api/file?path=../escape.eda", auth, "PUT", "x")).status
    ).toBe(403);
    // A save names the text the page read; the file holds other text now.
    const stale = await get(
      "/api/file?path=sales.eda",
      { ...auth, "x-exploreda-if-version": textVersion("row region\n") },
      "PUT",
      "mine\n"
    );
    expect(stale.status).toBe(409);
    expect(JSON.parse(stale.body).code).toBe("conflict");
    expect(readFileSync(path.join(root, "sales.eda"), "utf8")).toBe(
      "hist revenue\n"
    );
    expect(
      (
        await get(
          "/api/file?path=sales.eda",
          { ...auth, "x-exploreda-if-version": textVersion("hist revenue\n") },
          "PUT",
          "mine\n"
        )
      ).status
    ).toBe(200);
    // So does a removal. One that names no text has read none.
    for (const headers of [
      auth,
      { ...auth, "x-exploreda-if-version": textVersion("hist revenue\n") },
    ]) {
      expect(
        (await get("/api/file?path=sales.eda", headers, "DELETE")).status
      ).toBe(409);
    }
    expect(
      (
        await get(
          "/api/file?path=sales.eda",
          { ...auth, "x-exploreda-if-version": textVersion("mine\n") },
          "DELETE"
        )
      ).status
    ).toBe(200);
    expect(
      (
        await get(
          "/api/file?path=sales.eda",
          { "x-exploreda-token": "no" },
          "PUT",
          "x"
        )
      ).status
    ).toBe(403);
  });

  it("streams outside changes, not its own saves", async () => {
    const events: string[] = [];
    const stream = await new Promise<import("node:http").IncomingMessage>(
      (resolve) => {
        request(
          {
            host: "127.0.0.1",
            port: server.port,
            path: `/api/events?token=${token}`,
            headers: { host: `127.0.0.1:${server.port}` },
          },
          resolve
        ).end();
      }
    );
    stream.on("data", (chunk) => events.push(String(chunk)));
    await new Promise((resolve) => setTimeout(resolve, 200));
    await get(
      "/api/file?path=own.eda",
      { [TOKEN_HEADER]: token },
      "PUT",
      "row a\n"
    );
    writeFileSync(path.join(root, "outside.eda"), "row b\n");
    await new Promise((resolve) => setTimeout(resolve, 800));
    stream.destroy();
    const changed = events
      .filter((event) => event.includes("event: change"))
      .flatMap((event) => JSON.parse(event.split("data: ")[1]!).paths);
    expect(changed).toContain("outside.eda");
    expect(changed).not.toContain("own.eda");
  });

  it("refreshes a database source on request", async () => {
    await writeContractSqlite(path.join(root, "data/app.db"));
    writeFileSync(
      path.join(root, "exploreda.eda"),
      `project @p

connection @app driver=sqlite path=data/app.db

source @items db=app table=contract_items

source @many db=app table=contract_many limit=5
`
    );
    const auth = { [TOKEN_HEADER]: token };
    expect((await get("/api/sources/items/refresh", {}, "POST")).status).toBe(
      403
    );
    const done = await get("/api/sources/items/refresh", auth, "POST");
    expect(done.status).toBe(200);
    expect(JSON.parse(done.body)).toMatchObject({
      sourceId: "items",
      rowCount: 4,
    });
    expect(
      JSON.parse(
        readFileSync(path.join(root, ".exploreda/snapshots/items.json"), "utf8")
      ).rows
    ).toHaveLength(4);

    const tooMany = await get("/api/sources/many/refresh", auth, "POST");
    expect(tooMany.status).toBe(422);
    expect(JSON.parse(tooMany.body)).toEqual({
      code: "too-many-rows",
      error: "many has more than 5 rows.",
      suggestion: "Raise its limit, as limit=10, or read fewer rows with sql=.",
    });
    const unknown = await get("/api/sources/nope/refresh", auth, "POST");
    expect(unknown.status).toBe(404);

    const tables = await get("/api/connections/app/tables", auth);
    expect(
      (JSON.parse(tables.body) as { name: string }[]).map((table) => table.name)
    ).toContain("contract_items");

    // A password is checked, kept outside the project, and never sent back.
    const saved = await get(
      "/api/connections/app/secret",
      auth,
      "PUT",
      JSON.stringify({ secret: "test-only" })
    );
    expect(JSON.parse(saved.body)).toEqual({ saved: true });
    expect(
      await secrets.get({
        id: "app",
        driver: "sqlite",
        settings: { path: "data/app.db" },
      })
    ).toBe("test-only");
    expect(readFileSync(path.join(root, "exploreda.eda"), "utf8")).not.toMatch(
      /test-only/
    );
    const empty = await get(
      "/api/connections/app/secret",
      auth,
      "PUT",
      JSON.stringify({ secret: "" })
    );
    expect(empty.status).toBe(422);
    await get("/api/connections/app/secret", auth, "DELETE");
    expect(
      await secrets.get({
        id: "app",
        driver: "sqlite",
        settings: { path: "data/app.db" },
      })
    ).toBeUndefined();
  });

  it("describes a connection's tables, columns, and foreign keys", async () => {
    const { DatabaseSync } = await loadSqlite();
    const db = new DatabaseSync(path.join(root, "data/shop.db"));
    db.exec(`
      create table customers (id integer primary key, name text);
      create table orders (
        id integer primary key,
        customer_id integer references customers,
        total numeric
      );
      insert into customers values (1, 'Ada'), (2, 'Lin');
      insert into orders values (10, 1, 5), (11, 2, 7), (12, 1, 9);
    `);
    db.close();
    writeFileSync(
      path.join(root, "exploreda.eda"),
      "project @p\n\nconnection @shop driver=sqlite path=data/shop.db\n"
    );
    const auth = { [TOKEN_HEADER]: token };
    const tables = await get("/api/connections/shop/tables", auth);
    expect(JSON.parse(tables.body)).toEqual([
      { name: "customers", kind: "table", rows: 2 },
      { name: "orders", kind: "table", rows: 3 },
    ]);
    const columns = await get("/api/connections/shop/tables/orders", auth);
    expect(JSON.parse(columns.body)).toEqual([
      { name: "id", type: "INTEGER" },
      { name: "customer_id", type: "INTEGER" },
      { name: "total", type: "numeric" },
    ]);
    const keys = await get("/api/connections/shop/keys", auth);
    expect(JSON.parse(keys.body)).toEqual([
      {
        table: "orders",
        column: "customer_id",
        refTable: "customers",
        refColumn: "id",
      },
    ]);
    const missing = await get("/api/connections/shop/tables/nope", auth);
    expect(missing.status).toBe(422);
  });

  it("answers MCP calls at /mcp with the run's key only", async () => {
    const call = (body: object, headers: Record<string, string> = {}) =>
      get(
        "/mcp",
        { "content-type": "application/json", ...headers },
        "POST",
        JSON.stringify({ jsonrpc: "2.0", ...body })
      );
    expect((await call({ id: 1, method: "tools/list" })).status).toBe(401);
    const auth = { authorization: `Bearer ${token}` };
    const init = JSON.parse(
      (await call({ id: 1, method: "initialize", params: {} }, auth)).body
    );
    expect(init.result.serverInfo).toEqual({
      name: "exploreda",
      version: "test",
    });
    expect(
      (await call({ method: "notifications/initialized" }, auth)).status
    ).toBe(202);
    const listed = JSON.parse(
      (await call({ id: 2, method: "tools/list" }, auth)).body
    );
    expect(
      listed.result.tools.map((tool: { name: string }) => tool.name)
    ).toEqual([
      "fields",
      "reference",
      "check",
      "write_eda",
      "add_data",
      "summarize",
      "project",
      "read_eda",
      "rename_eda",
      "delete_eda",
      "format",
      "describe",
      "submit_feedback",
    ]);
  });

  it("tells every open page about an agent's write", async () => {
    const heard = [0, 1].map(
      () =>
        new Promise<string>((resolve, reject) => {
          const req = request(
            {
              host: "127.0.0.1",
              port: server.port,
              path: `/api/events?token=${token}`,
              headers: { host: `127.0.0.1:${server.port}` },
            },
            (res) => {
              let body = "";
              res.on("data", (chunk) => {
                body += chunk;
                if (body.includes("event: change")) {
                  req.destroy();
                  resolve(body);
                }
              });
            }
          );
          req.on("error", (error) => {
            if (!req.destroyed) reject(error);
          });
          req.end();
        })
    );
    // Let both streams open before the write.
    await new Promise((resolve) => setTimeout(resolve, 100));
    const saved = await get(
      "/mcp",
      { authorization: `Bearer ${token}`, "content-type": "application/json" },
      "POST",
      JSON.stringify({
        jsonrpc: "2.0",
        id: 9,
        method: "tools/call",
        params: {
          name: "write_eda",
          arguments: { path: "agent.eda", text: "dashboard Agent\n" },
        },
      })
    );
    expect(JSON.parse(saved.body).result.isError).toBeUndefined();
    for (const body of await Promise.all(heard)) {
      expect(body).toContain('"paths":["agent.eda"]');
    }
  });

  it("knows which host names are this machine", () => {
    expect(isLocalHost("127.0.0.1:3939")).toBe(true);
    expect(isLocalHost("localhost")).toBe(true);
    expect(isLocalHost("[::1]:3939")).toBe(true);
    expect(isLocalHost("127.0.0.1.nip.io")).toBe(false);
    expect(isLocalHost(undefined)).toBe(false);
  });
});
