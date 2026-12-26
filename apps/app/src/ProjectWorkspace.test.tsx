import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { memoryProjectFiles } from "exploreda";
import { evaluateAnalysisQuery } from "exploreda/analysis";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { App } from "./App";
import type { AppFiles } from "./httpFiles";

const exampleDir = path.resolve(
  __dirname,
  "../../../packages/explorEDA/examples/shop"
);

/** The shop example project, as the files of a folder. */
function shopFiles(): Record<string, string> {
  const files: Record<string, string> = {};
  const walk = (directory: string, prefix: string) => {
    for (const name of readdirSync(directory)) {
      const full = path.join(directory, name);
      const relative = prefix ? `${prefix}/${name}` : name;
      if (statSync(full).isDirectory()) walk(full, relative);
      else files[relative] = readFileSync(full, "utf8");
    }
  };
  walk(exampleDir, "");
  return files;
}

/** The folder app over files in memory, saving as soon as it can. */
function openApp(
  initial: Record<string, string>,
  /** Waited on before each listing of the folder, to hold a reload. */
  beforeList?: () => Promise<void> | undefined,
  /** Waited on after a file is read, to hold its text back. */
  afterRead?: (path: string) => Promise<void> | undefined,
  { refuse, watch }: { refuse?: () => boolean; watch?: AppFiles["watch"] } = {}
) {
  const memory = memoryProjectFiles(initial, { refuse });
  const files: AppFiles = {
    ...memory,
    ...(watch ? { watch } : {}),
    list: async () => {
      await beforeList?.();
      return memory.list();
    },
    read: async (path) => {
      const text = await memory.read(path);
      await afterRead?.(path);
      return text;
    },
    info: async () => ({
      name: "shop",
      root: "",
      version: "test",
      layout: "visible" as const,
    }),
    config: async () => ({ theme: "light" as const }),
    setConfig: async () => ({ theme: "light" as const }),
  };
  render(<App files={files} />);
  return memory;
}

const button = (name: string | RegExp) =>
  screen.findByRole<HTMLButtonElement>("button", { name });

/** How many charts the grid shows. */
const chartCount = () => document.querySelectorAll("[data-chart-id]").length;

/** Queries the worker holds until the test lets them finish. */
let held: Array<() => void> | undefined;

/** The query worker, answering in the page as the real one does apart. */
class PageWorker {
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  private tables: Parameters<typeof evaluateAnalysisQuery>[1] = {};
  terminate() {}
  postMessage(request: {
    type: string;
    tables?: Parameters<typeof evaluateAnalysisQuery>[1];
    requestId?: number;
    project?: Parameters<typeof evaluateAnalysisQuery>[0];
    queryId?: string;
    bindings?: Parameters<typeof evaluateAnalysisQuery>[3];
  }) {
    if (request.type === "sources") {
      this.tables = request.tables!;
      return;
    }
    const tables = this.tables;
    const answer = () => {
      let data: unknown;
      try {
        data = {
          type: "result",
          requestId: request.requestId,
          evaluation: evaluateAnalysisQuery(
            request.project!,
            tables,
            request.queryId!,
            request.bindings
          ),
        };
      } catch (error) {
        data = {
          type: "error",
          requestId: request.requestId,
          message: error instanceof Error ? error.message : String(error),
        };
      }
      this.onmessage?.({ data } as MessageEvent);
    };
    if (held) held.push(answer);
    else setTimeout(answer);
  }
}

beforeAll(() => {
  vi.stubGlobal("Worker", PageWorker);
  // jsdom has no layout: every measured element is a wide desktop's.
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(private callback: ResizeObserverCallback) {}
      observe() {
        this.callback(
          [
            {
              contentRect: { width: 1200, height: 800 },
            } as ResizeObserverEntry,
          ],
          this as unknown as ResizeObserver
        );
      }
      unobserve() {}
      disconnect() {}
    }
  );
  // jsdom has no scrolling; a new chart scrolls into view.
  Element.prototype.scrollIntoView = () => {};
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
  }));
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  held = undefined;
});

describe("undo in the folder app", () => {
  it("opens a layout with a gap without an Undo step, and keeps Redo after an Undo", async () => {
    const memory = openApp({
      ...shopFiles(),
      "orders.eda": `eda query=order-lines
dashboard "Orders"
row customer.region title="By region" at=0,10,12,5
`,
    });
    await screen.findByText("By region");
    // The grid lifts the chart to the top. That is not an edit.
    expect((await button("Undo")).disabled).toBe(true);

    fireEvent.click(await button("Duplicate By region"));
    await waitFor(() => expect(chartCount()).toBe(2));
    // Nor does the next edit write where the grid put it.
    await waitFor(() =>
      expect(memory.snapshot()["orders.eda"]).toMatch(
        /title="By region" at=0,10,12,5\nrow .*title="By region"/
      )
    );
    fireEvent.click(await button("Undo"));
    await waitFor(() => expect(chartCount()).toBe(1));
    expect((await button("Redo")).disabled).toBe(false);
    expect((await button("Undo")).disabled).toBe(true);
    // The file is as it was written by hand.
    expect(memory.snapshot()["orders.eda"]).toContain("at=0,10,12,5");
  });

  it("names the charts a save's file will skip, until they open again", async () => {
    openApp(shopFiles());
    await waitFor(() => expect(chartCount()).toBe(7));
    fireEvent.click(await button("Query"));
    fireEvent.keyDown(
      await screen.findByRole("combobox", { name: "Query for this view" }),
      { key: "ArrowDown" }
    );
    fireEvent.click(await screen.findByRole("option", { name: "Products" }));
    fireEvent.click(
      await screen.findByRole(
        "button",
        { name: "Saved, but 6 items won't reopen" },
        { timeout: 3000 }
      )
    );
    const list = await screen.findByRole("dialog", { name: /won't reopen/ });
    expect(list.textContent).toContain("Overview: row customer.region");

    fireEvent.click(await button("Undo"));
    await screen.findByText("Saved to the folder", {}, { timeout: 3000 });
  });

  it("saves an edit made while another file's outside change is read", async () => {
    let pause: Promise<void> | undefined;
    const memory = openApp(shopFiles(), () => pause);
    await waitFor(() => expect(chartCount()).toBe(7));
    const orders = memory.snapshot()["orders.eda"];

    let resume = () => {};
    pause = new Promise<void>((resolve) => (resume = resolve));
    memory.editOutside(
      "products.eda",
      `${memory.snapshot()["products.eda"]}# a note\n`
    );
    // The reload waits on the folder. The page still takes an edit.
    fireEvent.click(await button("Duplicate Orders by region"));
    await waitFor(() => expect(chartCount()).toBe(8));
    pause = undefined;
    resume();

    await screen.findByText(/changed on disk/);
    await waitFor(() => expect(chartCount()).toBe(8));
    expect(memory.snapshot()["orders.eda"]).not.toBe(orders);
  });

  it("reloads once for an outside change, and saves an edit made after it", async () => {
    const gates: Array<() => void> = [];
    let hold = false;
    const memory = openApp(shopFiles(), () =>
      hold ? new Promise<void>((resolve) => gates.push(resolve)) : undefined
    );
    await waitFor(() => expect(chartCount()).toBe(7));

    hold = true;
    const before = memory.snapshot()["orders.eda"]!;
    const outside = before.replace("Orders by region", "Renamed outside");
    memory.editOutside("orders.eda", outside);
    // An edit to the file that just changed: the outside text wins.
    fireEvent.click(await button("Duplicate Orders by region"));
    await waitFor(() => expect(gates.length).toBe(1));
    gates.shift()!();
    await screen.findByText("Renamed outside");
    expect(chartCount()).toBe(7);

    // The page shows the new file. An edit to it now is saved.
    fireEvent.click(await button("Duplicate Renamed outside"));
    await waitFor(() => expect(chartCount()).toBe(8));
    await waitFor(
      () => expect(memory.snapshot()["orders.eda"]).not.toBe(outside),
      { timeout: 3000 }
    );
    expect(gates.length).toBe(0);
  });

  it("saves a chart title still being typed when another file's change is read", async () => {
    const memory = openApp(shopFiles());
    const title = await screen.findByText("Orders by region");
    fireEvent.mouseDown(title, { button: 0, detail: 2 });
    fireEvent.change(await screen.findByLabelText("Chart title"), {
      target: { value: "Orders by area" },
    });
    memory.editOutside(
      "products.eda",
      `${memory.snapshot()["products.eda"]}# a note\n`
    );
    await screen.findByText(/changed on disk/);
    await screen.findByText("Orders by area");
    expect(memory.snapshot()["orders.eda"]).toContain("Orders by area");
  });

  it("saves an axis limit still being typed when another file's change is read", async () => {
    const memory = openApp(shopFiles());
    await screen.findByText("Order size");
    const band = await waitFor(() => {
      const found = [...document.querySelectorAll("[data-chart-id]")]
        .find((chart) => chart.textContent?.includes("Order size"))
        ?.querySelector('[data-axis-edit="x"]');
      expect(found).toBeTruthy();
      return found!;
    });
    fireEvent.doubleClick(band);
    fireEvent.change(await screen.findByLabelText("X minimum"), {
      target: { value: "50" },
    });
    memory.editOutside(
      "products.eda",
      `${memory.snapshot()["products.eda"]}# a note\n`
    );
    await screen.findByText(/changed on disk/);
    expect(memory.snapshot()["orders.eda"]).toMatch(/Order size.*50/s);
  });

  it("keeps a notebook's open edits when another file's change is read", async () => {
    // A notebook draws its charts once it has a width, which jsdom lacks.
    vi.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(900);
    const memory = openApp({
      ...shopFiles(),
      "notes.eda.md":
        "# Notes\n\n```eda query=order-lines\nhist @size orders.amount title=Size\n```\n",
    });
    fireEvent.click(await button(/^notes/i));
    const domain = () =>
      document
        .querySelector('[data-axis-edit="x"]')
        ?.getAttribute("data-domain");
    await waitFor(() => expect(domain()).toBeTruthy());
    fireEvent.doubleClick(document.querySelector('[data-axis-edit="x"]')!);
    fireEvent.change(await screen.findByLabelText("X minimum"), {
      target: { value: "50" },
    });
    // The person looks at the chart for a while, with the editor open.
    const now = performance.now.bind(performance);
    const later = vi
      .spyOn(performance, "now")
      .mockImplementation(() => now() + 60_000);
    const change = () =>
      memory.editOutside(
        "products.eda",
        `${memory.snapshot()["products.eda"]}# a note\n`
      );
    change();
    await screen.findByText(/changed on disk/);
    await waitFor(() => expect(domain()).toMatch(/^50,/));
    later.mockRestore();
    expect(memory.snapshot()["notes.eda.md"]).toContain("x.min=50");

    // Text typed less than a moment ago, which the editor still holds.
    fireEvent.click(await button("Edit text"));
    const text = await waitFor(() => {
      const found = document.querySelector("textarea");
      expect(found).toBeTruthy();
      return found!;
    });
    fireEvent.change(text, { target: { value: "# Typed" } });
    change();
    await screen.findByRole("heading", { name: "Typed" });
    expect(memory.snapshot()["notes.eda.md"]).toContain("# Typed");
  });

  it("says that a file changed while an edit can't save, and reloads once it can", async () => {
    let refuse = true;
    const memory = openApp(shopFiles(), undefined, undefined, {
      refuse: () => refuse,
    });
    await waitFor(() => expect(chartCount()).toBe(7));
    fireEvent.click(await button("Duplicate Orders by region"));
    await screen.findByText(/Couldn't save/, undefined, { timeout: 3000 });
    memory.editOutside(
      "products.eda",
      `${memory.snapshot()["products.eda"]}# a note\n`
    );
    await screen.findByText(
      /^products.eda changed on disk\. The project reloads once/
    );
    expect(chartCount()).toBe(8);
    // An action that can't run now says so, and still names the file.
    fireEvent.click(await button("New analysis"));
    fireEvent.change(await screen.findByPlaceholderText("Revenue by region"), {
      target: { value: "Fresh" },
    });
    fireEvent.click(await button("Create"));
    await screen.findByText(
      /the folder wasn't read again\. products.eda changed on disk\./
    );

    refuse = false;
    fireEvent.click(await button("Duplicate Orders by channel"));
    await screen.findByText(
      "products.eda changed on disk, so the project reloaded.",
      undefined,
      { timeout: 3000 }
    );
    await waitFor(() => expect(chartCount()).toBe(9));
  });

  it("finds what changed while no change was reported", async () => {
    let gap = () => {};
    const memory = openApp(shopFiles(), undefined, undefined, {
      watch: (_onChange, onGap) => {
        gap = onGap!;
        return () => {};
      },
    });
    await waitFor(() => expect(chartCount()).toBe(7));
    // The page's own rename and save are no outside change, so its Undo
    // steps stay.
    const menu = await button("More for Orders");
    fireEvent.keyDown(menu, { key: "Enter" });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Rename" }));
    const name = await screen.findByLabelText("New name for Orders");
    fireEvent.change(name, { target: { value: "Receipts" } });
    fireEvent.submit(name.closest("form")!);
    await screen.findByText(/^Renamed orders.eda/);
    const renamed = memory.snapshot()["receipts.eda"];
    fireEvent.click(await button("Duplicate Orders by region"));
    await waitFor(
      () => expect(memory.snapshot()["receipts.eda"]).not.toBe(renamed),
      { timeout: 3000 }
    );
    gap();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByText(/changed on disk/)).toBeNull();
    expect((await button("Undo")).disabled).toBe(false);

    memory.editOutside(
      "data/orders.csv",
      shopFiles()["data/orders.csv"]!.split("\n").slice(0, 5).join("\n")
    );
    memory.editOutside("notes.eda.md", "# Notes\n");
    gap();
    await screen.findByText(
      "data/orders.csv and 1 other file changed on disk, so the project reloaded."
    );
    expect(chartCount()).toBe(8);
  });

  it("checks a gap in the reports after the page has opened", async () => {
    let gap = () => {};
    let open: (() => void) | undefined;
    const memory = openApp(
      shopFiles(),
      undefined,
      // The first read of this file holds its text back.
      (path) =>
        path === "orders.eda" && !open
          ? new Promise<void>((resolve) => (open = resolve))
          : undefined,
      {
        watch: (_onChange, onGap) => {
          gap = onGap!;
          return () => {};
        },
      }
    );
    await waitFor(() => expect(open).toBeTruthy());
    memory.editOutside(
      "orders.eda",
      shopFiles()["orders.eda"]!.replace("Orders by region", "Outside")
    );
    gap();
    await new Promise((resolve) => setTimeout(resolve, 50));
    open!();
    await screen.findByText("Outside");
  });

  it("reads the folder again after a read that failed, and says so when it can't", async () => {
    let failures = 0;
    const memory = openApp(shopFiles(), () =>
      failures-- > 0
        ? Promise.reject(new Error("The disk is busy."))
        : undefined
    );
    await screen.findByText("Orders by region");
    const rename = (from: string, to: string) =>
      memory.editOutside(
        "orders.eda",
        memory.snapshot()["orders.eda"]!.replace(from, to)
      );
    failures = 1;
    rename("Orders by region", "Second try");
    await screen.findByText("Second try");

    failures = 2;
    rename("Second try", "Not read");
    await screen.findByText(/couldn't be read again: The disk is busy/);
    expect(screen.queryByText("Not read")).toBeNull();
    // The page is behind the file, so an edit asks for the folder again.
    fireEvent.click(await button("Duplicate Second try"));
    await screen.findByText("Not read");
    expect(screen.queryByText(/couldn't be read again/)).toBeNull();
  });

  it("ends on an outside change that lands while an action's reload reads the folder", async () => {
    let release = () => {};
    let slow = false;
    let reads = 0;
    const memory = openApp(
      { ...shopFiles(), "extra.csv": "id,size\n1,2\n" },
      undefined,
      // The action's reload gets this file's text late.
      (path) => {
        if (path === "orders.eda") reads += 1;
        if (!slow || path !== "orders.eda") return undefined;
        slow = false;
        return new Promise<void>((resolve) => (release = resolve));
      }
    );
    await screen.findByText("Orders by region");
    slow = true;
    fireEvent.click(await button("Chart extra.csv"));
    await waitFor(() => expect(slow).toBe(false));
    const orders = memory.snapshot()["orders.eda"]!;
    memory.editOutside(
      "orders.eda",
      orders.replace("Orders by region", "Renamed outside")
    );
    // The outside change's reload waits, or this older text would end last.
    const started = reads;
    await new Promise((resolve) => setTimeout(resolve));
    expect(reads).toBe(started);
    release();
    // The action's reload opens what it made.
    await waitFor(() =>
      expect(
        document.querySelector(".app-row-main[aria-current]")?.textContent
      ).toBe("Extra")
    );
    const analyses = screen.getByRole("navigation", { name: /^Analyses/ });
    fireEvent.click(within(analyses).getByRole("button", { name: "Orders" }));
    await screen.findByText("Renamed outside");
  });

  it("keeps an edit to a file whose outside change an action's reload already showed", async () => {
    const gates: Array<() => void> = [];
    let hold = false;
    const memory = openApp(
      { ...shopFiles(), "extra.csv": "id,size\n1,2\n" },
      () =>
        hold ? new Promise<void>((resolve) => gates.push(resolve)) : undefined
    );
    await screen.findByText("Orders by region");
    hold = true;
    fireEvent.click(await button("Chart extra.csv"));
    await waitFor(() => expect(gates.length).toBe(1));
    const orders = memory.snapshot()["orders.eda"]!;
    memory.editOutside(
      "orders.eda",
      orders.replace("Orders by region", "Renamed outside")
    );
    gates.shift()!();
    await waitFor(() =>
      expect(
        document.querySelector(".app-row-main[aria-current]")?.textContent
      ).toBe("Extra")
    );
    const analyses = screen.getByRole("navigation", { name: /^Analyses/ });
    fireEvent.click(within(analyses).getByRole("button", { name: "Orders" }));
    const title = await screen.findByText("Renamed outside");
    fireEvent.mouseDown(title, { button: 0, detail: 2 });
    const input = await screen.findByLabelText("Chart title");
    fireEvent.change(input, { target: { value: "Renamed here" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await screen.findByText("Renamed here");
    hold = false;
    gates.shift()?.();
    await waitFor(
      () => expect(memory.snapshot()["orders.eda"]).toContain("Renamed here"),
      { timeout: 3000 }
    );
    expect(screen.getByText("Renamed here")).toBeTruthy();
  });

  it("keeps a formula that was typed and not applied", async () => {
    openApp(shopFiles());
    fireEvent.click(await button("Duplicate Orders by region"));
    await waitFor(() => expect(chartCount()).toBe(8));

    fireEvent.click(await button("Calculations"));
    fireEvent.click(await button("New calculation"));
    fireEvent.change(await screen.findByLabelText("Field name"), {
      target: { value: "Doubled" },
    });
    const formula = screen.getByLabelText("Formula");
    fireEvent.change(formula, { target: { value: '["orders.amount"] * 2' } });
    fireEvent.click(
      within(formula.closest("form")!).getByRole("button", { name: "Close" })
    );

    fireEvent.click(await button("Undo"));
    await waitFor(() => expect(chartCount()).toBe(7));
    if (!screen.queryByRole("button", { name: "New calculation" })) {
      fireEvent.click(await button("Calculations"));
    }
    fireEvent.click(await button("New calculation"));
    expect(
      (await screen.findByLabelText<HTMLTextAreaElement>("Formula")).value
    ).toBe('["orders.amount"] * 2');
  });

  it("shows a new calculation's formula, not an old draft of its name", async () => {
    const memory = openApp(shopFiles());
    const editor = async (name: string, formula: string) => {
      if (!screen.queryByRole("button", { name: "New calculation" })) {
        fireEvent.click(await button("Calculations"));
      }
      fireEvent.click(await button("New calculation"));
      fireEvent.change(await screen.findByLabelText("Field name"), {
        target: { value: name },
      });
      fireEvent.change(screen.getByLabelText("Formula"), {
        target: { value: formula },
      });
      const create = await button(/Create calculation/);
      await waitFor(() => expect(create.disabled).toBe(false));
      fireEvent.click(create);
      await waitFor(() =>
        expect(memory.snapshot()["orders.eda"]).toContain(formula)
      );
    };
    await editor("Tripled", '["orders.amount"] * 2');
    // An edit to it that is closed without Apply stays as a draft.
    const formula = screen.getByLabelText<HTMLTextAreaElement>("Formula");
    fireEvent.change(formula, { target: { value: '["orders.amount"] * 3' } });
    fireEvent.click(
      within(formula.closest("form")!).getByRole("button", { name: "Close" })
    );
    fireEvent.click(await button("Undo"));
    await waitFor(() =>
      expect(memory.snapshot()["orders.eda"]).not.toContain("Tripled")
    );

    await editor("Tripled", '["orders.amount"] * 10');
    expect(screen.getByLabelText<HTMLTextAreaElement>("Formula").value).toBe(
      '["orders.amount"] * 10'
    );
  });
});

/** Opens a source from the rail's Data list. */
async function explore(name: string) {
  const data = (await screen.findByRole("heading", { name: "Data" })).closest(
    "section"
  )!;
  fireEvent.click(await within(data).findByRole("button", { name }));
}

describe("the source explorer", () => {
  it("names its query without offering another, unlike a saved analysis", async () => {
    openApp(shopFiles());
    fireEvent.click(await button("Query"));
    const picker = await screen.findByRole<HTMLButtonElement>("combobox", {
      name: "Query for this view",
    });
    expect(picker.disabled).toBe(false);

    await explore("Customers");
    await screen.findByText("Fields");
    fireEvent.click(await button("Query"));
    await screen.findByRole("button", { name: "Copy query to a new view" });
    expect(
      screen.queryByRole("combobox", { name: "Query for this view" })
    ).toBeNull();
  });

  const SALES = "order_id,customer,revenue\nA1,C1,10\nA2,C2,20\nA3,C1,5\n";
  const CUSTOMERS = "id,tier\nC1,Gold\nC2,Silver\n";
  const PROJECT = `project @shop

source @sales path=data/sales.csv
source @customers key=id path=data/customers.csv

relate @sale-customer sales.customer -> customers.id

query @sales "Sales" glyph=S {
  source sales
  lookup customer via=sale-customer
}
`;
  /** The fields the Rows table lists, by its column headers. */
  const rowsColumns = () =>
    [
      ...document.querySelectorAll(
        '[data-chart-id="rows"] [role="columnheader"], [data-chart-id="rows"] th'
      ),
    ].map((header) => header.textContent);

  it("lists the query's fields in Rows when the query returns no rows", async () => {
    openApp({
      "data/sales.csv": SALES,
      "exploreda.eda": `project @shop

source @sales path=data/sales.csv

query @sales "Sales" glyph=S {
  source sales
  filter @chosen sales.customer = $customer
}

param @customer string required
`,
    });
    await explore("Sales");
    await screen.findByText("Fields");
    expect(rowsColumns().join(" ")).toMatch(/revenue/i);
  });

  it("starts a draft over when a column it reads is renamed outside the app", async () => {
    const memory = openApp({
      "data/sales.csv": SALES,
      "data/customers.csv": CUSTOMERS,
      "exploreda.eda": PROJECT,
    });
    await explore("Sales");
    await waitFor(() => expect(rowsColumns().join(" ")).toMatch(/tier/i));
    // An edit makes a draft that reads customer.tier in its Rows table.
    fireEvent.click(await button("Duplicate Fields"));
    await waitFor(() => expect(chartCount()).toBe(3));

    memory.editOutside(
      "data/customers.csv",
      CUSTOMERS.replace("tier", "level")
    );
    await screen.findByText(/changed on disk/);
    await waitFor(() => expect(rowsColumns().join(" ")).toMatch(/level/i));
    expect(rowsColumns().join(" ")).not.toMatch(/tier/i);
    expect(chartCount()).toBe(2);
  });

  it("keeps a draft when the source's columns only move", async () => {
    const memory = openApp({
      "data/sales.csv": SALES,
      "data/customers.csv": CUSTOMERS,
      "exploreda.eda": PROJECT,
    });
    await explore("Sales");
    fireEvent.click(await button("Duplicate Fields"));
    await waitFor(() => expect(chartCount()).toBe(3));

    memory.editOutside("data/customers.csv", "tier,id\nGold,C1\nSilver,C2\n");
    await screen.findByText(/changed on disk/);
    await waitFor(() => expect(rowsColumns().join(" ")).toMatch(/tier/i));
    expect(chartCount()).toBe(3);
  });
});

describe("a notebook in Used by", () => {
  it("keeps a source while a block that charts it shows its last working chart", async () => {
    openApp({
      "exploreda.eda": `project @shop
source @orders key=id path=data/orders.csv
source @catalog key=sku path=data/catalog.csv
`,
      "data/orders.csv": "id,amount\n1,10\n",
      "data/catalog.csv": "sku,price\nA,3\nB,4\n",
      "notes.eda.md":
        '# Notes\n\n```eda\neda query=orders\nmetric count @rows title="Order count"\n```\n',
    });
    fireEvent.click(await button("Edit block"));
    const input = await screen.findByRole<HTMLTextAreaElement>("textbox", {
      name: "Block 1 text",
    });
    // Drop the title's closing quote: the block keeps its last working chart.
    fireEvent.change(input, {
      target: { value: input.value.replace('count"', "count") },
    });
    fireEvent.click(await button("Done"));
    expect(screen.getByRole("region", { name: "Block 1" }).textContent).toMatch(
      /results below are from its last version that worked/
    );
    await explore("Orders");
    const head = await screen.findByRole("heading", { name: "Orders" });
    expect(head.parentElement!.textContent).toMatch(/ · used by /);
  });
});
