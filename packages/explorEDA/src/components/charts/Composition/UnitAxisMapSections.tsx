import { FieldSelector } from "@/components/FieldSelector";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useDataLayer } from "@/providers/DataLayerProvider";
import { Plus, Trash2 } from "lucide-react";
import { useId } from "react";
import { labelsAt } from "./compositionEdits";
import { stepSize } from "./axisLines";
import {
  PROJECTIONS,
  type AxisLine,
  type AxisSide,
  type CompositionDefinition,
  type FrameProjection,
  type UnitElement,
} from "./compositionTypes";
import {
  DraftSetting,
  OptionalColorSetting,
  readNumbers,
  WhereSetting,
} from "./extraSettings";
import { NumberSetting, Segmented } from "./inspectorControls";
import { inksOn } from "./resolveUnit";

const PROJECTION_NAMES: Record<FrameProjection["type"], string> = {
  mercator: "Mercator",
  equirectangular: "Equirectangular",
  equalEarth: "Equal Earth",
  albers: "Albers",
  stereographic: "Stereographic",
  orthographic: "Orthographic (globe)",
};

const SHOWN = [
  { value: true, label: "Show", tooltip: "Draw it" },
  { value: false, label: "Hide", tooltip: "Leave it out of the graphic" },
] as const;

/** Makes the frame a map, with its turn and graticule. */
export function MapSection({
  unit,
  definition,
  onChange,
}: {
  unit: UnitElement;
  definition: CompositionDefinition;
  onChange: (patch: Partial<UnitElement>) => void;
}) {
  const id = useId();
  const map = unit.projection;
  const update = (patch: Partial<FrameProjection>) =>
    map && onChange({ projection: { ...map, ...patch } });
  return (
    <section className="eda-setting-section" aria-label="Map">
      <h5>Map</h5>
      <div className="eda-setting-grid">
        <Label htmlFor={`${id}-projection`}>Projection</Label>
        <select
          id={`${id}-projection`}
          className="eda-composition-select"
          value={map?.type ?? ""}
          onChange={(event) => {
            const type = event.target.value as FrameProjection["type"] | "";
            onChange({
              projection: type ? { ...map, type } : undefined,
            });
          }}
        >
          <option value="">Not a map</option>
          {PROJECTIONS.map((type) => (
            <option key={type} value={type}>
              {PROJECTION_NAMES[type]}
            </option>
          ))}
        </select>
        {map && (
          <>
            <DraftSetting
              label="Rotate"
              placeholder="Longitude, latitude, roll"
              value={map.rotate?.join(", ") ?? ""}
              onCommit={(text) => {
                const angles = readNumbers(text);
                if (!angles || angles.length > 3) return false;
                update({ rotate: angles.length ? angles : undefined });
              }}
            />
            <span className="eda-setting-label">Graticule</span>
            <Segmented
              label="Graticule"
              value={map.graticule !== undefined}
              options={SHOWN}
              onChange={(on) =>
                update(
                  on
                    ? { graticule: map.graticule ?? 15 }
                    : { graticule: undefined, graticuleColor: undefined }
                )
              }
            />
            {map.graticule !== undefined && (
              <>
                <NumberSetting
                  label="Every °"
                  min={1}
                  max={90}
                  value={map.graticule}
                  onChange={(graticule) => update({ graticule })}
                />
                <OptionalColorSetting
                  label="Line color"
                  value={map.graticuleColor}
                  fallback={inksOn(definition.artboard.background).grid}
                  unset="grid color"
                  onChange={(graticuleColor) => update({ graticuleColor })}
                />
              </>
            )}
          </>
        )}
      </div>
    </section>
  );
}

const SIDES: { value: AxisSide; label: string }[] = [
  { value: "bottom", label: "Bottom" },
  { value: "top", label: "Top" },
  { value: "left", label: "Left" },
  { value: "right", label: "Right" },
];

const TICKS = [
  {
    value: "auto" as const,
    label: "Steps",
    tooltip: "Tidy steps, or the places you list",
  },
  {
    value: "data" as const,
    label: "Data",
    tooltip: "One tick at each value of the scale's field",
  },
  { value: "none" as const, label: "None", tooltip: "No ticks or labels" },
];

/** Axes placed beside the frame, which replace the automatic axis. */
export function AxesSection({
  unit,
  definition,
  onChange,
}: {
  unit: UnitElement;
  definition: CompositionDefinition;
  onChange: (patch: Partial<UnitElement>) => void;
}) {
  const axes = unit.axes ?? [];
  const numeric = definition.scales.filter((scale) => scale.kind === "numeric");
  const first =
    numeric[0] ?? definition.scales.find((scale) => scale.kind === "position");
  const set = (next: AxisLine[]) =>
    onChange({ axes: next.length ? next : undefined });
  const add = () => {
    if (!first) return;
    let n = 1;
    while (axes.some((axis) => axis.id === `axis-${n}`)) n += 1;
    set([...axes, { id: `axis-${n}`, scaleId: first.id, side: "bottom" }]);
  };
  return (
    <section className="eda-setting-section" aria-label="Axes">
      <div className="eda-composition-section-head">
        <h5>Axes</h5>
        <Button
          variant="ghost"
          size="sm"
          className="h-6 px-2"
          disabled={!first}
          tooltip="Place an axis on one side of the frame. Placed axes replace the automatic axis and grid."
          onClick={add}
        >
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          Axis
        </Button>
      </div>
      {axes.map((axis, index) => (
        <AxisFields
          key={axis.id}
          name={`Axis ${index + 1}`}
          axis={axis}
          definition={definition}
          onChange={(patch) =>
            set(
              axes.map((item) =>
                item.id === axis.id ? { ...item, ...patch } : item
              )
            )
          }
          onRemove={() => set(axes.filter((item) => item.id !== axis.id))}
        />
      ))}
    </section>
  );
}

function AxisFields({
  name,
  axis,
  definition,
  onChange,
  onRemove,
}: {
  name: string;
  axis: AxisLine;
  definition: CompositionDefinition;
  onChange: (patch: Partial<AxisLine>) => void;
  onRemove: () => void;
}) {
  const id = useId();
  const profiles = useDataLayer((state) => state.fieldProfiles);
  const ink = inksOn(definition.artboard.background);
  const position =
    definition.scales.find((scale) => scale.id === axis.scaleId)?.kind ===
    "position";
  const across = axis.side === "top" || axis.side === "bottom";
  const scales = definition.scales.filter(
    (scale) => scale.kind === "numeric" || (scale.kind === "position" && across)
  );
  const ticks = axis.ticks ?? "auto";
  // Bins have no values of their own to tick.
  const tickOptions = position
    ? TICKS.filter((option) => option.value !== "data")
    : TICKS;
  const data = ticks === "data" && !position;
  const stepped = ticks !== "none" && !data;
  return (
    <div className="eda-composition-mark">
      <div className="eda-composition-section-head">
        <span className="eda-composition-mark-name">{name}</span>
        <Button
          variant="ghost"
          size="icon"
          className="h-6 w-6"
          aria-label={`Remove ${name}`}
          tooltip="Remove this axis"
          onClick={onRemove}
        >
          <Trash2 className="h-3.5 w-3.5" />
        </Button>
      </div>
      <div className="eda-setting-grid">
        <Label htmlFor={`${id}-scale`}>Scale</Label>
        <select
          id={`${id}-scale`}
          className="eda-composition-select"
          value={axis.scaleId}
          onChange={(event) => onChange({ scaleId: event.target.value })}
        >
          {scales.map((scale) => (
            <option key={scale.id} value={scale.id}>
              {scale.name}
            </option>
          ))}
        </select>
        <Label htmlFor={`${id}-side`}>Side</Label>
        <select
          id={`${id}-side`}
          className="eda-composition-select"
          value={axis.side}
          onChange={(event) =>
            onChange({ side: event.target.value as AxisSide })
          }
        >
          {SIDES.filter(
            (side) =>
              !position || side.value === "top" || side.value === "bottom"
          ).map((side) => (
            <option key={side.value} value={side.value}>
              {side.label}
            </option>
          ))}
        </select>
        <Label htmlFor={`${id}-title`}>Title</Label>
        <Input
          id={`${id}-title`}
          placeholder="No title"
          value={axis.title ?? ""}
          onChange={(event) =>
            onChange({ title: event.target.value || undefined })
          }
        />
        <span className="eda-setting-label">Ticks</span>
        <Segmented
          label={`${name} ticks`}
          value={ticks}
          options={tickOptions}
          onChange={(next) =>
            onChange({ ticks: next === "auto" ? undefined : next })
          }
        />
        {stepped && (position || !axis.values) && (
          <DraftSetting
            label={position ? "Every nth" : "Step"}
            placeholder={position ? "As many as fit" : "Tidy, or 10, 15m, 1d"}
            value={axis.step === undefined ? "" : String(axis.step)}
            onCommit={(text) => {
              if (!text) return onChange({ step: undefined });
              if (stepSize(text) === undefined) return false;
              const number = Number(text);
              onChange({ step: Number.isFinite(number) ? number : text });
            }}
          />
        )}
        {stepped && !position && (
          <>
            <DraftSetting
              label="At values"
              placeholder="Places, comma-separated"
              value={axis.values?.join(", ") ?? ""}
              onCommit={(text) => {
                const values = readNumbers(text);
                if (!values) return false;
                onChange({
                  values: values.length ? values : undefined,
                  // Labels belong to their places, so they go when those do.
                  labels:
                    axis.values && axis.labels
                      ? values.length
                        ? labelsAt(axis.values, axis.labels, values)
                        : undefined
                      : axis.labels,
                });
              }}
            />
            <DraftSetting
              label="Labels"
              placeholder="One per tick, comma-separated"
              value={axis.labels?.join(", ") ?? ""}
              onCommit={(text) =>
                onChange({
                  labels: text
                    ? text.split(",").map((label) => label.trim())
                    : undefined,
                })
              }
            />
          </>
        )}
        {data && (
          <>
            <Label>Name by</Label>
            <FieldSelector
              label=""
              placeholder="The value"
              value={axis.labelField ?? ""}
              allowClear
              fields={profiles.map((profile) => profile.name)}
              onChange={(labelField) =>
                onChange({ labelField: labelField || undefined })
              }
            />
            <WhereSetting
              where={axis.where}
              onChange={(where) => onChange({ where })}
            />
          </>
        )}
        {(data || (position && ticks !== "none")) && (
          <>
            <Label htmlFor={`${id}-only`}>Only</Label>
            <Input
              id={`${id}-only`}
              placeholder="Comma-separated labels, or blank for all"
              value={axis.labelValues ?? ""}
              onChange={(event) =>
                onChange({ labelValues: event.target.value || undefined })
              }
            />
          </>
        )}
        {ticks !== "none" && (
          <>
            <span className="eda-setting-label">Grid</span>
            <Segmented
              label={`${name} grid`}
              value={Boolean(axis.grid)}
              options={SHOWN}
              onChange={(grid) => onChange({ grid: grid || undefined })}
            />
            {axis.grid && (
              <OptionalColorSetting
                label="Grid color"
                value={axis.gridColor}
                fallback={ink.grid}
                unset="default"
                onChange={(gridColor) => onChange({ gridColor })}
              />
            )}
            <NumberSetting
              label="Tick length"
              min={0}
              max={40}
              value={axis.tick ?? 0}
              onChange={(tick) => onChange({ tick: tick || undefined })}
            />
            <NumberSetting
              label="Turn labels"
              min={-90}
              max={90}
              value={axis.rotate ?? 0}
              onChange={(rotate) => onChange({ rotate: rotate || undefined })}
            />
          </>
        )}
        <NumberSetting
          label="Offset"
          min={-400}
          max={400}
          value={axis.offset ?? 0}
          onChange={(offset) => onChange({ offset: offset || undefined })}
        />
        <NumberSetting
          label="Text size"
          min={6}
          max={40}
          value={axis.fontSize ?? 10}
          onChange={(fontSize) =>
            onChange({ fontSize: fontSize === 10 ? undefined : fontSize })
          }
        />
        <OptionalColorSetting
          label="Color"
          value={axis.color}
          fallback={ink.text}
          unset="default"
          onChange={(color) => onChange({ color })}
        />
      </div>
    </div>
  );
}
