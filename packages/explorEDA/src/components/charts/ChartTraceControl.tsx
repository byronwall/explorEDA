import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Waypoints } from "lucide-react";
import { ActionTooltip } from "@/components/ui/tooltip";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";

const CloseTrace = createContext<(() => void) | undefined>(undefined);

/** Closes the trace popover, for actions that move the user elsewhere. */
export function useCloseTrace() {
  return useContext(CloseTrace);
}

export interface ChartTraceControlProps {
  selection: unknown;
  onClear: () => void;
  children: ReactNode;
  heading?: string;
  emptyText?: string;
  ariaLabel?: string;
}

export function ChartTraceControl({
  selection,
  onClear,
  children,
  heading = "Chart trace",
  emptyText = "Alt-click a chart object to trace it.",
  ariaLabel = "Chart trace inspector",
}: ChartTraceControlProps) {
  const [open, setOpen] = useState(false);
  // The mark that opened the trace, which gets focus back when it closes.
  const opener = useRef<Element | null>(null);
  useEffect(() => {
    if (!selection) return;
    const from = document.activeElement;
    opener.current = from === document.body ? null : from;
    setOpen(true);
  }, [selection]);

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) onClear();
      }}
    >
      <ActionTooltip content="Trace chart objects">
        <PopoverTrigger asChild>
          <Button variant="ghost" size="icon" aria-label="Trace chart objects">
            <Waypoints className="h-4 w-4" />
          </Button>
        </PopoverTrigger>
      </ActionTooltip>
      <PopoverContent
        align={
          typeof window !== "undefined" && window.innerWidth < 700
            ? "start"
            : "end"
        }
        side={
          typeof window !== "undefined" && window.innerWidth < 700
            ? "bottom"
            : "left"
        }
        collisionPadding={12}
        className="eda-trace-popover w-[min(20rem,calc(100vw-1.5rem))] max-h-[min(70vh,var(--radix-popover-content-available-height))] overflow-y-auto"
        aria-label={ariaLabel}
        onInteractOutside={() => {
          opener.current = null;
        }}
        onCloseAutoFocus={(event) => {
          const from = opener.current;
          opener.current = null;
          if (
            from?.isConnected &&
            (from instanceof SVGElement || from instanceof HTMLElement)
          ) {
            event.preventDefault();
            from.focus({ preventScroll: true });
          }
        }}
      >
        <div className="space-y-3 text-xs">
          <header className="eda-trace-header">
            <h3 className="text-sm font-semibold">{heading}</h3>
            <p className="text-muted-foreground">
              {selection
                ? "How this object comes from your data and settings."
                : emptyText}
            </p>
          </header>
          <CloseTrace.Provider
            value={() => {
              setOpen(false);
              onClear();
            }}
          >
            {children}
          </CloseTrace.Provider>
        </div>
      </PopoverContent>
    </Popover>
  );
}
