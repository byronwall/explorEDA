import {
  memoryProjectFiles,
  projectFileText,
  readProjectFolder,
  textVersion,
  type AnalysisProject,
  type MemoryProjectFiles,
} from "exploreda";
import { describe, expect, it } from "vitest";
import {
  chartDataFile,
  addDatabaseSources,
  createAnalysis,
  openView,
  removeSource,
  renameAnalysis,
  replaceDatabaseSource,
} from "./projectActions";

const SALES = "order_id,region,revenue\nA1,West,10\nA2,East,20\n";

describe("project actions", () => {
  it("never names a new analysis after the project's own text", async () => {
    const files = memoryProjectFiles({
      "data/sales.csv": SALES,
      "exploreda.eda": "project @shop\n\nsource @sales path=data/sales.csv\n",
    });
    const folder = await readProjectFolder(files);
    const path = await createAnalysis(files, folder, {
      name: "Exploreda",
      queryId: "sales",
    });
    expect(path).not.toBe("exploreda.eda");
    expect(files.snapshot()["exploreda.eda"]).toBe(
      "project @shop\n\nsource @sales path=data/sales.csv\n"
    );
  });

  it("charts a data file in a folder with no project yet", async () => {
    const files = memoryProjectFiles({ "data/sales.csv": SALES });
    const path = await chartDataFile(files, await readProjectFolder(files), {
      dataPath: "data/sales.csv",
      projectName: "Shop",
      layout: "visible",
    });
    expect(path).toBe("sales.eda");
    expect(files.snapshot()["exploreda.eda"]).toBe(
      "project @shop\n\nsource @sales path=data/sales.csv\n"
    );
    const folder = await readProjectFolder(files);
    expect(folder.problems).toEqual([]);
    expect(folder.analyses[0]!.result.views[0]!.queryId).toBe("sales");
    expect(folder.analyses[0]!.result.name).toBe("Sales");
    // It opens on a summary of the fields.
    expect(
      folder.analyses[0]!.result.views[0]!.settings.charts.map(
        (chart) => chart.type
      )
    ).toEqual(["summary"]);
  });

  // Two tabs read the folder, then both act on it at the same moment.
  const twoTabs = async (seed: Record<string, string>) => {
    const files = memoryProjectFiles(seed);
    const folder = await readProjectFolder(files);
    return { files, folder };
  };
  const chart = (dataPath: string) => ({
    dataPath,
    projectName: "shop",
    layout: "visible" as const,
  });

  it("keeps both sources when two tabs chart data files at once", async () => {
    for (const project of [
      {},
      { "exploreda.eda": "project @shop\n" },
    ] as Record<string, string>[]) {
      const { files, folder } = await twoTabs({
        ...project,
        "east/sales.csv": SALES,
        "west/sales.csv": SALES,
        "stock.csv": SALES,
      });
      const paths = await Promise.all([
        chartDataFile(files, folder, chart("east/sales.csv")),
        chartDataFile(files, folder, chart("west/sales.csv")),
        chartDataFile(files, folder, chart("stock.csv")),
      ]);
      expect(new Set(paths).size).toBe(3);
      const next = await readProjectFolder(files);
      expect(next.problems).toEqual([]);
      expect(Object.values(next.paths).sort()).toEqual([
        "east/sales.csv",
        "stock.csv",
        "west/sales.csv",
      ]);
    }
  });

  it("keeps a source another tab added when a view brings a new query", async () => {
    const { files, folder } = await twoTabs({
      "exploreda.eda": "project @shop\n\nsource @sales path=sales.csv\n",
      "sales.csv": SALES,
      "stock.csv": SALES,
    });
    await chartDataFile(files, folder, chart("stock.csv"));
    const sales = folder.project.queries.find((item) => item.id === "sales")!;
    const project = {
      ...folder.project,
      queries: [
        ...folder.project.queries,
        { ...sales, id: "west", name: "West" },
      ],
    };
    await openView(files, folder, {
      view: { id: "v", name: "West", queryId: "west" },
      name: "West",
      project,
      context: folder.project,
      layout: "visible",
    });
    const next = await readProjectFolder(files);
    expect(next.problems).toEqual([]);
    expect(Object.keys(next.paths).sort()).toEqual(["sales", "stock"]);
    expect(next.project.queries.map((item) => item.id)).toContain("west");
  });

  it("leaves a source's SQL file alone when another tab took its ID", async () => {
    const { files, folder } = await twoTabs({
      "exploreda.eda":
        "project @shop\n\nconnection @app driver=sqlite path=app.db\n",
    });
    const add = (sql: string) =>
      addDatabaseSources(files, folder, {
        sources: [
          {
            sourceId: "plays",
            database: { connection: "app", sql, sqlFile: "queries/plays.sql" },
          },
        ],
        main: "plays",
        projectName: "shop",
        layout: "visible",
      });
    await add("SELECT a FROM plays");
    await expect(add("SELECT b FROM plays")).rejects.toThrow(
      "already has a source named plays"
    );
    expect(files.snapshot()["queries/plays.sql"]).toBe("SELECT a FROM plays\n");
  });

  it("keeps a hidden project's text in .exploreda", async () => {
    const files = memoryProjectFiles({ "sales.csv": SALES });
    await chartDataFile(files, await readProjectFolder(files), {
      dataPath: "sales.csv",
      projectName: "shop",
      layout: "hidden",
    });
    expect(Object.keys(files.snapshot()).sort()).toEqual([
      ".exploreda/project.eda",
      "sales.csv",
      "sales.eda",
    ]);
  });

  it("creates and renames an analysis", async () => {
    const files = memoryProjectFiles({ "sales.csv": SALES });
    await chartDataFile(files, await readProjectFolder(files), {
      dataPath: "sales.csv",
      projectName: "shop",
      layout: "visible",
    });
    const created = await createAnalysis(
      files,
      await readProjectFolder(files),
      {
        name: "Regional mix",
        queryId: "sales",
      }
    );
    expect(created).toBe("regional-mix.eda");
    const renamed = await renameAnalysis(
      files,
      await readProjectFolder(files),
      {
        path: created,
        name: "West vs $$ East",
      }
    );
    expect(renamed).toBe("west-vs-east.eda");
    expect(files.snapshot()["regional-mix.eda"]).toBeUndefined();
    const folder = await readProjectFolder(files);
    expect(
      folder.analyses.find((analysis) => analysis.path === renamed)!.result.name
    ).toBe("West vs $$ East");
  });

  it("never replaces a file made under the next free name since the folder was read", async () => {
    const files = memoryProjectFiles({
      "data/sales.csv": SALES,
      "exploreda.eda": "project @shop\n\nsource @sales path=data/sales.csv\n",
      "sales.eda": "eda query=sales\n",
    });
    // The page's list of the folder; the files below are made after it.
    const folder = await readProjectFolder(files);
    const theirs = "eda query=sales\n# another program's work\n";
    const outside = (path: string) => files.editOutside(path, theirs);

    // Save as analysis, from a source explorer or a panel.
    outside("sales-2.eda");
    const saved = await openView(files, folder, {
      view: { id: "v", name: "Sales", queryId: "sales" },
      name: "Sales",
      layout: "visible",
    });
    expect(saved).toBe("sales-3.eda");

    outside("mix.eda");
    expect(
      await createAnalysis(files, folder, { name: "Mix", queryId: "sales" })
    ).toBe("mix-2.eda");

    outside("west.eda");
    expect(
      await renameAnalysis(files, folder, { path: "sales.eda", name: "West" })
    ).toBe("west-2.eda");

    outside("sales.eda");
    expect(
      await chartDataFile(files, folder, {
        dataPath: "data/sales.csv",
        projectName: "shop",
        layout: "visible",
      })
    ).toBe("sales-2-2.eda");

    // A rename whose first name is taken never lands on the file's own
    // path: that file is removed after the rename.
    files.editOutside("mix-2.eda", 'dashboard "Mix"\neda query=sales\n');
    files.editOutside("mix.eda", theirs);
    const stale = {
      ...folder,
      analyses: [{ ...folder.analyses[0]!, path: "mix-2.eda" }],
    };
    const moved = await renameAnalysis(files, stale, {
      path: "mix-2.eda",
      name: "Mix",
    });
    expect(moved).toBe("mix-3.eda");
    expect(files.snapshot()[moved]).toBe('dashboard "Mix"\neda query=sales\n');

    for (const path of ["sales-2.eda", "mix.eda", "west.eda", "sales.eda"]) {
      expect(files.snapshot()[path]).toBe(theirs);
    }
  });

  /** Runs `outside` once, just before `path` is removed. */
  function beforeRemove(
    files: MemoryProjectFiles,
    path: string,
    outside: () => void
  ): MemoryProjectFiles {
    let done = false;
    return {
      ...files,
      remove: async (item, ...rest) => {
        if (item === path && !done) {
          done = true;
          outside();
        }
        return files.remove(item, ...rest);
      },
    };
  }

  it("renames nothing when another program saves the file meanwhile", async () => {
    const files = memoryProjectFiles({
      "sales.csv": SALES,
      "exploreda.eda": "project @shop\n\nsource @sales path=sales.csv\n",
      "sales.eda": 'eda query=sales\ndashboard "Sales"\n',
    });
    // As an editor saves: it empties the file, then writes the new text.
    const racing = beforeRemove(files, "sales.eda", () =>
      files.editOutside("sales.eda", "")
    );
    const before = files.snapshot();
    await expect(
      renameAnalysis(racing, await readProjectFolder(files), {
        path: "sales.eda",
        name: "West",
      })
    ).rejects.toThrow("sales.eda changed on disk, so it wasn't renamed.");
    expect(files.snapshot()).toEqual({ ...before, "sales.eda": "" });
  });

  it("keeps an analysis someone starts to edit while its source is removed", async () => {
    const files = memoryProjectFiles({
      "exploreda.eda":
        "project @shop\n\nconnection @app driver=sqlite path=app.db\n",
    });
    const path = await addDatabaseSources(
      files,
      await readProjectFolder(files),
      {
        sources: [
          { sourceId: "plays", database: { connection: "app", table: "p" } },
        ],
        main: "plays",
        projectName: "shop",
        layout: "visible",
      }
    );
    const theirs = "eda query=plays\n# mine now\n";
    const racing = beforeRemove(files, path, () =>
      files.editOutside(path, theirs)
    );
    await removeSource(racing, await readProjectFolder(files), "plays");
    expect(files.snapshot()[path]).toBe(theirs);
  });

  it("never writes over a query file that holds other text", async () => {
    const seed = {
      "exploreda.eda":
        "project @shop\n\nconnection @app driver=sqlite path=app.db\n",
    };
    const files = memoryProjectFiles(seed);
    const folder = await readProjectFolder(files);
    // An editor saves the file after the page read the folder.
    files.editOutside("queries/plays.sql", "SELECT theirs\n");
    await addDatabaseSources(files, folder, {
      sources: [
        {
          sourceId: "plays",
          database: {
            connection: "app",
            sql: "SELECT mine",
            sqlFile: "queries/plays.sql",
          },
        },
      ],
      main: "plays",
      projectName: "shop",
      layout: "visible",
    });
    expect(files.snapshot()["queries/plays.sql"]).toBe("SELECT theirs\n");
    // The source reads the query it was added with, not the other text.
    const next = await readProjectFolder(files);
    expect(next.databases.plays).toMatchObject({
      sql: "SELECT mine\n",
      sqlFile: "queries/plays-2.sql",
    });
  });

  it("removes an unread database source and its untouched analysis", async () => {
    const project =
      "project @shop\n\nconnection @app driver=sqlite path=app.db\n";
    const files = memoryProjectFiles({
      "exploreda.eda": project,
      "kept.eda": 'eda query=plays\ndashboard "Mine"\n',
    });
    await addDatabaseSources(files, await readProjectFolder(files), {
      sources: [
        { sourceId: "plays", database: { connection: "app", table: "plays" } },
      ],
      main: "plays",
      projectName: "shop",
      layout: "visible",
    });
    files.editOutside("gone.eda", 'eda query=plays\ndashboard "Gone"\n');
    const folder = await readProjectFolder(files);
    // Another tab removes an analysis after the page read the folder.
    files.editOutside("gone.eda", undefined);
    await removeSource(files, folder, "plays");
    expect(files.snapshot()).toEqual({
      "exploreda.eda": project,
      "kept.eda": 'eda query=plays\ndashboard "Mine"\n',
    });
  });

  it("removes a source only while its lines are the ones the page shows", async () => {
    const before =
      "project @shop\n\nconnection @app driver=sqlite path=app.db\n\nsource @plays db=app table=p\n";
    const files = memoryProjectFiles({ "exploreda.eda": before });
    const folder = await readProjectFolder(files);
    // An editor corrects the source after the page read the folder.
    const corrected = before.replace("table=p", "table=plays limit=50");
    files.editOutside("exploreda.eda", corrected);
    await expect(removeSource(files, folder, "plays")).rejects.toThrow(
      "exploreda.eda changed on disk, so plays wasn't removed."
    );
    expect(files.snapshot()).toEqual({ "exploreda.eda": corrected });

    // A change to other lines doesn't stop it, and stays.
    const others = `${before}\n# a note\n`;
    files.editOutside("exploreda.eda", others);
    await removeSource(files, folder, "plays");
    expect(files.snapshot()["exploreda.eda"]).toBe(
      others.replace("\nsource @plays db=app table=p\n", "")
    );

    // The page's own save since it read the folder is text it shows.
    files.editOutside("exploreda.eda", corrected);
    await removeSource(files, folder, "plays", corrected);
    expect(files.snapshot()["exploreda.eda"]).not.toContain("@plays");

    // A correction inside the source's block counts too.
    const block = before.replace(
      "table=p\n",
      "table=p {\n  field id number\n  field song text\n}\n"
    );
    files.editOutside("exploreda.eda", block.replace("song text", "song date"));
    await expect(removeSource(files, folder, "plays", block)).rejects.toThrow(
      "plays wasn't removed"
    );
    files.editOutside("exploreda.eda", block);
    await removeSource(files, folder, "plays", block);
    expect(files.snapshot()["exploreda.eda"]).toBe(
      before.replace("\nsource @plays db=app table=p\n", "")
    );
  });

  it("replaces a source in one change, or leaves it as it was", async () => {
    const project =
      "project @shop\n\nconnection @app driver=sqlite path=app.db\n";
    const before = `${project}\nsource @plays db=app table=p\n`;
    const after = `${project}\nsource @plays db=app sql=@queries/plays.sql\n`;
    const mine = 'eda query=plays\ndashboard "Mine"\n';
    let refused = "";
    const files = memoryProjectFiles(
      { "exploreda.eda": before, "plays.eda": mine, "mix.eda": mine },
      { refuse: (path) => path === refused }
    );
    const folder = await readProjectFolder(files);
    const replace = () =>
      replaceDatabaseSource(files, folder, {
        sourceId: "plays",
        database: {
          connection: "app",
          sql: "SELECT id FROM p",
          sqlFile: "queries/plays.sql",
        },
        projectName: "shop",
      });

    // Whichever file can't be written, the source stays.
    for (const path of ["queries/plays.sql", "plays-2.eda", "exploreda.eda"]) {
      refused = path;
      await expect(replace()).rejects.toThrow(path);
      expect(files.snapshot()["exploreda.eda"]).toBe(before);
      expect(files.snapshot()).not.toHaveProperty("plays-2.eda");
    }
    refused = "";

    // Another tab removed the source, or an editor corrected it.
    for (const theirs of [project, before.replace("table=p", "table=plays")]) {
      files.editOutside("exploreda.eda", theirs);
      await expect(replace()).rejects.toThrow(
        "exploreda.eda changed on disk, so plays wasn't replaced."
      );
      expect(files.snapshot()["exploreda.eda"]).toBe(theirs);
    }

    // An analysis that is gone by then doesn't stop it.
    files.editOutside("exploreda.eda", before);
    files.editOutside("mix.eda", undefined);
    expect(await replace()).toBe("plays-2.eda");
    expect(files.snapshot()).toMatchObject({
      "exploreda.eda": after,
      "plays.eda": mine,
      "queries/plays.sql": "SELECT id FROM p\n",
    });

    // The analysis it made is untouched, so the next change opens it again.
    const next = await readProjectFolder(files);
    const database = { connection: "app", table: "p" };
    const again = { sourceId: "plays", database, projectName: "shop" };
    expect(await replaceDatabaseSource(files, next, again)).toBe("plays-2.eda");
    expect(files.snapshot()["exploreda.eda"]).toBe(before);
  });

  it("changes nothing when an analysis can't be read", async () => {
    const files = memoryProjectFiles({
      "exploreda.eda":
        "project @shop\n\nconnection @app driver=sqlite path=app.db\n",
    });
    const database = { connection: "app", table: "p" };
    await addDatabaseSources(files, await readProjectFolder(files), {
      sources: [{ sourceId: "plays", database }],
      main: "plays",
      projectName: "shop",
      layout: "visible",
    });
    files.editOutside("zed.eda", 'eda query=plays\ndashboard "Zed"\n');
    const folder = await readProjectFolder(files);
    const before = files.snapshot();
    for (const failing of ["plays.eda", "zed.eda"]) {
      const flaky = {
        ...files,
        read: async (path: string) => {
          if (path === failing) throw new Error("too many open files");
          return files.read(path);
        },
      };
      await expect(removeSource(flaky, folder, "plays")).rejects.toThrow();
      await expect(
        replaceDatabaseSource(flaky, folder, {
          sourceId: "plays",
          database: { ...database, limit: 5 },
          projectName: "shop",
        })
      ).rejects.toThrow("too many open files");
      expect(files.snapshot()).toEqual(before);
    }
  });

  it("adds several tables with one analysis, of the main table", async () => {
    const files = memoryProjectFiles({
      "exploreda.eda":
        "project @shop\n\nconnection @app driver=sqlite path=app.db\n",
    });
    const path = await addDatabaseSources(
      files,
      await readProjectFolder(files),
      {
        sources: [
          { sourceId: "item", database: { connection: "app", table: "item" } },
          {
            sourceId: "sales",
            database: { connection: "app", table: "sales", limit: 200000 },
          },
        ],
        main: "sales",
        projectName: "shop",
        layout: "visible",
      }
    );
    expect(path).toBe("sales.eda");
    const text = files.snapshot()["exploreda.eda"]!;
    expect(text).toContain("source @item db=app table=item");
    expect(text).toContain("source @sales db=app table=sales limit=200000");
    expect(Object.keys(files.snapshot()).sort()).toEqual([
      "exploreda.eda",
      "sales.eda",
    ]);
  });

  describe("joins added from the app", () => {
    const tables = {
      "exploreda.eda": [
        "project @retail",
        "",
        "source @sales path=sales.csv",
        "",
        "source @item path=item.csv",
        "",
        'relate @sales-item sales.item_sk -> item.i_item_sk "Sales to Item"',
        "",
      ].join("\n"),
      "sales.csv": "ticket,item_sk,price\n1,10,5\n2,11,7\n3,10,2\n",
      "item.csv": "i_item_sk,category\n10,Music\n11,Sports\n",
      "sales.eda": 'eda query=sales\ndashboard "Sales"\n',
    };
    /** The project with a lookup of Item on a query that reads Sales. */
    const withLookup = (
      project: AnalysisProject,
      queryId: string
    ): AnalysisProject => ({
      ...project,
      queries: project.queries.map((query) =>
        query.id === queryId
          ? {
              ...query,
              steps: [
                ...query.steps,
                {
                  id: "item",
                  kind: "lookup",
                  inputStepId: query.outputStepId,
                  relationshipId: "sales-item",
                  as: "item",
                  inputFieldId: "sales.item_sk",
                },
              ],
              outputStepId: "item",
            }
          : query
      ),
    });

    it("writes a lookup on a table's own query as a query block", async () => {
      const files = memoryProjectFiles(tables);
      const folder = await readProjectFolder(files);
      const text = projectFileText(folder, withLookup(folder.project, "sales"));
      expect(text).toMatch(
        /\nquery @sales glyph=\S+ \{\n {2}source sales\n {2}lookup item via=sales-item on=sales\.item_sk\n\}/
      );
      await files.write("exploreda.eda", text, textVersion(folder.projectText));
      const next = await readProjectFolder(files);
      expect(next.problems).toEqual([]);
      // The analysis that read the table now has Item's fields.
      expect(
        next.project.queries
          .find((query) => query.id === "sales")!
          .steps.map((step) => step.kind)
      ).toEqual(["source", "lookup"]);
    });

    it("keeps a person's comments when a view brings a new query", async () => {
      const written = tables["exploreda.eda"]
        .replace(
          "source @item",
          "# Item comes from the warehouse\nsource @item"
        )
        .replace("\nrelate", "\n\n# checked by hand\nrelate");
      const files = memoryProjectFiles({ ...tables, "exploreda.eda": written });
      const folder = await readProjectFolder(files);
      const copyTo = async (id: string) => {
        const sales = folder.project.queries.find((q) => q.id === "sales")!;
        const project = {
          ...folder.project,
          queries: [...folder.project.queries, { ...sales, id, name: id }],
          relationships: [
            ...folder.project.relationships,
            { ...folder.project.relationships[0]!, id: `link-${id}`, name: id },
          ],
        };
        await openView(files, folder, {
          view: { id: "v", name: id, queryId: id },
          name: id,
          project,
          context: folder.project,
          layout: "visible",
        });
        return project;
      };
      const project = await copyTo("west");
      const text = files.snapshot()["exploreda.eda"]!;
      expect(text.startsWith(written)).toBe(true);
      const next = await readProjectFolder(files);
      expect(next.problems).toEqual([]);
      // It reads as the project the view brought.
      expect(projectFileText(next, next.project)).toBe(
        projectFileText(folder, project)
      );
      // The page's folder is behind the text now, and that changes nothing.
      await copyTo("east");
      const both = files.snapshot()["exploreda.eda"]!;
      expect(both.startsWith(text)).toBe(true);
      expect(
        (await readProjectFolder(files)).project.queries.map((q) => q.id)
      ).toEqual(expect.arrayContaining(["west", "east"]));
    });

    it("opens a new query's view as its own analysis", async () => {
      const files = memoryProjectFiles(tables);
      const folder = await readProjectFolder(files);
      const query = {
        id: "sales-2",
        name: "Sales with Item",
        glyph: "◇",
        frameLabel: "Sales",
        steps: [{ id: "sales", kind: "source" as const, sourceId: "sales" }],
        outputStepId: "sales",
      };
      const project = withLookup(
        { ...folder.project, queries: [...folder.project.queries, query] },
        "sales-2"
      );
      const path = await openView(files, folder, {
        view: { id: "v", name: "Sales with Item", queryId: "sales-2" },
        name: "Sales with Item",
        project,
        layout: "visible",
      });
      expect(path).toBe("sales-with-item.eda");
      expect(files.snapshot()[path]).toMatch(/^eda query=sales-2\n/);
      const next = await readProjectFolder(files);
      expect(next.problems).toEqual([]);
      expect(next.analyses.map((item) => item.result.name)).toContain(
        "Sales with Item"
      );
      expect(files.snapshot()["exploreda.eda"]).toContain(
        'query @sales-2 "Sales with Item" glyph=◇ frame=Sales {\n  source sales\n  lookup item via=sales-item on=sales.item_sk\n}'
      );
    });
  });
});
