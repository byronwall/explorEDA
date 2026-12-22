import { cn } from "@/lib/utils";
import { useEffect, useRef, useState, type ComponentProps } from "react";

/**
 * A `<pre>` that is a tab stop while its text is cut off, so arrow keys can
 * scroll it. Text that fits adds no stop.
 */
export function ScrollPre({ className, ...props }: ComponentProps<"pre">) {
  const ref = useRef<HTMLPreElement>(null);
  const [scrolls, setScrolls] = useState(false);
  useEffect(() => {
    const pre = ref.current;
    if (!pre) {
      return;
    }
    const measure = () =>
      setScrolls(
        pre.scrollWidth > pre.clientWidth || pre.scrollHeight > pre.clientHeight
      );
    // The box changes with the window, the content with the code.
    const observer = new ResizeObserver(measure);
    observer.observe(pre);
    for (const child of pre.children) {
      observer.observe(child);
    }
    measure();
    return () => observer.disconnect();
  }, [props.children]);
  return (
    <pre
      ref={ref}
      tabIndex={scrolls ? 0 : undefined}
      className={cn(
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
        className
      )}
      {...props}
    />
  );
}
