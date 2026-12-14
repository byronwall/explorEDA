import { act, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { ChartSettings, type ChartConfig } from "@/chart/index";
import { SAMPLE_ROWS } from "@/chart/samples";
import { registerAllCharts } from "@/charts/registerAllCharts";
import { widthEdges, type WidthBinning } from "./histogramBins";

registerAllCharts();

beforeAll(() => {
  Element.prototype.scrollIntoView = () => {};
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
});

const prices = SAMPLE_ROWS.map((row) => row.Price);

/** Rows per bin of `[k × width, (k + 1) × width)`, keyed by k × width. */
function truth(width: number) {
  const counts = new Map<number, number>();
  for (const price of prices) {
    const start = Math.floor(price / width) * width;
    counts.set(start, (counts.get(start) ?? 0) + 1);
  }
  return counts;
}

/** Counts per drawn bin, keyed by its lower edge, from the saved edges. */
function drawn(binning: WidthBinning) {
  const result = widthEdges(binning);
  if (!("edges" in result)) throw new Error(result.problem);
  const { edges } = result;
  const counts = new Map<number, number>();
  let outside = 0;
  for (const price of prices) {
    const index = edges.findIndex(
      (edge, i) =>
        i < edges.length - 1 &&
        price >= edge &&
        (price < edges[i + 1]! || i === edges.length - 2)
    );
    if (index < 0) outside++;
    else counts.set(edges[index]!, (counts.get(edges[index]!) ?? 0) + 1);
  }
  return { edges, counts, outside };
}

function Host({ onChange }: { onChange: (config: ChartConfig) => void }) {
  const [config, setConfig] = useState<ChartConfig>({
    type: "bar",
    field: "Price",
  });
  return (
    <ChartSettings
      data={SAMPLE_ROWS}
      config={config}
      onConfigChange={(next) => {
        onChange(next);
        setConfig(next);
      }}
    />
  );
}

async function typeWidth(text: string) {
  const onChange = vi.fn();
  render(<Host onChange={onChange} />);
  act(() => fireEvent.click(screen.getByRole("radio", { name: "Width" })));
  await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
  const input = screen.getByRole("textbox", { name: "Bin width" });
  act(() => {
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: text } });
    fireEvent.blur(input);
  });
  await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
  const config = onChange.mock.calls.at(-1)![0] as {
    histogram?: { binning?: WidthBinning };
  };
  return config.histogram!.binning!;
}

describe("typing a histogram bin width", () => {
  it.each([2, 7])(
    "bins every Price at width %i as the raw rows do",
    async (width) => {
      const binning = await typeWidth(String(width));
      expect(binning.width).toBe(width);
      const { edges, counts, outside } = drawn(binning);
      expect(outside).toBe(0);
      expect(counts).toEqual(truth(width));
      // The range covers the values and no more than one bin past them.
      expect(edges[0]).toBeLessThanOrEqual(Math.min(...prices));
      expect(edges[0]! + width).toBeGreaterThan(Math.min(...prices));
      expect(edges.at(-1)).toBeGreaterThanOrEqual(Math.max(...prices));
      expect(edges.at(-1)! - width).toBeLessThan(Math.max(...prices));
    }
  );
});
