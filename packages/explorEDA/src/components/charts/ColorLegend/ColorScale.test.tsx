import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ColorScale } from "./ColorScale";
import { planNumericalLegend } from "@/lib/colorScaleMath";
import { categoryKey } from "@/lib/categories";

describe("ColorScale modifier interaction", () => {
  it("filters by default and traces only with Alt", () => {
    const onToggle = vi.fn();
    const onTrace = vi.fn();
    const props = {
      scale: {
        id: "colors",
        name: "Channel",
        type: "categorical" as const,
        sourceField: "Channel",
        mapping: new Map([["Online", "#123456"]]),
        palette: ["#123456"],
      },
      width: 240,
      wrap: true,
      numericalBreakpoints: 5,
      getColorForValue: () => "#123456",
      counts: new Map([["s:Online", 2]]),
      countWidth: 1,
      categories: ["Online"],
      selected: [],
      onToggle,
    };
    const view = render(<ColorScale {...props} />);
    fireEvent.click(
      screen.getByRole("button", { name: /Filter Channel by Online/ })
    );
    expect(onToggle).toHaveBeenCalledWith("Online");

    view.rerender(<ColorScale {...props} onTrace={onTrace} />);
    fireEvent.click(
      screen.getByRole("button", { name: /Filter Channel by Online/ })
    );
    expect(onToggle).toHaveBeenCalledTimes(2);
    expect(onTrace).not.toHaveBeenCalled();
    fireEvent.click(
      screen.getByRole("button", { name: /Filter Channel by Online/ }),
      { altKey: true }
    );
    expect(onTrace).toHaveBeenCalledWith("Online");
    expect(onToggle).toHaveBeenCalledTimes(2);
    expect(screen.queryByText("Inspect")).toBeNull();

    view.rerender(<ColorScale {...props} onToggle={undefined} />);
    expect(screen.getByText("Online")).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });
});

it("renders the same numeric stops that the scatter trace receives", () => {
  const scale = {
    id: "numeric",
    name: "Amount",
    type: "numerical" as const,
    sourceField: "Amount",
    min: 0,
    max: 100,
    palette: "Viridis",
  };
  const plan = planNumericalLegend(
    scale,
    120,
    4,
    (value) => `${value}%`,
    (value) => `rgb(${value} 0 0)`
  );
  expect(plan.stops.map((stop) => stop.value)).toEqual([0, 100]);
  render(
    <ColorScale
      scale={scale}
      width={120}
      wrap
      numericalBreakpoints={4}
      getColorForValue={() => "wrong"}
      counts={new Map()}
      countWidth={1}
      categories={[]}
      selected={[]}
      onToggle={() => {}}
      numericalPlan={plan}
    />
  );
  expect(screen.getByText("0%")).toBeInTheDocument();
  expect(screen.getByText("100%")).toBeInTheDocument();
  expect(screen.getByRole("img")).toHaveStyle({ background: plan.background });
});

it("lists each value with its share of the rows on show", () => {
  render(
    <ColorScale
      layout="list"
      scale={{
        id: "colors",
        name: "Channel",
        type: "categorical",
        sourceField: "Channel",
        mapping: new Map(),
        palette: ["#123456"],
      }}
      width={240}
      wrap={false}
      numericalBreakpoints={5}
      getColorForValue={() => "#123456"}
      counts={
        new Map([
          [categoryKey("Online"), 3],
          [categoryKey("Store"), 1],
        ])
      }
      countWidth={1}
      categories={["Online", "Store"]}
      selected={[]}
      onToggle={() => {}}
    />
  );
  expect(screen.getByText("75%")).toBeInTheDocument();
  expect(screen.getByText("25%")).toBeInTheDocument();
});
