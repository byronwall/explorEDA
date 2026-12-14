import { act, render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { DataLayerProvider, useDataLayer } from "@/providers/DataLayerProvider";
import { parseExpression } from "@/lib/calculations/parser/semantics";

describe("field settings provider", () => {
  it("keeps raw rows while sharing converted values with calculations and restore", async () => {
    const data = [
      { revenue: "12.5", region: 1 },
      { revenue: "NA", region: "1" },
      { revenue: "bad", region: 2 },
    ];
    let latest: any;
    function Probe() {
      latest = {
        data: useDataLayer((state) => state.data),
        rawData: useDataLayer((state) => state.rawData),
        update: useDataLayer((state) => state.updateFieldSettings),
        addCalculation: useDataLayer((state) => state.addCalculation),
        getColumnData: useDataLayer((state) => state.getColumnData),
        save: useDataLayer((state) => state.saveAnalysisToStructure),
        restore: useDataLayer((state) => state.restoreAnalysisFromStructure),
      };
      return null;
    }

    render(
      <DataLayerProvider data={data} charts={[]}>
        <Probe />
      </DataLayerProvider>
    );

    await act(async () => {
      await latest.addCalculation({
        resultColumnName: "double",
        expression: parseExpression("revenue * 2"),
      });
      latest.update("revenue", { type: "numeric", nullTokens: ["NA"] });
    });

    expect(latest.rawData[0].revenue).toBe("12.5");
    expect(latest.rawData[1].revenue).toBe("NA");
    expect(latest.data.map((row: any) => row.revenue)).toEqual([
      12.5,
      undefined,
      undefined,
    ]);
    expect(latest.getColumnData("double")).toMatchObject({ 0: 25 });
    expect(latest.getColumnData("double")[1]).toBeUndefined();

    const saved = latest.save();
    expect(saved.data.map((row: any) => row.revenue)).toEqual([
      "12.5",
      "NA",
      "bad",
    ]);
    expect(saved.settings.fieldSettings?.revenue).toMatchObject({
      type: "numeric",
    });

    await act(async () => latest.restore(saved));
    expect(latest.data.map((row: any) => row.revenue)).toEqual([
      12.5,
      undefined,
      undefined,
    ]);
  });

  it("previews a host-declared number with the type Apply uses", async () => {
    const data = [
      {},
      { x: undefined },
      { x: null },
      { x: "" },
      { x: "   " },
      { x: "NA" },
      { x: "oops" },
      { x: Infinity },
      { x: 0 },
      { x: false },
      { x: "12.5" },
      { x: "2025-02-30" },
    ];
    let latest: any;
    function Probe() {
      latest = useDataLayer((state) => state);
      return null;
    }
    render(
      <DataLayerProvider data={data} charts={[]} fieldTypes={{ x: "number" }}>
        <Probe />
      </DataLayerProvider>
    );

    // An Automatic type with only a missing token.
    const draft = { nullTokens: ["NA"] };
    const preview = latest.getFieldConversionPreview("x", draft);
    expect(preview).toMatchObject({
      inferredType: "numeric",
      effectiveType: "numeric",
      validCount: 2,
      missingCount: 6,
      failedCount: 4,
    });

    await act(async () => latest.updateFieldSettings("x", draft));
    const profile = latest.fieldProfiles.find((p: any) => p.name === "x");
    expect(profile.dataType).toBe(preview.effectiveType);
    const applied = latest.data.filter((row: any) => row.x != null);
    expect(applied.map((row: any) => row.x)).toEqual([0, 12.5]);
    expect(applied).toHaveLength(preview.validCount);
  });

  it("keeps a number input through save, reopen, and new rows", async () => {
    let latest: any;
    let reported: any;
    function Probe() {
      latest = {
        data: useDataLayer((state) => state.data),
        update: useDataLayer((state) => state.updateFieldSettings),
      };
      return null;
    }
    const view = (rows: Array<Record<string, string>>, savedData?: any) => (
      <DataLayerProvider
        data={rows}
        charts={[]}
        savedData={savedData}
        onStateChange={(state) => (reported = state)}
      >
        <Probe />
      </DataLayerProvider>
    );
    const amounts = () => latest.data.map((row: any) => row.amount);

    const { rerender, unmount } = render(
      view([{ amount: "1.234,50" }, { amount: "12" }])
    );
    await act(async () =>
      latest.update("amount", { type: "numeric", numberInput: "comma-dot" })
    );
    expect(amounts()).toEqual([1234.5, 12]);
    expect(reported.fieldSettings.amount.numberInput).toBe("comma-dot");

    // A refresh: new rows with the settings the host last saw.
    rerender(view([{ amount: "2.000,25" }, { amount: "1,5" }], reported));
    expect(amounts()).toEqual([2000.25, 1.5]);

    unmount();
    render(view([{ amount: "9.999" }], JSON.parse(JSON.stringify(reported))));
    expect(amounts()).toEqual([9999]);
  });

  it("converts and re-profiles a field when it is the only converting setting", async () => {
    let latest: any;
    function Probe() {
      latest = {
        data: useDataLayer((state) => state.data),
        profiles: useDataLayer((state) => state.fieldProfiles),
        update: useDataLayer((state) => state.updateFieldSettings),
      };
      return null;
    }
    render(
      <DataLayerProvider
        data={[{ revenue: "12.5" }, { revenue: "7" }]}
        charts={[]}
      >
        <Probe />
      </DataLayerProvider>
    );
    await act(async () => latest.update("revenue", { type: "numeric" }));
    expect(latest.data.map((row: any) => row.revenue)).toEqual([12.5, 7]);
    const profile = latest.profiles.find((p: any) => p.name === "revenue");
    expect(profile.dataType).toBe("numeric");
  });
});
