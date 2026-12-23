import { ActionTooltip } from "@/components/ui/tooltip";
import { ArrowRight } from "lucide-react";
import { useSearchParams } from "react-router-dom";
import {
  capabilities,
  catalogue,
  type Capability,
  type ExampleData,
} from "./demos/examples";

const chipClass =
  "rounded-md px-2 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

interface ExampleSelectorProps {
  onSelect: (exampleId: string, tab?: string) => void;
  examplesToShow?: ExampleData[];
}

/**
 * The catalogue of complete analyses. A capability, kept in the address,
 * narrows it to the analyses that show it, and each tab link opens the
 * analysis at that tab.
 */
export function ExampleSelector({
  onSelect,
  examplesToShow = catalogue,
}: ExampleSelectorProps) {
  const [params, setParams] = useSearchParams();
  const offered = (Object.keys(capabilities) as Capability[]).filter((name) =>
    examplesToShow.some((example) =>
      example.tabs?.some((tab) => tab.capabilities.includes(name))
    )
  );
  const capability = offered.find((name) => name === params.get("shows"));
  const choose = (name?: Capability) =>
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        if (name) {
          next.set("shows", name);
        } else {
          next.delete("shows");
        }
        return next;
      },
      { replace: true, preventScrollReset: true }
    );
  const shown = capability
    ? examplesToShow.filter((example) =>
        example.tabs?.some((tab) => tab.capabilities.includes(capability))
      )
    : examplesToShow;

  return (
    <div>
      <div
        role="group"
        aria-label="Find an analysis by capability"
        className="-ml-2 mb-3 flex flex-wrap items-center gap-1"
      >
        <button
          type="button"
          aria-pressed={capability === undefined}
          onClick={() => choose()}
          className={`${chipClass} ${
            capability === undefined
              ? "bg-site-accent/10 text-site-accent"
              : "text-muted-foreground hover:bg-muted hover:text-foreground"
          }`}
        >
          All
        </button>
        {offered.map((name) => (
          <ActionTooltip key={name} content={capabilities[name]}>
            <button
              type="button"
              aria-pressed={capability === name}
              onClick={() => choose(capability === name ? undefined : name)}
              className={`${chipClass} ${
                capability === name
                  ? "bg-site-accent/10 text-site-accent"
                  : "text-muted-foreground hover:bg-muted hover:text-foreground"
              }`}
            >
              {name}
            </button>
          </ActionTooltip>
        ))}
      </div>
      <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
        {shown.map((example) => {
          const Icon = example.icon;
          const { rows, source } = example.dataset;
          return (
            <li
              key={example.id}
              className="group relative grid cursor-pointer gap-x-8 gap-y-3 px-5 py-4 transition-colors focus-within:ring-2 focus-within:ring-inset focus-within:ring-ring hover:bg-accent/40 sm:px-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_1.25rem]"
            >
              <div className="flex min-w-0 items-start gap-3">
                <Icon className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
                <div className="min-w-0">
                  <h3 className="text-base font-semibold leading-snug text-card-foreground">
                    <button
                      type="button"
                      className="text-left after:absolute after:inset-0 after:content-[''] focus-visible:outline-none"
                      onClick={() => onSelect(example.id)}
                    >
                      {example.title}
                    </button>
                  </h3>
                  <p className="mt-0.5 text-sm tabular-nums text-muted-foreground">
                    {rows}
                    {source !== "Real" && ", synthetic"}
                  </p>
                </div>
              </div>
              <ul
                aria-label="Tabs"
                className="ml-8 flex flex-wrap content-start gap-x-5 gap-y-1 text-sm lg:ml-0"
              >
                {example.tabs?.map((tab) => (
                  <li key={tab.name}>
                    <ActionTooltip content={tab.capabilities.join(", ")}>
                      <button
                        type="button"
                        onClick={() => onSelect(example.id, tab.name)}
                        className={`relative z-10 rounded-sm text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                          capability && tab.capabilities.includes(capability)
                            ? "text-site-accent"
                            : "text-muted-foreground hover:text-site-accent"
                        }`}
                      >
                        {tab.name}
                      </button>
                    </ActionTooltip>
                  </li>
                ))}
              </ul>
              <ArrowRight
                aria-hidden="true"
                className="mt-0.5 hidden h-5 w-5 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-site-accent lg:block"
              />
            </li>
          );
        })}
      </ul>
    </div>
  );
}
