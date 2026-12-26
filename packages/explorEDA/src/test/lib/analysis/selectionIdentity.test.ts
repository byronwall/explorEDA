import { beforeAll, describe, expect, it } from "vitest";
import { registerAllCharts } from "@/charts/registerAllCharts";
import {
  decodeAnalysisRowKeys,
  encodeAnalysisRowKeys,
  unresolvedAnalysisRowKeys,
} from "@/components/project/analysisRowKeys";
import {
  resolveSourceRow,
  sourceRowIdentities,
} from "@/components/project/sourceRowIdentity";
import { incompatibleSettingsFields } from "@/components/project/settingsCompatibility";
import { applyFilter } from "@/hooks/applyFilter";
import { compileDocument } from "@/lib/dsl/compile";
import { readProjectFolder } from "@/lib/project/folder";
import { memoryProjectFiles } from "@/lib/project/files";
import { evaluateAnalysisQuery } from "@/lib/analysis/evaluateProject";
import { initializeData } from "@/providers/lib/dataLayerState";
import type {
  AnalysisProject,
  AnalysisSourceRow,
  SourceDefinition,
} from "@/types/AnalysisProject";
import type { Filter } from "@/types/FilterTypes";
import { DEFAULT_SCATTER_SETTINGS } from "@/utils/defaultSettings";
import {
  selectionIdentityLedger,
  selectionIdentitySettings,
} from "./selectionIdentityFixture";

// Cases from the R077 selection identity research (byronwall/explorEDA#484).
// Every record carries a logicalId so membership is checked exactly.
const rows = selectionIdentityLedger;
const source: SourceDefinition = {
  id: "records",
  name: "Records",
  glyph: "R",
  entityKey: "key",
  fields: [],
};

function members(data: AnalysisSourceRow[], filter: Filter) {
  return initializeData(data)
    .dataWithIds.filter((row) => applyFilter(row.__ID, filter))
    .map((row) => row.logicalId);
}

beforeAll(() => registerAllCharts());

describe("project row keys for every filter owner", () => {
  const refs = sourceRowIdentities(source, rows);
  const encoded = encodeAnalysisRowKeys(
    selectionIdentitySettings(),
    new Map(refs.map((item, index) => [index, item.ref.rowKey]))
  );
  const reversed = [...rows].reverse();
  const decoded = decodeAnalysisRowKeys(
    encoded,
    new Map(
      sourceRowIdentities(source, reversed).map((item, index) => [
        item.ref.rowKey,
        index,
      ])
    )
  );

  it("keeps chart and Rows filters on their records after reversal", () => {
    expect(members(reversed, decoded.charts[0]!.filters[0]!)).toEqual([
      "L10",
      "L05",
      "L02",
    ]);
    expect(members(reversed, decoded.rowsSettings!.filters[0]!)).toEqual([
      "L10",
      "L08",
      "L04",
    ]);
  });

  it("keeps workspace and chart-local filters on their records after reversal", () => {
    expect(members(reversed, decoded.workspaceFilters![0]!)).toEqual([
      "L12",
      "L10",
      "L01",
    ]);
    expect(members(reversed, decoded.charts[0]!.localFilters![0]!)).toEqual([
      "L12",
      "L10",
      "L01",
    ]);
  });

  it("reports unresolved keys from every owner", () => {
    const missing = decodeAnalysisRowKeys(encoded, new Map());
    expect(unresolvedAnalysisRowKeys(missing)).toHaveLength(12);
    expect(members(reversed, missing.workspaceFilters![0]!)).toEqual([]);
  });

  it("leaves value filters on other fields alone", () => {
    const settings = selectionIdentitySettings();
    settings.workspaceFilters = [
      { type: "value", field: "cohort", values: ["keep"] },
    ];
    const round = decodeAnalysisRowKeys(
      encodeAnalysisRowKeys(settings, new Map()),
      new Map()
    );
    expect(round.workspaceFilters).toEqual(settings.workspaceFilters);
  });
});

describe("a file whose key is missing or repeats", () => {
  // Two trips are alike in every column, so no column names a row.
  const lines = ["Air,4", "Ground,30", "Ground,26", "Ground,30"];
  const read = async (
    body: string[],
    { header = "service,hours", key = "" } = {}
  ) => {
    const { project, tables } = await readProjectFolder(
      memoryProjectFiles({
        "exploreda.eda": `project @p\n\nsource @trips ${key} path=trips.csv\n`,
        "trips.csv": `${[header, ...body].join("\n")}\n`,
      })
    );
    const source = project.sources[0]!;
    const { rows, diagnostics } = evaluateAnalysisQuery(
      project,
      tables,
      "trips"
    );
    expect(diagnostics.length > 0).toBe(key !== "");
    expect(new Set(rows.map((row) => row.key)).size).toBe(rows.length);
    return { source, table: tables.trips!, rows };
  };
  /** Hours of the rows a selection of `picked` finds after each new file. */
  const found = async (picked: number, bodies: string[][], key?: string) => {
    const { settings } = compileDocument("table @t", { rows: [{ a: 1 }] });
    settings.charts[0]!.filters = [
      { type: "value", field: "__ID", values: [picked] },
    ];
    let { rows } = await read(lines, { key });
    let shown = settings;
    for (const body of bodies) {
      const saved = encodeAnalysisRowKeys(
        shown,
        new Map(rows.map((row, index) => [index, row.key]))
      );
      ({ rows } = await read(body, { key }));
      shown = decodeAnalysisRowKeys(
        saved,
        new Map(rows.map((row, index) => [row.key, index]))
      );
    }
    const [filter] = shown.charts[0]!.filters;
    return {
      hours: rows
        .filter((_, index) => applyFilter(index, filter!))
        .map((row) => row.values["trips.hours"]),
      missing: unresolvedAnalysisRowKeys(shown).length,
    };
  };

  it("keeps a selection on its record through a new order", async () => {
    expect(await found(2, [[...lines].reverse()])).toEqual({
      hours: [26],
      missing: 0,
    });
    expect(await found(3, [["Sea,90", ...lines]])).toEqual({
      hours: [30],
      missing: 0,
    });
  });

  it("reports a record that is gone or changed, and picks no other", async () => {
    const none = { hours: [], missing: 1 };
    expect(
      await found(2, [["Air,4", "Ground,30", "Sea,9", "Ground,30"]])
    ).toEqual(none);
    // One of the two like trips is left, so the second one is gone.
    expect(await found(3, [lines.slice(0, 3)])).toEqual(none);
  });

  it("finds a record saved while it was gone, once it is back", async () => {
    const files = [["Ground,1", "Ground,2"], [...lines].reverse()];
    const back = { hours: [26], missing: 0 };
    expect(await found(2, files)).toEqual(back);
    expect(await found(2, files, "key=service")).toEqual(back);
  });

  it("reports a record when the columns change, since values can trade places", async () => {
    // Renamed, the columns sort the other way round.
    const twins = ["1,2", "2,1"];
    const before = await read(twins, { header: "a,b" });
    const after = await read(twins, { header: "z,b" });
    const keys = new Set(before.rows.map((row) => row.key));
    expect(after.rows.filter((row) => keys.has(row.key))).toEqual([]);
  });

  it("finds a source reference by content, not by row number", async () => {
    const before = await read(lines);
    const after = await read([...lines].reverse());
    expect(
      resolveSourceRow(
        after.source,
        after.table,
        before.rows[2]!.sourceRows[0]!
      ).row
    ).toMatchObject({ row_number: 2, hours: 26 });
  });
});

describe("settings fields a query result lacks", () => {
  it("names a field only a workspace filter reads", () => {
    const settings = selectionIdentitySettings();
    settings.charts = [];
    settings.rowsSettings = undefined;
    settings.workspaceFilters = [
      { type: "value", field: "cohort", values: ["keep"] },
    ];
    expect(incompatibleSettingsFields(settings, new Set(["key"]))).toEqual([
      "cohort",
    ]);
  });

  it("does not count the row-position field", () => {
    const settings = selectionIdentitySettings();
    settings.charts = [{ ...DEFAULT_SCATTER_SETTINGS, id: "C", filters: [] }];
    expect(incompatibleSettingsFields(settings, new Set(["key"]))).toEqual([]);
  });
});

describe("source references", () => {
  it("finds a keyed record again after reversal", () => {
    const ref = sourceRowIdentities(source, rows)[1]!.ref;
    expect(resolveSourceRow(source, [...rows].reverse(), ref).row).toBe(
      rows[1]
    );
  });

  it("reads a key ending in :row:N as a key, not a position", () => {
    const special = rows.map((row, index) =>
      index === 1 ? { ...row, key: "tag:row:9" } : row
    );
    const ref = sourceRowIdentities(source, special)[1]!.ref;
    expect(ref.rowKey).toBe("records:string:tag:row:9");
    expect(resolveSourceRow(source, special, ref).row?.logicalId).toBe("L02");
    expect(
      resolveSourceRow(source, [...special].reverse(), ref).row?.logicalId
    ).toBe("L02");
  });

  it("finds a record whose key repeats by its content", () => {
    const withFields = {
      ...source,
      fields: [{ id: "logicalId", name: "Logical ID" }],
    };
    const duplicate = rows.map((row, index) =>
      index === 8 ? { ...row, key: 303 } : row
    );
    const ref = sourceRowIdentities(withFields, duplicate)[9]!.ref;
    const find = (table: AnalysisSourceRow[]) =>
      resolveSourceRow(withFields, table, ref);
    expect(find(duplicate).row?.logicalId).toBe("L10");
    expect(find([...duplicate].reverse()).row?.logicalId).toBe("L10");
    expect(find(duplicate.filter((_, index) => index !== 9))).toEqual({
      issue: "unresolved",
    });
  });

  it("does not read a position from another source's reference", () => {
    expect(
      resolveSourceRow(source, rows, {
        sourceId: "records",
        rowKey: "other:row:1",
      })
    ).toEqual({ issue: "unresolved" });
  });
});

describe("expansion output keys", () => {
  it("gives distinct parent and child pairs distinct keys", () => {
    const project: AnalysisProject = {
      id: "r077",
      version: 1,
      sources: [
        {
          ...source,
          fields: [
            { id: "key", name: "Key" },
            { id: "join", name: "Join" },
          ],
        },
        {
          id: "children",
          name: "Children",
          glyph: "C",
          entityKey: "key",
          fields: [
            { id: "key", name: "Key" },
            { id: "join", name: "Join" },
          ],
        },
      ],
      relationships: [
        {
          id: "r",
          name: "Match",
          from: { sourceId: "records", fieldId: "join" },
          to: { sourceId: "children", fieldId: "join" },
          cardinality: "one-to-many",
        },
      ],
      queries: [
        {
          id: "q",
          name: "Expansion",
          glyph: "E",
          frameLabel: "Rows",
          steps: [
            { id: "s", kind: "source", sourceId: "records" },
            {
              id: "e",
              kind: "expand",
              inputStepId: "s",
              relationshipId: "r",
              as: "child",
            },
          ],
          outputStepId: "e",
        },
      ],
    };
    const result = evaluateAnalysisQuery(
      project,
      {
        records: [
          { key: "x", join: "a" },
          { key: "x:children:string:y", join: "b" },
        ],
        children: [
          { key: "y:children:string:z", join: "a" },
          { key: "z", join: "b" },
        ],
      },
      "q"
    );
    expect(result.rows).toHaveLength(2);
    expect(new Set(result.rows.map((row) => row.key)).size).toBe(2);
  });
});
