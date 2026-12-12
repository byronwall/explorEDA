import { render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ExplorEdaProject } from "@/components/ExplorEdaProject";
import { QuerySummary } from "@/components/QuerySummary";
import {
  memoryProjectFiles,
  readAnalysisText,
  readProjectFolder,
} from "@/lib/project";

beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(private callback: ResizeObserverCallback) {}
      observe(target: Element) {
        this.callback(
          [
            {
              target,
              contentRect: { width: 1200 } as DOMRectReadOnly,
            } as ResizeObserverEntry,
          ],
          this as unknown as ResizeObserver
        );
      }
      unobserve() {}
      disconnect() {}
    }
  );
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => vi.unstubAllGlobals());

// Codes look like numbers but are declared text, as a run ID is.
const PROJECT = `project @shop

source @items key=code path=data/items.csv {
  field code "Item code" string
  field qty "Quantity" number
  field sold "Sold on" date
}
`;
const ITEMS =
  "code,qty,sold\n101,2,2025-01-03\n102,3,2025-01-04\n103,,2025-01-09\n";

/**
 * Each field's summary line: its name, type, range, and missing count. A
 * workspace also names the source a field comes from; the card names it once.
 */
const fieldLines = (container: HTMLElement) =>
  [...container.querySelectorAll(".eda-summary-table [aria-label]")]
    .map((element) => element.getAttribute("aria-label")!.split("; from ")[0]!)
    .filter((label) => /: (Text|Number|Date)/.test(label))
    .sort();

it("describes a query's fields as a view of that query does", async () => {
  const folder = await readProjectFolder(
    memoryProjectFiles({ "exploreda.eda": PROJECT, "data/items.csv": ITEMS })
  );
  const { project, tables } = folder;

  const card = render(
    <QuerySummary
      project={project}
      tables={tables}
      queryId="items"
      height={400}
    />
  );
  const summary = fieldLines(card.container);
  expect(summary).toHaveLength(3);
  expect(summary.find((line) => line.startsWith("Item code"))).toMatch(
    /^Item code: Text/
  );
  card.unmount();

  const settings = readAnalysisText("summary @fields title=Fields\n", {
    project,
    tables,
    defaultQueryId: "items",
  }).views[0]!.settings;
  const view = render(
    <ExplorEdaProject
      project={project}
      tables={tables}
      view={{ id: "items", name: "Items", queryId: "items", settings }}
      onProjectChange={vi.fn()}
    />
  );
  await waitFor(() => expect(fieldLines(view.container)).toHaveLength(3));
  expect(fieldLines(view.container)).toEqual(summary);
});

it("applies a view's field settings and stops at a row limit", async () => {
  const folder = await readProjectFolder(
    memoryProjectFiles({ "exploreda.eda": PROJECT, "data/items.csv": ITEMS })
  );
  const { project, tables } = folder;
  const named = render(
    <QuerySummary
      project={project}
      tables={tables}
      queryId="items"
      fieldSettings={{ "items.qty": { label: "Units sold" } }}
      height={400}
    />
  );
  expect(
    fieldLines(named.container).some((line) =>
      line.startsWith("Units sold: Number")
    )
  ).toBe(true);
  named.unmount();

  const capped = render(
    <QuerySummary
      project={project}
      tables={tables}
      queryId="items"
      maxRows={2}
      height={400}
    />
  );
  expect(capped.container.textContent).toContain(
    "3 rows: too many to summarize here."
  );
  expect(capped.container.querySelector(".eda-summary-table")).toBeNull();
});

it("stops at the row limit before a step builds past it", async () => {
  // 20 orders × 30 items each: the expand builds 600 rows, the filter keeps 1.
  const orders = ["orderId"];
  const items = ["itemId,orderId"];
  for (let order = 0; order < 20; order++) {
    orders.push(`o${order}`);
    for (let item = 0; item < 30; item++)
      items.push(`i${order}-${item},o${order}`);
  }
  const text = `project @wide

source @orders key=orderId path=data/orders.csv {
  field orderId string
}

source @items key=itemId path=data/items.csv {
  field itemId string
  field orderId string
}

relate @item-order items.orderId -> orders.orderId

query @one-item "One item" glyph=O {
  source @one-orders orders
  expand @one-expand item via=item-order
  filter @one-filter item.itemId = i3-4
}
`;
  const folder = await readProjectFolder(
    memoryProjectFiles({
      "exploreda.eda": text,
      "data/orders.csv": orders.join("\n") + "\n",
      "data/items.csv": items.join("\n") + "\n",
    })
  );
  const { project, tables } = folder;
  const open = render(
    <QuerySummary
      project={project}
      tables={tables}
      queryId="one-item"
      height={400}
    />
  );
  expect(fieldLines(open.container).length).toBeGreaterThan(0);
  open.unmount();

  const capped = render(
    <QuerySummary
      project={project}
      tables={tables}
      queryId="one-item"
      maxRows={100}
      height={400}
    />
  );
  expect(capped.container.textContent).toContain("600 rows");
  expect(capped.container.textContent).toContain("too many to summarize here");
  expect(capped.container.querySelector(".eda-summary-table")).toBeNull();
});

it("shows a missing count as plain text, since the card filters nothing", async () => {
  const folder = await readProjectFolder(
    memoryProjectFiles({ "exploreda.eda": PROJECT, "data/items.csv": ITEMS })
  );
  const { project, tables } = folder;
  const card = render(
    <QuerySummary
      project={project}
      tables={tables}
      queryId="items"
      height={400}
    />
  );
  const missing = card.container.querySelector(".eda-summary-missing");
  expect(missing?.textContent).toMatch(/^1/);
  expect(missing?.querySelector("button")).toBeNull();
  expect(card.container.querySelector("[data-filterable]")).toBeNull();
  expect(
    [...card.container.querySelectorAll("button, [tabindex]")].filter((node) =>
      /Show only rows/.test(node.getAttribute("aria-label") ?? "")
    )
  ).toHaveLength(0);
});
