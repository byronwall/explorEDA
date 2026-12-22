import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { expect, it, vi } from "vitest";
import { ChartTraceControl } from "./ChartTraceControl";

it("opens for a selection, then clears and gives focus back when it closes", async () => {
  const onClear = vi.fn();
  function Harness() {
    const [selected, setSelected] = useState(false);
    return (
      <>
        <button onClick={() => setSelected(true)}>Select</button>
        <ChartTraceControl
          selection={selected ? { id: "point" } : null}
          onClear={onClear}
        >
          <div>Details</div>
        </ChartTraceControl>
      </>
    );
  }
  render(<Harness />);
  const mark = screen.getByRole("button", { name: "Select" });
  mark.focus();
  fireEvent.click(mark);
  expect(
    await screen.findByLabelText("Chart trace inspector")
  ).toBeInTheDocument();
  fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  expect(onClear).toHaveBeenCalledOnce();
  // Focus goes back to what opened the trace, not to the trace button.
  await waitFor(() => expect(mark).toHaveFocus());
});
