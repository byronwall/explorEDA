import { act, fireEvent, render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { ChartKeys } from "./ChartKeys";

const Mark = ({ name }: { name: string }) => (
  <rect role="button" tabIndex={0} aria-label={name} />
);
const Drawn = ({ bars }: { bars: string[] }) => (
  <ChartKeys>
    <svg>
      <line
        className="chart-guide-hit"
        role="button"
        tabIndex={0}
        aria-label="Grid line"
      />
      <g className="chart-guide" role="button" tabIndex={0} aria-label="Tick" />
      {bars.map((name) => (
        <Mark key={name} name={name} />
      ))}
      <g className="eda-annotations">
        <Mark name="Callout" />
      </g>
    </svg>
  </ChartKeys>
);
const stops = () =>
  screen
    .getAllByRole("button")
    .filter((item) => item.getAttribute("tabindex") === "0")
    .map((item) => item.getAttribute("aria-label"));
const press = (key: string) =>
  fireEvent.keyDown(document.activeElement!, { key });

it("gives the marks one tab stop, which arrow keys move", async () => {
  const { rerender } = render(<Drawn bars={["A", "B", "C"]} />);
  expect(stops()).toEqual(["Tick", "A", "Callout"]);

  act(() => screen.getByRole("button", { name: "A" }).focus());
  press("ArrowRight");
  expect(screen.getByRole("button", { name: "B" })).toHaveFocus();
  expect(stops()).toEqual(["Tick", "B", "Callout"]);
  press("End");
  press("ArrowRight");
  expect(screen.getByRole("button", { name: "C" })).toHaveFocus();

  // The stop goes with its bar when a filter removes it.
  rerender(<Drawn bars={["A", "B"]} />);
  await act(async () => {});
  expect(stops()).toEqual(["Tick", "A", "Callout"]);
});

it("gives a table's cells and headings one stop each, kept by column", () => {
  render(
    <ChartKeys>
      <table>
        <tbody>
          {["North", "South"].map((row) => (
            <tr key={row}>
              <th>
                <button className="eda-pivot-filter">{row}</button>
              </th>
              <td>
                <button className="eda-pivot-cell">{row} 1</button>
              </td>
              <td>
                <button className="eda-pivot-cell">{row} 2</button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </ChartKeys>
  );
  expect(
    screen
      .getAllByRole("button")
      .filter((item) => item.tabIndex === 0)
      .map((item) => item.textContent)
  ).toEqual(["North", "North 1"]);

  act(() => screen.getByRole("button", { name: "North 2" }).focus());
  press("ArrowDown");
  expect(screen.getByRole("button", { name: "South 2" })).toHaveFocus();
  press("ArrowLeft");
  expect(screen.getByRole("button", { name: "South 1" })).toHaveFocus();
});
