import { FieldSelector } from "@/components/FieldSelector";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { X } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { FONT_STACKS, type RowTest } from "./compositionTypes";

/**
 * A color that can be unset. Unset, it shows `fallback`; `inherits` says the
 * fallback is what draws then, so picking it writes nothing.
 */
export function OptionalColorSetting({
  label,
  value,
  fallback,
  unset,
  inherits = true,
  onChange,
}: {
  label: string;
  value: string | undefined;
  fallback: string;
  /** What draws while unset, such as "none". */
  unset: string;
  inherits?: boolean;
  onChange: (value: string | undefined) => void;
}) {
  const id = useId();
  return (
    <>
      <Label htmlFor={id}>{label}</Label>
      <div className="eda-composition-color">
        <input
          id={id}
          type="color"
          value={value ?? fallback}
          onChange={(event) => {
            const next = event.target.value;
            onChange(inherits && next === fallback ? undefined : next);
          }}
        />
        <span className={value ? "font-mono" : "text-muted-foreground"}>
          {value ?? unset}
        </span>
        {value !== undefined && (
          <Button
            variant="ghost"
            size="icon"
            className="h-6 w-6"
            aria-label={`Clear ${label}`}
            tooltip={`Clear ${label}`}
            onClick={() => onChange(undefined)}
          >
            <X className="h-3.5 w-3.5" />
          </Button>
        )}
      </div>
    </>
  );
}

/**
 * Text that commits on Enter or on leaving the box, for lists and numbers that
 * are not valid while half typed. `onCommit` returns false to refuse the text.
 */
export function DraftSetting({
  label,
  value,
  placeholder,
  onCommit,
}: {
  label: string;
  value: string;
  placeholder?: string;
  onCommit: (text: string) => boolean | void;
}) {
  const id = useId();
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = () => {
    if (draft !== value && onCommit(draft.trim()) === false) setDraft(value);
  };
  return (
    <>
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        placeholder={placeholder}
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => event.key === "Enter" && commit()}
      />
    </>
  );
}

/** Comma-separated numbers; undefined when any part is not one. */
export function readNumbers(text: string): number[] | undefined {
  const parts = text.split(",").map((part) => part.trim());
  const numbers = parts.filter(Boolean).map(Number);
  return numbers.every(Number.isFinite) ? numbers : undefined;
}

export function FontSetting({
  label,
  value,
  unset,
  onChange,
}: {
  label: string;
  value: string | undefined;
  /** The choice that writes nothing, such as "Artboard's". */
  unset: string;
  onChange: (font: string | undefined) => void;
}) {
  const id = useId();
  return (
    <>
      <Label htmlFor={id}>{label}</Label>
      <select
        id={id}
        className="eda-composition-select"
        value={value ?? ""}
        onChange={(event) => onChange(event.target.value || undefined)}
      >
        <option value="">{unset}</option>
        {Object.keys(FONT_STACKS).map((font) => (
          <option key={font} value={font}>
            {font}
          </option>
        ))}
        {value && !(value in FONT_STACKS) && (
          <option value={value}>{value}</option>
        )}
      </select>
    </>
  );
}

/**
 * The rows something draws. A field alone would keep no rows, so nothing is
 * written until it has values.
 */
export function WhereSetting({
  where,
  onChange,
}: {
  where: RowTest | undefined;
  onChange: (where: RowTest | undefined) => void;
}) {
  const id = useId();
  const [pending, setPending] = useState("");
  const field = where?.field ?? pending;
  return (
    <>
      <Label>Only rows</Label>
      <FieldSelector
        label=""
        placeholder="Every row"
        value={field}
        allowClear
        onChange={(next) => {
          setPending(next);
          if (!next) onChange(undefined);
          else if (where) onChange({ ...where, field: next });
        }}
      />
      {field && (
        <>
          <Label htmlFor={id}>Keep</Label>
          <Input
            id={id}
            placeholder="Values to keep, comma-separated"
            value={where?.values ?? ""}
            onChange={(event) => {
              setPending(field);
              const values = event.target.value;
              onChange(values ? { field, values } : undefined);
            }}
          />
        </>
      )}
    </>
  );
}
