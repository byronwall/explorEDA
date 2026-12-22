import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useDataLayer } from "@/providers/DataLayerProvider";
import { parseDateText } from "@/lib/valueParsing";
import { NumericInputEnter } from "../../NumericInputEnter";
import { Input } from "../../ui/input";
import { ToggleGroup, ToggleGroupItem } from "../../ui/toggle-group";
import { ActionTooltip } from "../../ui/tooltip";

export const toggleClass =
  "w-full min-w-0 px-1 text-xs aria-checked:bg-primary/10 aria-checked:font-semibold aria-checked:text-primary";

/**
 * Typing in a field is one host change, reported when the field loses
 * focus, rather than one undo step per keystroke. A field that unmounts
 * while focused, such as in a popover an outside click closed, gets no
 * blur, so the change reports when it unmounts.
 */
export function useHeldTyping() {
  const holdStateChanges = useDataLayer((state) => state.holdStateChanges);
  const release = useRef<(() => void) | null>(null);
  useEffect(
    () => () => {
      release.current?.();
      release.current = null;
    },
    []
  );
  return {
    onFocus: () => {
      release.current ??= holdStateChanges();
    },
    onBlur: () => {
      release.current?.();
      release.current = null;
    },
  };
}

/**
 * Keeps what a person typed when the host changes the chart under a held
 * edit, such as by adding rows. The host's settings bring back the value
 * from before the typing, so the typed one is written again over it. A
 * value the host itself changed, as when it shows another chart, stays.
 */
export function useTypedValue<T>(
  value: T,
  onChange: (value: T) => void,
  {
    stored = (typed) => typed,
    valid = () => true,
  }: {
    /** The value the settings hold for a typed one, such as a rounded edge. */
    stored?: (typed: T) => T;
    /** Whether a typed value still fits what the host set around it. */
    valid?: (typed: T) => boolean;
  } = {}
) {
  const [typed, setTyped] = useState<{
    value: T;
    stored: T;
    before: T;
  }>();
  useLayoutEffect(() => {
    if (!typed || typed.stored === value) return;
    if (typed.before === value && valid(typed.value)) onChange(typed.value);
    else setTyped(undefined);
    // Typing changes the value itself; only the host's change matters here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  return {
    /** The value typed so far, until the edit ends. */
    typed,
    type: (next: T) => {
      setTyped({
        value: next,
        stored: stored(next),
        before: typed ? typed.before : value,
      });
      onChange(next);
    },
    end: () => setTyped(undefined),
  };
}

/** A text field whose typing is one undo step. */
export function HeldInput({
  id,
  value,
  placeholder,
  onChange,
  "aria-label": ariaLabel,
}: {
  id?: string;
  value: string;
  placeholder?: string;
  onChange: (value: string) => void;
  "aria-label"?: string;
}) {
  const typing = useHeldTyping();
  const { typed, type, end } = useTypedValue(value, onChange);
  return (
    <Input
      id={id}
      // The caret stays put when the host's value comes and goes.
      value={typed ? typed.value : value}
      placeholder={placeholder}
      aria-label={ariaLabel}
      onFocus={typing.onFocus}
      onBlur={() => {
        end();
        typing.onBlur();
      }}
      onChange={(event) => type(event.target.value)}
    />
  );
}

const dateText = (time: number) =>
  Number.isFinite(time) ? new Date(time).toISOString().slice(0, 10) : "";

/**
 * A value in data units: a number, or a calendar date on a date axis, which
 * saves as a UTC timestamp.
 */
export function ValueInput({
  id,
  value,
  date,
  onChange,
  "aria-label": ariaLabel,
}: {
  id?: string;
  value: number;
  date?: boolean;
  onChange: (value: number) => void;
  "aria-label"?: string;
}) {
  if (date)
    return (
      <Input
        id={id}
        type="date"
        aria-label={ariaLabel}
        value={dateText(value)}
        onChange={(event) => {
          const time = parseDateText(event.target.value);
          if (Number.isFinite(time)) onChange(time);
        }}
      />
    );
  return (
    <NumericInputEnter
      id={id}
      aria-label={ariaLabel}
      className="max-w-none"
      value={value}
      onChange={onChange}
    />
  );
}

/** A two-way choice, each option explained by a tooltip. */
export function Choice<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; label: string; help: ReactNode; disabled?: boolean }[];
  onChange: (value: T) => void;
}) {
  return (
    <ToggleGroup
      type="single"
      value={value}
      onValueChange={(next) => {
        if (next) onChange(next as T);
      }}
      aria-label={label}
      variant="outline"
      size="sm"
      className="grid w-full"
      style={{ gridTemplateColumns: `repeat(${options.length}, 1fr)` }}
    >
      {options.map((option) => (
        <ActionTooltip key={option.value} content={option.help}>
          <ToggleGroupItem
            value={option.value}
            aria-label={option.label}
            className={toggleClass}
            disabled={option.disabled}
          >
            {option.label}
          </ToggleGroupItem>
        </ActionTooltip>
      ))}
    </ToggleGroup>
  );
}
