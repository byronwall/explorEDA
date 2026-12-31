import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { useState } from "react";
import { beforeAll, describe, expect, it, vi } from "vitest";

// jsdom has no WebGL; the 3D scatter draws through a stand-in renderer.
vi.mock("three", async (importOriginal) => {
  const three = await importOriginal<typeof import("three")>();
  class WebGLRenderer {
    domElement = document.createElement("canvas");
    setSize() {}
    setPixelRatio() {}
    setClearColor() {}
    render() {}
    dispose() {}
    forceContextLoss() {}
  }
  return { ...three, WebGLRenderer };
});
import { Chart, ChartSettings, type ChartConfig } from "./index";
import { SAMPLE_CONFIGS, SAMPLE_ROWS } from "./samples";
import { registerAllCharts } from "@/charts/registerAllCharts";

// These tests draw charts; loading types on demand has its own test.
registerAllCharts();

beforeAll(() => {
  Element.prototype.scrollIntoView = () => {};
  // jsdom has no 2D canvas; charts that draw on one draw nothing here.
  HTMLCanvasElement.prototype.getContext = (() => null) as never;
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
});

const BAR: ChartConfig = { type: "bar", field: "Region" };
const LINE: ChartConfig = {
  type: "line",
  xField: "Date",
  seriesField: ["Units"],
};
/** A histogram with a held Bin width field: typing reports on blur. */
const HISTOGRAM = {
  type: "bar",
  field: "Price",
  histogram: {
    binning: {
      mode: "width",
      width: 1,
      origin: 0,
      firstIndex: 6,
      lastIndex: 30,
    },
  },
} as ChartConfig;
const binWidth = (config: unknown) =>
  (config as { histogram: { binning: { width: number } } }).histogram.binning
    .width;
const settle = () =>
  act(() => new Promise((resolve) => setTimeout(resolve, 100)));
/** A press on the host page outside the chart, as a person clicks. */
function clickOutside() {
  const outside = screen.getByRole("heading", { name: "Host" });
  fireEvent.pointerDown(outside);
  fireEvent.mouseDown(outside);
  fireEvent.pointerUp(outside);
  fireEvent.mouseUp(outside);
  fireEvent.click(outside);
}

/**
 * A host page with a heading, a button that sets the config, and a chart
 * that is hidden until `open` is pressed, all in host state.
 */
function Page({
  start,
  next = start,
  hidden = false,
  locked = false,
  onChange,
}: {
  start: ChartConfig;
  next?: ChartConfig;
  hidden?: boolean;
  /** Editing stays off until `edit` is pressed. */
  locked?: boolean;
  onChange: (config: ChartConfig) => void;
}) {
  const [config, setConfig] = useState(start);
  const [shown, setShown] = useState(!hidden);
  const [editing, setEditing] = useState(!locked);
  return (
    <div>
      <h1>Host</h1>
      <button onClick={() => setShown(true)}>open</button>
      <button onClick={() => setConfig(next)}>switch</button>
      <button onClick={() => setEditing(true)}>edit</button>
      {shown && (
        <Chart
          data={SAMPLE_ROWS}
          config={config}
          onConfigChange={
            editing
              ? (edit) => {
                  onChange(edit);
                  setConfig(edit);
                }
              : undefined
          }
          width={400}
          height={240}
        />
      )}
    </div>
  );
}

function press(name: string) {
  const button = screen.getByRole("button", { name });
  act(() => {
    fireEvent.pointerDown(button);
    fireEvent.click(button);
  });
}

async function openGear() {
  act(() =>
    fireEvent.click(screen.getByRole("button", { name: /configure/i }))
  );
  return screen.findByRole("textbox", { name: "Bin width" });
}
const colorSwitch = () =>
  screen.getByRole("switch", { name: /use as color field/i });

/** A host that keeps the config in state, as the docs tell it to. */
function Host({ onChange }: { onChange: (config: ChartConfig) => void }) {
  const [config, setConfig] = useState(BAR);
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

describe("editing a standalone chart", () => {
  it("reports one whole config per edit and keeps it once passed back", async () => {
    const onChange = vi.fn();
    render(<Host onChange={onChange} />);
    expect(colorSwitch()).toHaveAttribute("aria-checked", "false");
    act(() => fireEvent.click(colorSwitch()));
    await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
    expect(onChange).toHaveBeenCalledTimes(1);
    const next = onChange.mock.calls[0]![0] as Record<string, unknown>;
    expect(next).toMatchObject({
      type: "bar",
      field: "Region",
      colorField: "Region",
    });
    expect(next).not.toHaveProperty("filters");
    expect(next).not.toHaveProperty("colorScaleId");
    expect(colorSwitch()).toHaveAttribute("aria-checked", "true");
  });

  it("goes back to config when the host does not pass the edit back", async () => {
    const onChange = vi.fn();
    render(
      <ChartSettings
        data={SAMPLE_ROWS}
        config={BAR}
        onConfigChange={onChange}
      />
    );
    act(() => fireEvent.click(colorSwitch()));
    await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(colorSwitch()).toHaveAttribute("aria-checked", "false");
  });

  // A type change replaces the chart, and a standalone chart takes no
  // filter writes, so the new chart must not depend on one.
  it("reports a chart type change", async () => {
    const onChange = vi.fn();
    render(<Host onChange={onChange} />);
    act(() =>
      fireEvent.click(screen.getByRole("combobox", { name: "Chart type" }))
    );
    const option = await screen.findByRole("option", { name: "Row Chart" });
    act(() => fireEvent.click(option));
    await settle();
    // No title: the old type's name is not the person's title.
    const next = onChange.mock.calls.at(-1)![0];
    expect(next).toMatchObject({ type: "row", field: "Region" });
    expect(next).not.toHaveProperty("title");
  });

  it("offers only the host's fields, plus those the config uses", async () => {
    render(
      <ChartSettings
        data={SAMPLE_ROWS}
        config={BAR}
        onConfigChange={() => {}}
        fields={["Product", "Price"]}
      />
    );
    act(() =>
      fireEvent.click(screen.getByRole("combobox", { name: /chart field/i }))
    );
    const list = await screen.findByRole("listbox");
    const options = within(list)
      .getAllByRole("option")
      .map((option) => option.textContent);
    expect(options).toEqual(
      expect.arrayContaining(["Product", "Price", "Region"])
    );
    expect(options).not.toContain("Rating");
  });

  it("offers every column when the host names no fields", async () => {
    render(
      <ChartSettings
        data={SAMPLE_ROWS}
        config={BAR}
        onConfigChange={() => {}}
      />
    );
    act(() =>
      fireEvent.click(screen.getByRole("combobox", { name: /chart field/i }))
    );
    const list = await screen.findByRole("listbox");
    const options = within(list)
      .getAllByRole("option")
      .map((option) => option.textContent);
    expect(options).toEqual(
      expect.arrayContaining(Object.keys(SAMPLE_ROWS[0]!))
    );
  });

  // A chart fills in defaults after it mounts, such as a line chart's series
  // colors. A host click that opens it must not make those an edit (H12).
  it.each(
    Object.entries({
      ...SAMPLE_CONFIGS,
      "line, 2 series": {
        type: "line",
        xField: "Date",
        seriesField: ["Units", "Price"],
      },
      "line, color field": { ...LINE, colorField: "Region" },
      "bar, color field": { ...BAR, colorField: "Region" },
      "bar, histogram": HISTOGRAM,
    } as Record<string, ChartConfig>)
  )(
    "reports nothing when a click opens %s and it settles",
    async (_, config) => {
      const onChange = vi.fn();
      render(<Page start={config} hidden onChange={onChange} />);
      press("open");
      await settle();
      expect(onChange).not.toHaveBeenCalled();
    }
  );

  it("reports one edit, without the fill, on a line chart a click opened", async () => {
    const onChange = vi.fn();
    render(<Page start={LINE} hidden onChange={onChange} />);
    press("open");
    await settle();
    act(() =>
      fireEvent.click(screen.getByRole("button", { name: /configure/i }))
    );
    act(() => fireEvent.click(screen.getByRole("switch", { name: /points/i })));
    await settle();
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("reports nothing when the host switches the chart while a control has focus", async () => {
    const onChange = vi.fn();
    render(<Page start={BAR} next={LINE} onChange={onChange} />);
    act(() => screen.getByRole("button", { name: /configure/i }).focus());
    press("switch");
    await settle();
    act(() => screen.getByRole("button", { name: "switch" }).focus());
    await settle();
    expect(onChange).not.toHaveBeenCalled();
  });

  it("reports nothing when the host switches the chart while a held field has focus", async () => {
    const onChange = vi.fn();
    render(<Page start={HISTOGRAM} next={LINE} onChange={onChange} />);
    const width = await openGear();
    act(() => width.focus());
    press("switch");
    await settle();
    expect(onChange).not.toHaveBeenCalled();
  });

  it("reports a typed Bin width when the field loses focus after a pause", async () => {
    const onChange = vi.fn();
    render(
      <>
        <h1>Host</h1>
        <ChartSettings
          data={SAMPLE_ROWS}
          config={HISTOGRAM}
          onConfigChange={onChange}
        />
      </>
    );
    const width = screen.getByRole("textbox", { name: "Bin width" });
    act(() => width.focus());
    act(() => fireEvent.change(width, { target: { value: "2" } }));
    await settle();
    expect(onChange).not.toHaveBeenCalled();
    act(() => {
      clickOutside();
      width.blur();
    });
    await settle();
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(binWidth(onChange.mock.calls[0]![0])).toBe(2);
  });

  it("reports a typed Bin width when an outside click closes the settings popover", async () => {
    const onChange = vi.fn();
    render(<Page start={HISTOGRAM} onChange={onChange} />);
    const width = await openGear();
    act(() => width.focus());
    act(() => fireEvent.change(width, { target: { value: "2" } }));
    await settle();
    await act(async () => clickOutside());
    await settle();
    expect(screen.queryByRole("textbox", { name: "Bin width" })).toBeNull();
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(binWidth(onChange.mock.calls[0]![0])).toBe(2);

    // The chart still reports the next edit.
    const again = await openGear();
    act(() => again.focus());
    act(() => fireEvent.change(again, { target: { value: "5" } }));
    act(() => again.blur());
    await settle();
    expect(onChange).toHaveBeenCalledTimes(2);
    expect(binWidth(onChange.mock.calls[1]![0])).toBe(5);
  });

  it.each([
    ["with editing on", false],
    ["after the host turns editing on", true],
  ])(
    "reports one edit when a settled line chart is split by a field %s",
    async (_, locked) => {
      const onChange = vi.fn();
      render(<Page start={LINE} locked={locked} onChange={onChange} />);
      await settle();
      if (locked) press("edit");
      act(() =>
        fireEvent.click(screen.getByRole("button", { name: /configure/i }))
      );
      // Splitting creates a color scale first, which changes no chart setting.
      const split = screen
        .getAllByRole("combobox")
        .find((box) => /one line per value/i.test(box.textContent ?? ""))!;
      act(() => fireEvent.click(split));
      const list = await screen.findByRole("listbox");
      act(() => fireEvent.click(within(list).getByText("Region")));
      await settle();
      expect(onChange).toHaveBeenCalledTimes(1);
      expect(onChange.mock.calls[0]![0]).toMatchObject({
        colorField: "Region",
      });
    }
  );

  it("reports nothing when the host moves a 3D chart's camera", async () => {
    const onChange = vi.fn();
    const scatter = {
      type: "3d-scatter",
      xField: "Price",
      yField: "Rating",
      zField: "Units",
    } as ChartConfig;
    render(
      <Page
        start={scatter}
        next={
          {
            ...scatter,
            cameraPosition: { x: 4, y: 7, z: 15 },
            cameraTarget: { x: 2, y: 3, z: 0 },
          } as ChartConfig
        }
        onChange={onChange}
      />
    );
    await settle();
    press("switch");
    // The camera saves a second after it moves.
    await act(() => new Promise((resolve) => setTimeout(resolve, 1300)));
    expect(onChange).not.toHaveBeenCalled();
  });

  /** A host whose rows and callouts can grow, and that can drop the chart. */
  function LiveHost({ onChange }: { onChange: (config: ChartConfig) => void }) {
    const callout = (id: string, text: string) => ({
      id,
      type: "callout",
      text,
      attach: { kind: "category", value: "East" },
      offset: { dx: 20, dy: -20 },
    });
    const [config, setConfig] = useState({
      ...BAR,
      annotations: [callout("a", "First")],
    } as ChartConfig);
    const [rows, setRows] = useState(SAMPLE_ROWS);
    const [shown, setShown] = useState(true);
    return (
      <>
        <button onClick={() => setRows([...rows, { ...rows[0]! }])}>
          add row
        </button>
        <button
          onClick={() =>
            setConfig({
              ...BAR,
              annotations: [callout("a", "First"), callout("b", "Second")],
            } as ChartConfig)
          }
        >
          add callout
        </button>
        <button onClick={() => setShown(false)}>remove</button>
        {shown && (
          <ChartSettings
            data={rows}
            config={config}
            onConfigChange={(next) => {
              onChange(next);
              setConfig(next);
            }}
          />
        )}
      </>
    );
  }
  const texts = (config: unknown) =>
    (config as { annotations: { text: string }[] }).annotations.map(
      (item) => item.text
    );
  /** Opens the callout's text field and types in it, without leaving it. */
  async function typeCallout(text: string) {
    const tab = screen.getByRole("tab", { name: /notes|annotations/i });
    act(() => {
      fireEvent.mouseDown(tab, { button: 0 });
      fireEvent.click(tab);
    });
    const field = (await screen.findAllByLabelText("Text"))[0]!;
    act(() => field.focus());
    act(() => fireEvent.change(field, { target: { value: text } }));
    return () => screen.getAllByLabelText<HTMLInputElement>("Text")[0]!;
  }

  it("keeps text being typed when the host adds rows or callouts", async () => {
    const onChange = vi.fn();
    render(<LiveHost onChange={onChange} />);
    const field = await typeCallout("Typed");
    // Host updates that arrive on their own; no press takes the focus.
    for (const name of ["add row", "add callout"]) {
      act(() => screen.getByRole("button", { name }).click());
      await settle();
      expect(field().value).toBe("Typed");
    }
    expect(onChange).not.toHaveBeenCalled();
    act(() => field().blur());
    await settle();
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(texts(onChange.mock.calls[0]![0])).toEqual(["Typed", "Second"]);
  });

  /** Types in a held field, then the host sets `next` before it is left. */
  async function typeThenHost(
    start: ChartConfig,
    label: string,
    texts: string[],
    next: ChartConfig | undefined
  ) {
    const onChange = vi.fn();
    const props = { onConfigChange: onChange };
    const { rerender } = render(
      <ChartSettings data={SAMPLE_ROWS} config={start} {...props} />
    );
    const input = screen.getByRole("textbox", { name: label });
    act(() => input.focus());
    for (const value of texts)
      act(() => fireEvent.change(input, { target: { value } }));
    rerender(
      <ChartSettings
        data={next ? SAMPLE_ROWS : [...SAMPLE_ROWS, { ...SAMPLE_ROWS[0]! }]}
        config={next ?? start}
        {...props}
      />
    );
    await settle();
    act(() => screen.getByRole("textbox", { name: label }).blur());
    await settle();
    return onChange.mock.calls.map(
      ([config]) => (config as { histogram: unknown }).histogram
    );
  }
  type Bins = ChartConfig & {
    histogram: { binning: { origin: number }; spec?: object };
  };
  const bins = (width: number, lastIndex: number, spec?: object) =>
    ({
      type: "bar",
      field: "Price",
      histogram: {
        binning: { mode: "width", width, origin: 0, firstIndex: 0, lastIndex },
        ...(spec ? { spec } : {}),
      },
    }) as Bins;

  it.each([
    ["a width", bins(10, 10), "Bin width", ["5"], bins(5, 20)],
    [
      "an edge between two bins",
      bins(10, 10),
      "Last edge",
      ["111"],
      bins(10, 12),
    ],
    [
      "the last edge that fits",
      bins(10, 5),
      "First edge",
      ["25", "90"],
      { ...bins(10, 5), first: 2 },
    ],
    [
      "a limit",
      bins(10, 4, { lower: 10, upper: 30 }),
      "Lower specification limit",
      ["15"],
      bins(10, 4, { lower: 15, upper: 30 }),
    ],
  ] as [string, Bins, string, string[], Bins & { first?: number }][])(
    "keeps %s being typed over new rows",
    async (_, start, label, texts, kept) => {
      const binning = kept.histogram.binning;
      expect(await typeThenHost(start, label, texts, undefined)).toEqual([
        {
          ...kept.histogram,
          binning: { ...binning, firstIndex: kept.first ?? 0 },
        },
      ]);
    }
  );

  it.each([
    ["bin width", "Bin width", ["5"], bins(5, 20, { lower: 10, upper: 30 })],
    [
      "limit",
      "Lower specification limit",
      ["15"],
      bins(10, 10, { lower: 15, upper: 30 }),
    ],
  ] as [string, string, string[], Bins][])(
    "keeps a %s being typed when the host renames the chart and sends the same settings in another key order",
    async (_, label, texts, kept) => {
      const start = bins(10, 10, { lower: 10, upper: 30 });
      const next = {
        ...start,
        title: "Renamed",
        histogram: {
          spec: { upper: 30, lower: 10 },
          binning: {
            lastIndex: 10,
            firstIndex: 0,
            origin: 0,
            width: 10,
            mode: "width",
          },
        },
      } as ChartConfig;
      expect(await typeThenHost(start, label, texts, next)).toEqual([
        kept.histogram,
      ]);
    }
  );

  it("works out a typed bin width over the range the host just set", async () => {
    const onChange = vi.fn();
    const props = { data: SAMPLE_ROWS, onConfigChange: onChange };
    const { rerender } = render(
      <ChartSettings config={bins(10, 10)} {...props} />
    );
    const field = () => screen.getByRole("textbox", { name: "Bin width" });
    const type = (value: string) =>
      act(() => void fireEvent.change(field(), { target: { value } }));
    act(() => field().focus());
    type("5");
    rerender(<ChartSettings config={bins(10, 20)} {...props} />);
    await settle();
    type("4");
    type("40");
    act(() => field().blur());
    await settle();
    // The host's range is 0 to 200; the one before it was 0 to 100.
    expect(onChange.mock.calls.map(([config]) => config)).toMatchObject([
      bins(40, 5),
    ]);
  });

  it("reports one edit for a title typed in the Labels tab", async () => {
    const onChange = vi.fn();
    render(<Host onChange={onChange} />);
    const tab = screen.getByRole("tab", { name: "Labels" });
    act(() => {
      fireEvent.mouseDown(tab, { button: 0 });
      fireEvent.click(tab);
    });
    for (const [label, key] of [
      ["Chart title", "title"],
      ["Subtitle", "subtitle"],
      ["Source note", "note"],
      ["X axis & units", "xAxisLabel"],
      ["Y axis & units", "yAxisLabel"],
    ] as const) {
      onChange.mockClear();
      const field = await screen.findByLabelText(label);
      act(() => field.focus());
      for (const value of ["S", "Sa", "Sales"])
        act(() => void fireEvent.change(field, { target: { value } }));
      expect(onChange).not.toHaveBeenCalled();
      act(() => field.blur());
      await settle();
      expect(onChange).toHaveBeenCalledTimes(1);
      expect(onChange.mock.calls[0]![0]).toMatchObject({ [key]: "Sales" });
    }
  });

  it("leaves text typed for one chart out of the chart the host shows next", async () => {
    const onChange = vi.fn();
    const props = { data: SAMPLE_ROWS, onConfigChange: onChange };
    const { rerender } = render(<ChartSettings config={BAR} {...props} />);
    const tab = screen.getByRole("tab", { name: "Labels" });
    act(() => {
      fireEvent.mouseDown(tab, { button: 0 });
      fireEvent.click(tab);
    });
    const field = await screen.findByLabelText("Subtitle");
    act(() => field.focus());
    act(() => void fireEvent.change(field, { target: { value: "Mine" } }));
    const next = { ...BAR, field: "Product" } as ChartConfig;
    rerender(<ChartSettings config={next} {...props} />);
    await settle();
    expect(screen.getByLabelText("Subtitle")).toHaveValue("");
    act(() => screen.getByLabelText("Subtitle").focus());
    act(() => screen.getByLabelText("Subtitle").blur());
    await settle();
    expect(onChange).not.toHaveBeenCalled();
  });

  it("keeps a title the host sets as it closes the chart's open editor", async () => {
    const onChange = vi.fn();
    const chart = (title: string, settingsButton: boolean) => (
      <Chart
        data={SAMPLE_ROWS}
        config={{ ...HISTOGRAM, title } as ChartConfig}
        onConfigChange={onChange}
        settingsButton={settingsButton}
        width={400}
        height={240}
      />
    );
    const { rerender } = render(chart("Old", true));
    const width = await openGear();
    act(() => width.focus());
    act(() => void fireEvent.change(width, { target: { value: "2" } }));
    rerender(chart("Replacement", false));
    await settle();
    expect(onChange).not.toHaveBeenCalled();
  });

  it.each([
    ["range", "Bin width", "5", bins(10, 20)],
    ["origin", "Bin width", "5", { ...bins(10, 20), origin: 1 }],
    ["width", "Last edge", "111", bins(25, 4)],
    [
      "other limit",
      "Lower specification limit",
      "25",
      bins(10, 10, { lower: 10, upper: 20 }),
    ],
  ] as [string, string, string, Bins & { origin?: number }][])(
    "keeps the %s a host sets over a value being typed beside it",
    async (_, label, text, next) => {
      const { origin = 0, ...config } = next;
      config.histogram.binning.origin = origin;
      const start = bins(10, 10, { lower: 10, upper: 30 });
      expect(await typeThenHost(start, label, [text], config)).toEqual([]);
    }
  );

  it("reports text being typed when the host removes the chart", async () => {
    const onChange = vi.fn();
    render(<LiveHost onChange={onChange} />);
    await typeCallout("Typed");
    act(() => screen.getByRole("button", { name: "remove" }).click());
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(texts(onChange.mock.calls[0]![0])).toEqual(["Typed"]);
  });

  it("keeps a host's 3D camera over a reader's move that hasn't saved", async () => {
    const onChange = vi.fn();
    const scatter = {
      type: "3d-scatter",
      xField: "Price",
      yField: "Rating",
      zField: "Units",
    } as ChartConfig;
    const preset = {
      ...scatter,
      cameraPosition: { x: 4, y: 7, z: 15 },
      cameraTarget: { x: 2, y: 3, z: 0 },
    } as ChartConfig;
    const { container } = render(
      <Page start={scatter} next={preset} onChange={onChange} />
    );
    await settle();
    const canvas = container.querySelector("canvas")!;
    canvas.setPointerCapture = () => {};
    canvas.releasePointerCapture = () => {};
    Object.defineProperty(canvas, "clientHeight", { value: 240 });
    const saved = () =>
      act(() => new Promise((resolve) => setTimeout(resolve, 1300)));
    const zoom = () => act(() => void fireEvent.wheel(canvas, { deltaY: 100 }));
    // A move alone saves, a second later.
    zoom();
    await saved();
    expect(onChange).toHaveBeenCalledTimes(1);

    // A preset within that second wins, also while the pointer is down.
    zoom();
    press("switch");
    await saved();
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("saves a 3D camera move across a resize, and before the next press or key", async () => {
    const onChange = vi.fn();
    type Camera = { cameraPosition: { z: number } };
    const scatter = {
      type: "3d-scatter",
      xField: "Price",
      yField: "Rating",
      zField: "Units",
      cameraPosition: { x: 10, y: 10, z: 10 },
      cameraTarget: { x: 0, y: 0, z: 0 },
    } as ChartConfig & Camera;
    const chart = (width: number, config: ChartConfig = scatter) => (
      <Chart
        data={SAMPLE_ROWS}
        config={config}
        onConfigChange={onChange}
        width={width}
        height={240}
      />
    );
    const { container, rerender } = render(chart(400));
    await settle();
    const zoom = () => {
      const canvas = container.querySelector("canvas")!;
      Object.defineProperty(canvas, "clientHeight", {
        value: 240,
        configurable: true,
      });
      act(() => void fireEvent.wheel(canvas, { deltaY: 100 }));
      return canvas;
    };
    const last = () => onChange.mock.calls.at(-1)![0] as ChartConfig & Camera;

    // The rebuilt scene stands where the move left it, so two moves add up.
    zoom();
    rerender(chart(300));
    fireEvent.pointerLeave(zoom());
    expect(onChange).toHaveBeenCalledTimes(1);
    const twice = last();
    rerender(chart(300, twice));
    await settle();
    zoom();
    fireEvent.keyDown(document.body, { key: "z", metaKey: true });
    expect(onChange).toHaveBeenCalledTimes(2);
    const steps = [scatter, twice, last()].map((c) => c.cameraPosition.z);
    expect(steps[1]! / steps[0]!).toBeCloseTo((steps[2]! / steps[1]!) ** 2);
    rerender(chart(300, last()));
    await settle();

    // A preset the host sets along with a new size wins over the move.
    zoom();
    rerender(chart(400, scatter));
    fireEvent.keyDown(document.body, { key: "z", metaKey: true });
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it("reports nothing when the host turns editing on for a note", async () => {
    const onChange = vi.fn();
    const note = {
      type: "markdown",
      content: "<p><b>Imported note</b></p>",
    } as ChartConfig;
    const { rerender } = render(
      <Chart data={SAMPLE_ROWS} config={note} width={400} height={240} />
    );
    await settle();
    rerender(
      <Chart
        data={SAMPLE_ROWS}
        config={note}
        onConfigChange={onChange}
        width={400}
        height={240}
      />
    );
    await settle();
    expect(onChange).not.toHaveBeenCalled();
  });

  it("reports nothing when a typed value goes back to the config", async () => {
    const onChange = vi.fn();
    render(<Page start={HISTOGRAM} onChange={onChange} />);
    const width = await openGear();
    act(() => width.focus());
    act(() => fireEvent.change(width, { target: { value: "2" } }));
    act(() => fireEvent.change(width, { target: { value: "1" } }));
    act(() => width.blur());
    await settle();
    expect(onChange).not.toHaveBeenCalled();
  });

  it.each([
    ["bar", BAR],
    [
      "bar text with a group line",
      "group @u count by=Region\nbar Region group=u",
    ],
  ] as [string, ChartConfig | string][])(
    "keeps a %s chart's grouped summary when the host stores it",
    async (_, start) => {
      const onChange = vi.fn();
      render(<Page start={start as ChartConfig} onChange={onChange} />);
      act(() =>
        fireEvent.click(screen.getByRole("button", { name: /configure/i }))
      );
      const set = async (value: string) => {
        const field = await screen.findByLabelText("Operation");
        act(() => {
          fireEvent.change(field, { target: { value } });
        });
        await settle();
        expect(screen.queryByText(/can't draw/)).toBeNull();
        return onChange.mock.calls.at(-1)![0] as ChartConfig;
      };
      const sum = await set("sum");
      expect(onChange).toHaveBeenCalledTimes(1);
      expect(sum.aggregates).toMatchObject([
        { groupField: "Region", aggregation: "sum" },
      ]);
      const average = await set("average");
      expect(onChange).toHaveBeenCalledTimes(2);
      expect(average.aggregates).toMatchObject([
        { groupField: "Region", aggregation: "average" },
      ]);
    }
  );

  const sumUnits = {
    type: "bar",
    field: "Region",
    aggregateId: "u",
    aggregates: [
      {
        id: "u",
        name: "u",
        groupField: "Region",
        measureField: "Units",
        aggregation: "sum",
      },
    ],
  } as ChartConfig;

  it("recovers a stored summary and its settings when new rows replace old ones", async () => {
    const onConfigChange = vi.fn();
    const draw = (
      config: ChartConfig,
      data: { Region: string; Units?: number }[]
    ) => {
      const props = { data, config, onConfigChange };
      return (
        <>
          <Chart {...props} width={400} height={240} />
          <ChartSettings {...props} />
        </>
      );
    };
    const old = [{ Region: "East" }, { Region: "East" }];
    const { rerender } = render(draw(BAR, old));
    rerender(draw(sumUnits, old));
    const alerts = await screen.findAllByRole("alert");
    expect(alerts).toHaveLength(2);
    for (const alert of alerts) {
      expect(alert.textContent).toContain("missing measure field Units");
    }

    rerender(
      draw(sumUnits, [
        { Region: "East", Units: 3 },
        { Region: "East", Units: 4 },
      ])
    );
    expect(await screen.findByRole("button", { name: /East: 7/ })).toBeTruthy();
    expect(await screen.findByLabelText("Operation")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(onConfigChange).not.toHaveBeenCalled();
  });

  it("draws a stored summary once its rows load", async () => {
    const chart = (data: typeof SAMPLE_ROWS) => (
      <Chart data={data} config={sumUnits} width={400} height={240} />
    );
    const { container, rerender } = render(chart([]));
    await settle();
    rerender(chart(SAMPLE_ROWS));
    await settle();
    const loaded = container.innerHTML;
    cleanup();
    const whole = render(chart(SAMPLE_ROWS));
    await settle();
    expect(loaded.match(/<rect/g)?.length).toBeGreaterThan(2);
    expect(loaded.match(/<rect/g)?.length).toBe(
      whole.container.innerHTML.match(/<rect/g)?.length
    );
  });

  it("draws a summed chart whose measure the host's fields leave out", () => {
    render(
      <Chart
        data={SAMPLE_ROWS}
        config={"group @u sum(Units) by=Region\nbar Region group=u"}
        fields={["Region"]}
        width={400}
        height={240}
      />
    );
    expect(screen.queryByText(/can't draw/)).toBeNull();
  });

  it("shows a settings button only when editing is on", () => {
    const { rerender } = render(
      <Chart data={SAMPLE_ROWS} config={BAR} width={300} height={200} />
    );
    expect(screen.queryByRole("button", { name: /configure/i })).toBeNull();
    rerender(
      <Chart
        data={SAMPLE_ROWS}
        config={BAR}
        onConfigChange={() => {}}
        width={300}
        height={200}
      />
    );
    expect(screen.getByRole("button", { name: /configure/i })).toBeTruthy();
  });
});
