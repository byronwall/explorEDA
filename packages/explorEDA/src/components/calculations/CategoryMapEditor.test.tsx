import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { DataLayerProvider, useDataLayer } from "@/providers/DataLayerProvider";
import { buildFieldProfile } from "@/lib/fieldProfiles";
import { parseExpression } from "@/lib/calculations/parser/semantics";
import {
  CalculationEditorProvider,
  useMapCategories,
} from "./CalculationEditor";

vi.mock("@/lib/calculations/parser/semantics", async (load) => {
  const real =
    await load<typeof import("@/lib/calculations/parser/semantics")>();
  return { ...real, parseExpression: vi.fn(real.parseExpression) };
});

const useStateLayer = () => useDataLayer((state) => state);

it("merges selected values in a draft, changes nothing on Cancel, and applies one recode()", async () => {
  let state!: ReturnType<typeof useStateLayer>;
  let mapCategories!: ReturnType<typeof useMapCategories>;
  function Workspace() {
    state = useStateLayer();
    mapCategories = useMapCategories();
    return null;
  }
  render(
    <DataLayerProvider
      data={[
        { Country: "USA" },
        { Country: "US" },
        { Country: " USA" },
        { Country: "Canada" },
        { Country: null },
      ]}
      charts={[]}
    >
      <CalculationEditorProvider>
        <Workspace />
      </CalculationEditorProvider>
    </DataLayerProvider>
  );
  const open = () => act(() => mapCategories!("Country"));

  open();
  fireEvent.click(screen.getByRole("checkbox", { name: "Select “USA”" }));
  fireEvent.click(screen.getByRole("checkbox", { name: "Select “ USA”" }));
  fireEvent.change(screen.getByLabelText("Merge selected into"), {
    target: { value: "United States" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Merge" }));
  const result = screen.getByRole("region", { name: /Result/ });
  expect(within(result).getByText(/5 → 4 categories/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(state.calculations).toEqual([]);

  // A new draft starts clean.
  open();
  expect(screen.getByText("0 values mapped · others kept")).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("New category for “US”"), {
    target: { value: "United States" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Make missing missing" }));
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
  });
  expect(state.calculations.map((calc) => calc.expression.rawInput)).toEqual([
    'recode(["Country"], "US", "United States", null, null)',
  ]);
  expect(Object.values(state.getColumnData("Country group"))).toEqual([
    "USA",
    "United States",
    " USA",
    "Canada",
    // Calculated columns store missing as undefined.
    undefined,
  ]);

  // Codes as number-like text are still categories, not numbers.
  await act(async () => {
    await state.addCalculation({
      resultColumnName: "Code",
      expression: parseExpression(
        'recode(["Country"], "USA", "1", "US", "2", " USA", "1", "Canada", "3", "9")'
      ),
    });
  });
  expect(buildFieldProfile("Code", state.getColumnData("Code")).dataType).toBe(
    "categorical"
  );
});

it("reviews suggestions without accepting any, and saves accepted ones as explicit entries", async () => {
  let state!: ReturnType<typeof useStateLayer>;
  let mapCategories!: ReturnType<typeof useMapCategories>;
  function Workspace() {
    state = useStateLayer();
    mapCategories = useMapCategories();
    return null;
  }
  render(
    <DataLayerProvider
      data={[
        { Region: "North" },
        { Region: "North" },
        { Region: "north" },
        { Region: "North " },
        { Region: "US" },
        { Region: "us" },
        { Region: "Café" },
        { Region: "Café" },
      ]}
      charts={[]}
    >
      <CalculationEditorProvider>
        <Workspace />
      </CalculationEditorProvider>
    </DataLayerProvider>
  );
  act(() => mapCategories!("Region"));
  fireEvent.click(screen.getByRole("button", { name: "Trim edges" }));
  fireEvent.click(screen.getByRole("button", { name: "Ignore case" }));
  const list = () => screen.getByRole("region", { name: "Suggested groups" });
  // North with its case and space variants, and US with us; the two
  // spellings of Café stay apart.
  expect(within(list()).getAllByRole("listitem")).toHaveLength(2);
  expect(screen.getByText("0 values mapped · others kept")).toBeInTheDocument();

  const [north, us] = within(list()).getAllByRole("listitem");
  fireEvent.click(within(us!).getByRole("button", { name: "Dismiss" }));
  fireEvent.click(within(north!).getByRole("button", { name: "Accept" }));
  expect(
    screen.getByText("Every suggestion is accepted or dismissed.")
  ).toBeInTheDocument();
  expect(screen.getByText("2 values mapped · others kept")).toBeInTheDocument();
  expect(state.calculations).toEqual([]);

  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
  });
  expect(state.calculations.map((calc) => calc.expression.rawInput)).toEqual([
    'recode(["Region"], "north", "North", "North ", "North")',
  ]);
});

it("renames a result category to merge it, and Enter never applies", async () => {
  let state!: ReturnType<typeof useStateLayer>;
  let mapCategories!: ReturnType<typeof useMapCategories>;
  function Workspace() {
    state = useStateLayer();
    mapCategories = useMapCategories();
    return null;
  }
  render(
    <DataLayerProvider
      data={[{ Country: "USA" }, { Country: "US" }, { Country: "Canada" }]}
      charts={[]}
    >
      <CalculationEditorProvider>
        <Workspace />
      </CalculationEditorProvider>
    </DataLayerProvider>
  );
  act(() => mapCategories!("Country"));
  const target = screen.getByLabelText("New category for “USA”");
  fireEvent.change(target, { target: { value: "United States" } });
  fireEvent.keyDown(target, { key: "Enter" });
  expect(screen.getByLabelText("New category for “US”")).toHaveFocus();
  expect(screen.getByRole("dialog")).toBeInTheDocument();

  // Renaming "US" to an existing name merges the two groups.
  fireEvent.click(screen.getByRole("button", { name: "Rename “US”" }));
  const rename = screen.getByRole("textbox", { name: "Rename “US”" });
  fireEvent.change(rename, { target: { value: "United States" } });
  fireEvent.keyDown(rename, { key: "Enter" });
  const result = screen.getByRole("region", { name: /Result/ });
  expect(within(result).getByText(/3 → 2 categories/)).toBeInTheDocument();

  await act(async () => {
    fireEvent.keyDown(screen.getByLabelText("New field"), {
      key: "Enter",
      metaKey: true,
    });
  });
  expect(state.calculations.map((calc) => calc.expression.rawInput)).toEqual([
    'recode(["Country"], "USA", "United States", "US", "United States")',
  ]);
});

it("keeps the draft when a rename is cancelled or unchanged, and checks the new name", () => {
  let mapCategories!: ReturnType<typeof useMapCategories>;
  function Workspace() {
    mapCategories = useMapCategories();
    return null;
  }
  render(
    <DataLayerProvider
      data={[{ Country: "USA" }, { Country: "US" }]}
      charts={[]}
    >
      <CalculationEditorProvider>
        <Workspace />
      </CalculationEditorProvider>
    </DataLayerProvider>
  );
  act(() => mapCategories!("Country"));
  const rename = () =>
    fireEvent.click(screen.getByRole("button", { name: "Rename “USA”" }));

  // Escape closes the field, not the dialog.
  rename();
  fireEvent.keyDown(screen.getByRole("textbox", { name: "Rename “USA”" }), {
    key: "Escape",
  });
  expect(screen.getByRole("dialog")).toBeInTheDocument();

  // Enter without a change maps nothing.
  rename();
  fireEvent.keyDown(screen.getByRole("textbox", { name: "Rename “USA”" }), {
    key: "Enter",
  });
  expect(screen.getByText("0 values mapped · others kept")).toBeInTheDocument();

  fireEvent.change(screen.getByLabelText("New category for “US”"), {
    target: { value: "USA" },
  });
  fireEvent.change(screen.getByLabelText("New field"), {
    target: { value: "Country" },
  });
  expect(
    screen.getByText("A field named Country already exists.")
  ).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Apply" })).toBeDisabled();
});

it("opens a saved mapping without parsing it again, with the header box partial for some rows", async () => {
  let state!: ReturnType<typeof useStateLayer>;
  let mapCategories!: ReturnType<typeof useMapCategories>;
  function Workspace() {
    state = useStateLayer();
    mapCategories = useMapCategories();
    return null;
  }
  render(
    <DataLayerProvider
      data={[{ Country: "USA" }, { Country: "US" }]}
      charts={[]}
    >
      <CalculationEditorProvider>
        <Workspace />
      </CalculationEditorProvider>
    </DataLayerProvider>
  );
  await act(async () => {
    await state.addCalculation({
      resultColumnName: "Group",
      expression: parseExpression('recode(["Country"], "US", "USA")'),
    });
  });
  vi.mocked(parseExpression).mockClear();
  act(() => mapCategories!("Group"));
  expect(screen.getByText("1 value mapped · others kept")).toBeInTheDocument();
  expect(parseExpression).not.toHaveBeenCalled();

  const all = screen.getByRole("checkbox", { name: "Select shown values" });
  expect(all).toHaveAttribute("aria-checked", "false");
  fireEvent.click(screen.getByRole("checkbox", { name: "Select “US”" }));
  expect(all).toHaveAttribute("aria-checked", "mixed");
  // From partial, the header box selects every shown value, then clears them.
  fireEvent.click(all);
  expect(all).toHaveAttribute("aria-checked", "true");
  fireEvent.click(all);
  expect(all).toHaveAttribute("aria-checked", "false");
});

it("lists a mapping of true and false text by the booleans its field holds", async () => {
  let state!: ReturnType<typeof useStateLayer>;
  let mapCategories!: ReturnType<typeof useMapCategories>;
  function Workspace() {
    state = useStateLayer();
    mapCategories = useMapCategories();
    return null;
  }
  render(
    <DataLayerProvider data={[{ Paid: "TRUE" }, { Paid: "false" }]} charts={[]}>
      <CalculationEditorProvider>
        <Workspace />
      </CalculationEditorProvider>
    </DataLayerProvider>
  );
  await act(async () => {
    await state.addCalculation({
      resultColumnName: "Status",
      expression: parseExpression('recode(["Paid"], "TRUE", "Paid", "Open")'),
    });
  });
  act(() => mapCategories!("Status"));
  const result = screen.getByRole("region", { name: /Result/ });
  expect(within(result).getByText(/2 → 2 categories/)).toBeInTheDocument();
  expect(screen.getAllByRole("checkbox", { name: /^Select / })).toHaveLength(3);
});
