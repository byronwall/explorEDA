import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { memoryProjectFiles, textVersion } from "@/lib/project/files";
import { addData } from "./addData";
import { project, readEda, writeEda } from "./tools";

const CSV = "id,region,revenue\nA,East,3\nB,West,5\n";
let server: Server;
let base: string;

beforeAll(async () => {
  server = createServer((req, res) => {
    const route = req.url ?? "/";
    if (route === "/sales.csv") {
      res.writeHead(200, { "content-type": "text/csv" }).end(CSV);
    } else if (route === "/moved") {
      res.writeHead(302, { location: "/sales.csv" }).end();
    } else if (route === "/loop") {
      res.writeHead(302, { location: "/loop" }).end();
    } else if (route === "/page") {
      res.writeHead(200, { "content-type": "text/html" }).end("<html></html>");
    } else if (route === "/huge") {
      res.writeHead(200, { "content-length": String(200 * 1024 * 1024) });
      res.write("id\n");
    } else if (route === "/slow") {
      setTimeout(() => res.writeHead(200).end(CSV), 2_000);
    } else {
      res.writeHead(404).end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => {
  server.closeAllConnections();
  server.close();
});

describe("add_data", () => {
  it("suggests relate lines to tables that share a key, until declared", async () => {
    const files = memoryProjectFiles();
    await addData(files, {
      path: "data/runs.csv",
      rows: "run_id,repo\nr1,a\nr2,a\nr3,b\n",
    });
    const jobs = await addData(files, {
      path: "data/jobs.csv",
      rows: "job_id,run_id\nj1,r1\nj2,r1\nj3,r3\n",
    });
    const relate = "relate @jobs-runs jobs.run_id -> runs.run_id";
    expect(jobs.suggestedLinks).toEqual([{ relate, matched: 3, total: 3 }]);
    expect(jobs.howToUse).toContain("relate line");
    expect((await project(files)).suggestedLinks).toEqual(jobs.suggestedLinks);

    const { text, version } = await readEda(files, { path: "exploreda.eda" });
    await writeEda(files, {
      path: "exploreda.eda",
      text: `${text}\n${relate}\n`,
      version,
    });
    const after = await project(files);
    expect(after.suggestedLinks).toBeUndefined();
    expect(after.next).toBeUndefined();
  });

  it("keeps the first file when two calls add one path at once", async () => {
    const files = memoryProjectFiles();
    const add = (source: string, region: string) =>
      addData(files, {
        path: "report.csv",
        rows: `id,region\n1,${region}\n`,
        source,
      });
    const results = await Promise.allSettled([
      add("north", "North"),
      add("south", "South"),
    ]);
    expect(results.map((result) => result.status)).toEqual([
      "fulfilled",
      "rejected",
    ]);
    expect(files.snapshot()["report.csv"]).toContain("North");
    expect(files.snapshot()["exploreda.eda"]).toContain("source @north");
  });

  it("keeps the file when two calls send the same rows, and both of two files", async () => {
    const files = memoryProjectFiles();
    const results = await Promise.allSettled([
      addData(files, { path: "same.csv", rows: CSV, source: "north" }),
      addData(files, { path: "same.csv", rows: CSV, source: "south" }),
      addData(files, { path: "other.csv", rows: CSV }),
    ]);
    expect(results.map((result) => result.status)).toEqual([
      "fulfilled",
      "rejected",
      "fulfilled",
    ]);
    const saved = files.snapshot();
    expect(saved["same.csv"]).toBe(CSV);
    expect(saved["exploreda.eda"]).toContain("source @north path=same.csv");
    expect(saved["exploreda.eda"]).toContain("source @other path=other.csv");
  });

  it("starts no second project when the project file moves during the call", async () => {
    const text = "project @shop\n\nsource @old path=old.csv\n";
    // The file moves before the tool reads it, or between that and the save.
    for (const movesOn of ["read", "write"] as const) {
      const files = memoryProjectFiles({ "exploreda.eda": text });
      const move = async (path: string) => {
        if (path !== "exploreda.eda" || !files.snapshot()[path]) return;
        await files.remove(path, textVersion(text));
        await files.write(
          ".exploreda/project.eda",
          text,
          textVersion(undefined)
        );
      };
      const moving: typeof files = {
        ...files,
        read: async (path) => {
          if (movesOn === "read") await move(path);
          return files.read(path);
        },
        write: async (path, next, version) => {
          if (movesOn === "write") await move(path);
          return files.write(path, next, version);
        },
      };
      await expect(
        addData(moving, { path: "new.csv", rows: CSV })
      ).rejects.toThrow(/moved or removed/);
      expect(files.snapshot()).toEqual({ ".exploreda/project.eda": text });
    }
  });

  it("keeps the file a moved project got from a call with the same rows", async () => {
    const files = memoryProjectFiles({ "exploreda.eda": "project @shop\n" });
    let raced = false;
    const racing: typeof files = {
      ...files,
      write: async (path, next, version) => {
        if (path === "exploreda.eda" && !raced) {
          raced = true;
          await files.write(
            ".exploreda/project.eda",
            "project @shop\n\nsource @first path=new.csv\n",
            textVersion(undefined)
          );
          await files.remove("exploreda.eda", textVersion("project @shop\n"));
        }
        return files.write(path, next, version);
      },
    };
    await expect(
      addData(racing, { path: "new.csv", rows: CSV, source: "second" })
    ).rejects.toThrow(/moved or removed/);
    expect(files.snapshot()["new.csv"]).toBe(CSV);
  });

  it("starts no second project when another program's new one moves", async () => {
    const files = memoryProjectFiles();
    let raced = false;
    const racing: typeof files = {
      ...files,
      write: async (path, next, version) => {
        if (path !== "exploreda.eda" || raced) {
          return files.write(path, next, version);
        }
        raced = true;
        const other = "project @shop\n";
        await files.write(path, other, textVersion(undefined));
        await files.write(path, next, version).finally(async () => {
          await files.remove(path, textVersion(other));
          await files.write(
            ".exploreda/project.eda",
            other,
            textVersion(undefined)
          );
        });
      },
    };
    await expect(
      addData(racing, { path: "new.csv", rows: CSV })
    ).rejects.toThrow(/moved or removed/);
    expect(files.snapshot()).toEqual({
      ".exploreda/project.eda": "project @shop\n",
    });
  });

  it("says which rows had more values than the header has names", async () => {
    const added = await addData(memoryProjectFiles(), {
      path: "sales.csv",
      rows: "id,region\nA,East\nB,West,5\nC,West,6\n",
    });
    expect(added.rows).toBe(3);
    expect(added.notes).toEqual([
      "Row 2 and 1 more has more values than the header has fields, so the extra values are left out.",
    ]);
  });

  it("starts an empty folder from rows, ready to chart", async () => {
    const files = memoryProjectFiles();
    const added = await addData(files, { path: "data/sales.csv", rows: CSV });
    expect(added).toMatchObject({
      saved: "data/sales.csv",
      source: "sales",
      projectPath: "exploreda.eda",
      rows: 2,
    });
    expect(added.fields.map((field) => field.name)).toContain("sales.region");
    const analysis = await writeEda(files, {
      path: "sales.eda",
      text: "eda query=sales\nrow sales.region\n",
    });
    expect(analysis).toMatchObject({ complete: true, charts: 1 });
  });

  it("fetches an address through a redirect and records where it came from", async () => {
    const files = memoryProjectFiles();
    await addData(
      files,
      { path: "sales.csv", url: `${base}/moved` },
      { now: new Date("2026-11-22T12:00:00Z") }
    );
    expect(files.snapshot()["exploreda.eda"]).toContain(
      `# sales.csv fetched from ${base}/sales.csv on 2026-11-22\nsource @sales path=sales.csv`
    );
  });

  it("refuses a page, a redirect loop, an oversized file, and a slow one, writing nothing", async () => {
    for (const [route, reason] of [
      ["/page", /web page/],
      ["/loop", /redirects more than/],
      ["/huge", /over the 100 MB limit/],
      ["/slow", /didn't answer within/],
    ] as const) {
      const files = memoryProjectFiles();
      await expect(
        addData(
          files,
          { path: "x.csv", url: `${base}${route}` },
          { timeoutMs: 300 }
        )
      ).rejects.toThrow(reason);
      expect(files.snapshot()).toEqual({});
    }
  });

  it("charts a data file already in the folder, and refuses a bad source ID first", async () => {
    const files = memoryProjectFiles({ "sales.csv": CSV });
    await expect(
      addData(files, { path: "sales.csv", source: "Bad Name!" })
    ).rejects.toThrow(/isn't an ID/);
    expect(Object.keys(files.snapshot())).toEqual(["sales.csv"]);
    const added = await addData(files, { path: "sales.csv" });
    expect(added).toMatchObject({ source: "sales", rows: 2 });
    expect(files.snapshot()["sales.csv"]).toBe(CSV);
    await expect(addData(files, { path: "sales.csv" })).rejects.toThrow(
      /already source sales/
    );
  });
});
