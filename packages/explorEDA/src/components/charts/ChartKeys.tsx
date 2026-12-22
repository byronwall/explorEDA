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
const STOPS = `svg [role="button"][tabindex="0"], svg [role="button"][${OFF}]`;
const AXES = ".chart-guide, .eda-axis-hidden";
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
    const from = group.indexOf(event.target as Element);
    const to = Math.max(0, Math.min(group.length - 1, from + step));
    (group[to] as SVGElement).focus();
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
