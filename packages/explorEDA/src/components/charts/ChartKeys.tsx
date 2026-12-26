import {
  createContext,
  useContext,
  useEffect,
  useRef,
  type KeyboardEvent,
  type ReactNode,
} from "react";

const InsideChart = createContext(false);

/** Set on a mark this component took out of the tab order. */
const OFF = "data-chart-stop";
/** Marks and axis parts that are tab stops, or were until this took them out. */
const DRAWN = [
  `svg [role="button"]`,
  "svg rect[data-cell]",
  ".eda-missingness-row",
  ".eda-fit-label",
];
/** Table marks and headings are plain buttons, with no tabindex until now. */
const STOPS = [
  ...DRAWN.flatMap((mark) => [`${mark}[tabindex="0"]`, `${mark}[${OFF}]`]),
  ".eda-pivot-cell",
  ".eda-pivot-filter",
  ".eda-missingness-field > button",
  ".eda-column-heading button",
  ".eda-summary-sort",
  ".eda-pc-axis-head button",
].join();
/** A table's headings and field names act as its axes, as do axis headers. */
const AXES = [
  ".chart-guide",
  ".eda-axis-hidden",
  ".eda-pivot-filter",
  ".eda-missingness-field",
  ".eda-column-heading",
  ".eda-summary-sort",
  ".eda-pc-axis-head",
].join();
const GRID = ".chart-guide-hit";

const STEPS: Record<string, number> = {
  ArrowRight: 1,
  ArrowDown: 1,
  ArrowLeft: -1,
  ArrowUp: -1,
  Home: -Infinity,
  End: Infinity,
};

/**
 * The marks in drawing order, then the axis parts and grid lines: each group
 * is one tab stop.
 */
function stopGroups(root: Element) {
  const marks: Element[] = [];
  const axes: Element[] = [];
  const grid: Element[] = [];
  for (const element of root.querySelectorAll(STOPS)) {
    // Arrow keys move a callout, so each one stays its own stop.
    if (!element.closest(".eda-annotations")) {
      const group = element.closest(AXES)
        ? axes
        : element.matches(GRID)
          ? grid
          : marks;
      group.push(element);
    }
  }
  return [marks, [...axes, ...grid]];
}

/**
 * Where a mark sits across a grid, so Up and Down can stay in its column: a
 * table cell counted from the end of its row, which a spanning row heading
 * does not move, or a drawn matrix cell's left edge.
 */
function column(element: Element) {
  const cell = element.closest("td");
  if (cell) {
    const row = cell.parentElement as HTMLTableRowElement;
    return row.cells.length - cell.cellIndex;
  }
  return element.matches("rect[data-cell]")
    ? element.getAttribute("x")
    : undefined;
}

/** Leaves `current`, or else the first element, as the group's one tab stop. */
function setStop(group: Element[], current?: Element) {
  const stop = current ?? group.find((item) => !item.hasAttribute(OFF));
  for (const element of group) {
    if (element === (stop ?? group[0])) {
      if (element.hasAttribute(OFF)) {
        element.removeAttribute(OFF);
        element.setAttribute("tabindex", "0");
      }
    } else if (!element.hasAttribute(OFF)) {
      element.setAttribute(OFF, "off");
      element.setAttribute("tabindex", "-1");
    }
  }
}

/**
 * Makes a chart's marks one tab stop and its axis parts another; arrow keys
 * move inside each. It reads the drawn chart, so a chart that lists its marks
 * as plain tab stops needs nothing more. A chart that handles arrow keys
 * itself keeps them.
 */
export function ChartKeys({ children }: { children: ReactNode }) {
  const inside = useContext(InsideChart);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const root = ref.current;
    if (!root || inside) {
      return;
    }
    const update = () => stopGroups(root).forEach((group) => setStop(group));
    update();
    const observer = new MutationObserver(update);
    observer.observe(root, {
      childList: true,
      subtree: true,
      attributeFilter: ["tabindex"],
    });
    return () => observer.disconnect();
  }, [inside]);

  if (inside) {
    return children;
  }

  const groupOf = (target: EventTarget) =>
    stopGroups(ref.current!).find((group) => group.includes(target as Element));

  const onKeyDown = (event: KeyboardEvent) => {
    const step = STEPS[event.key];
    if (
      step === undefined ||
      event.defaultPrevented ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey
    ) {
      return;
    }
    const group = groupOf(event.target);
    if (!group || group.length < 2) {
      return;
    }
    event.preventDefault();
    const target = event.target as Element;
    const at = column(target);
    const line =
      at !== undefined && /^Arrow(Up|Down)$/.test(event.key)
        ? group.filter((item) => column(item) === at)
        : group;
    const from = line.indexOf(target);
    const to = Math.max(0, Math.min(line.length - 1, from + step));
    (line[to] as SVGElement).focus();
  };

  return (
    <InsideChart.Provider value>
      <div
        ref={ref}
        className="contents"
        onKeyDown={onKeyDown}
        onFocus={(event) => {
          const group = groupOf(event.target);
          if (group) {
            setStop(group, event.target);
          }
        }}
      >
        {children}
      </div>
    </InsideChart.Provider>
  );
}
