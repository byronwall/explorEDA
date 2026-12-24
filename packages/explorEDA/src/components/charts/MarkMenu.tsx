import type { MouseEvent } from "react";
import { Ban, Copy, Filter as FilterIcon, type LucideIcon } from "lucide-react";
import { toast } from "sonner";
import {
  DropdownMenuItem,
  DropdownMenuLabel,
} from "@/components/ui/dropdown-menu";
import { formatFilterLabel, useFieldFormatting } from "../ActiveFilterStatus";
import { excludeMark, onlyMark } from "@/lib/pick";
import { isMissingValue } from "@/lib/valueParsing";
import { useDataLayer } from "@/providers/DataLayerProvider";
import type { ChartSettings } from "@/types/ChartTypes";
import type { Filter } from "@/types/FilterTypes";

/** A mark under a right-click: the same filters its click would pick. */
export interface OfferedMark {
  mark: Filter[];
  /** The fields its chart's pick can cover, as `pickMark` takes them. */
  fields?: readonly string[];
  /** Picks the mark alone, for a mark that `pickMark` does not join. */
  only?: () => void;
  /** The mark picks whole people or things, so its other values overlap it. */
  entities?: boolean;
}

const offers = new WeakMap<Event, OfferedMark>();

/**
 * Puts a mark's values in the menu that the chart's panel opens for this
 * right-click. Call it from the mark's `onContextMenu`, and let the event go
 * on to the panel.
 */
export function offerMark(
  event: MouseEvent,
  mark: Filter[],
  more?: Omit<OfferedMark, "mark">
) {
  if (mark.length) offers.set(event.nativeEvent, { mark, ...more });
}

export const offeredMark = (event: MouseEvent) => offers.get(event.nativeEvent);

/** What Copy value writes: the mark's values, as the data holds them. */
function valueText(mark: Filter[]) {
  const texts = mark.map((filter) => {
    if (filter.field === "__ID") return undefined;
    if (filter.type === "value")
      return filter.values.some(isMissingValue)
        ? undefined
        : filter.values.join(", ");
    if (filter.type === "range" || filter.type === "date-range")
      return [...new Set([filter.min, filter.max])]
        .filter((bound) => bound !== undefined)
        .join(" to ");
    return undefined;
  });
  return texts.every(Boolean) ? texts.join("\t") : undefined;
}

interface MarkAction {
  id: string;
  label: string;
  icon: LucideIcon;
  run: () => void;
}

/** What a chart offers for a mark, in the order of a table cell's menu. */
export function useMarkActions(settings: ChartSettings) {
  const getColumnData = useDataLayer((state) => state.getColumnData);
  const updateChart = useDataLayer((state) => state.updateChart);
  return ({ mark, fields, only, entities }: OfferedMark): MarkAction[] => {
    const save = (filters: Filter[]) => updateChart(settings.id, { filters });
    const text = only ? undefined : valueText(mark);
    const [first] = mark;
    // Only the other values of one field can be saved as a filter.
    const value =
      !only &&
      mark.length === 1 &&
      first!.type === "value" &&
      first!.field !== "__ID"
        ? first
        : undefined;
    const one = value?.values.length === 1;
    const missing = one && isMissingValue(value.values[0]);
    const rest =
      value &&
      !entities &&
      excludeMark(
        settings.filters,
        value,
        Object.values(getColumnData(value.field)),
        fields
      );
    const actions: MarkAction[] = [];
    if (text)
      actions.push({
        id: "copy-value",
        label: "Copy value",
        icon: Copy,
        run: () =>
          void navigator.clipboard
            ?.writeText(text)
            .then(() => toast("Value copied"))
            .catch(() => toast.error("Copying to the clipboard failed")),
      });
    actions.push({
      id: "only",
      label: missing
        ? "Only rows missing a value"
        : one && !entities
          ? "Only rows with this value"
          : "Only these rows",
      icon: FilterIcon,
      run: only ?? (() => save(onlyMark(settings.filters, mark, fields))),
    });
    if (rest)
      actions.push({
        id: "exclude",
        label: missing
          ? "Exclude rows missing a value"
          : one
            ? "Exclude this value"
            : "Exclude these values",
        icon: Ban,
        run: () => save(rest),
      });
    return actions;
  };
}

/** The value items of a mark's menu. Put the image items after them. */
export function MarkMenuItems({
  settings,
  offer,
}: {
  settings: ChartSettings;
  offer: OfferedMark;
}) {
  const formatting = useFieldFormatting();
  const actions = useMarkActions(settings)(offer);
  return (
    <>
      <DropdownMenuLabel className="truncate">
        {offer.mark
          .map((filter) => formatFilterLabel(filter, formatting))
          .join(" · ")}
      </DropdownMenuLabel>
      {actions.map(({ id, label, icon: Icon, run }) => (
        <DropdownMenuItem key={id} onSelect={run}>
          <Icon aria-hidden="true" />
          {label}
        </DropdownMenuItem>
      ))}
    </>
  );
}
