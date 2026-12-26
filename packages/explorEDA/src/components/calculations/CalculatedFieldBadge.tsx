import { useEffect, useRef, useState, type ReactNode } from "react";
import { useDataLayer } from "@/providers/DataLayerProvider";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Workflow } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useCalculationEditor } from "./CalculationEditor";
import { calculationValue, dependentCalculations } from "./calculationHelpers";
import { FieldMetadata, resolveFieldProfile } from "@/components/FieldMetadata";

export function CalculatedFieldBadge({
  field,
  showName = false,
  rowId = 0,
  children,
  hoverOpen = true,
  side = "bottom",
}: {
  field: string;
  showName?: boolean;
  rowId?: number;
  children?: ReactNode;
  hoverOpen?: boolean;
  side?: "bottom" | "left" | "top" | "right";
}) {
  const calculations = useDataLayer((state) => state.calculations) ?? [];
  const manager = useDataLayer((state) => state.calculationManager);
  const data = useDataLayer((state) => state.data);
  const fieldProfiles = useDataLayer((state) => state.fieldProfiles);
  const getColumnData = useDataLayer((state) => state.getColumnData);
  const getFieldLabel = useDataLayer((state) => state.getFieldLabel);
  const editor = useCalculationEditor();
  const calc = calculations.find((item) => item.resultColumnName === field);
  const [open, setOpen] = useState(false);
  const pinned = useRef(false);
  const restoreFocus = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const trigger = useRef<HTMLButtonElement>(null);
  const cancelTimer = () => clearTimeout(timer.current);
  useEffect(() => () => clearTimeout(timer.current), []);
  if (!calc || !editor) return <>{children}</>;
  const label = getFieldLabel(field);
  const leave = () => {
    cancelTimer();
    if (!pinned.current) timer.current = setTimeout(() => setOpen(false), 180);
  };
  const errors = open ? manager.getErrors(field) : new Map<number, string>();
  const value = open ? manager.executeCalculation(calc).get(rowId) : undefined;
  const profile = open
    ? resolveFieldProfile(field, fieldProfiles, getColumnData)
    : undefined;
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) pinned.current = false;
      }}
    >
      <PopoverTrigger asChild>
        <button
          ref={trigger}
          type="button"
          className={
            children !== undefined ? "eda-calc-cell" : "eda-calc-badge"
          }
          // A cell is named by its value first, then by what it opens.
          aria-label={
            children !== undefined
              ? undefined
              : "Inspect " + label + " calculation"
          }
          onPointerEnter={(event) => {
            if (!hoverOpen || event.pointerType === "touch" || event.buttons)
              return;
            cancelTimer();
            timer.current = setTimeout(() => setOpen(true), 250);
          }}
          onPointerLeave={leave}
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            cancelTimer();
            pinned.current = true;
            restoreFocus.current = true;
            setOpen(true);
          }}
        >
          {children !== undefined ? (
            <>
              {children}
              <span className="sr-only">
                , inspect {label} calculation, row {rowId + 1}
              </span>
            </>
          ) : (
            <>
              <span className="eda-calc-symbol" aria-hidden="true">
                ƒx
              </span>
              {showName && <span>{label}</span>}
            </>
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent
        className="eda-calc-peek"
        align="start"
        side={side}
        collisionPadding={12}
        onPointerEnter={cancelTimer}
        onPointerLeave={leave}
        onOpenAutoFocus={(event) => {
          if (!pinned.current) event.preventDefault();
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (restoreFocus.current) trigger.current?.focus();
          restoreFocus.current = false;
        }}
      >
        <div className="eda-calc-peek-heading">
          <FieldMetadata profile={profile} label={label} compact />
          <span>Calculated field</span>
        </div>
        <pre>{calc.expression.rawInput}</pre>
        <dl className="eda-calc-peek-facts">
          <dt>Uses</dt>
          <dd>
            {calc.expression.dependencies.length
              ? calc.expression.dependencies.join(", ")
              : "Constant values"}
          </dd>
          <dt>Row {rowId + 1}</dt>
          <dd>
            <strong>{errors.get(rowId) ?? calculationValue(value)}</strong>
          </dd>
          <dt>Rows</dt>
          <dd>
            {errors.size
              ? errors.size.toLocaleString() +
                " of " +
                data.length.toLocaleString() +
                " failed"
              : "All " + data.length.toLocaleString() + " valid"}
          </dd>
          <dt>Dependents</dt>
          <dd>{dependentCalculations(calculations, field).length}</dd>
        </dl>
        <div className="eda-calc-peek-actions">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              setOpen(false);
              pinned.current = false;
              restoreFocus.current = false;
              editor.open(field, rowId, trigger.current);
            }}
          >
            <Workflow aria-hidden="true" />
            Inspect chain & edit
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
