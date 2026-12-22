import { catalogue, examples, type ExampleData } from "./examples";

/** Examples drawn as composed report graphics. */
export function isComposition(example: ExampleData) {
  return (
    example.savedData?.charts.some((chart) => chart.type === "composition") ??
    false
  );
}

export interface ExampleGroup {
  id: string;
  heading: string;
  body: string;
  examples: ExampleData[];
}

const unlisted = examples.filter((example) => !example.listed);

/** Report graphics, newest first. */
export const compositionExamples = unlisted.filter(isComposition).reverse();

/** Every example, grouped the way the examples page lists them. */
export const exampleGroups: ExampleGroup[] = [
  {
    id: "analyses",
    heading: "Complete analyses",
    body: "Several tabs each, following one question through a dataset.",
    examples: catalogue,
  },
  {
    id: "report-graphics",
    heading: "Report graphics",
    body: "Finished graphics composed from rows of data. Filters still reach every mark.",
    examples: compositionExamples,
  },
  {
    id: "chart-demos",
    heading: "Chart demos",
    body: "Smaller dashboards that focus on one chart type or workspace feature.",
    examples: unlisted.filter((example) => !isComposition(example)),
  },
];
