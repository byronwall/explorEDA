import type { FocusEvent, KeyboardEvent } from "react";

/**
 * Two gaps in Radix's focus scope, closed for every dialog and popover here.
 * Pass each handler to the layer's content.
 */

/** Where focus was going when each layer's content last lost it. */
const headed = new WeakMap<Element, HTMLElement | SVGElement>();

/** Notes where focus goes next inside the layer. Pairs with `keepFocus`. */
export function noteFocus(event: FocusEvent<HTMLElement>) {
  const layer = event.currentTarget;
  const next = event.relatedTarget;
  if (
    (next instanceof HTMLElement || next instanceof SVGElement) &&
    next !== layer &&
    layer.contains(next)
  ) {
    headed.set(layer, next);
  } else {
    headed.delete(layer);
  }
}

/**
 * When a node goes away while nothing has focus, Radix's trap focuses the
 * layer itself. A chart removes its readout as focus leaves a mark, so Tab
 * from the mark went back to the top of the dialog. This sends focus on to
 * where it was going.
 */
export function keepFocus(event: FocusEvent<HTMLElement>) {
  const layer = event.currentTarget;
  const next = headed.get(layer);
  headed.delete(layer);
  if (event.target === layer && next?.isConnected) {
    next.focus();
  }
}

/**
 * Shift+Tab from the first control wraps to the last. A tab list is itself
 * focusable, so Radix takes the list, not its selected tab, for the first
 * control, and focus left for the page behind.
 */
export function wrapFromTabs(event: KeyboardEvent<HTMLElement>) {
  if (event.key !== "Tab" || !event.shiftKey || event.defaultPrevented) {
    return;
  }
  const stops = [
    ...event.currentTarget.querySelectorAll<HTMLElement | SVGElement>("*"),
  ].filter(
    (element) =>
      element.tabIndex >= 0 &&
      !element.matches(":disabled, input[type=hidden]") &&
      element.checkVisibility({ visibilityProperty: true })
  );
  const [first] = stops;
  const from = document.activeElement;
  if (first?.role === "tablist" && first !== from && first.contains(from)) {
    event.preventDefault();
    stops.at(-1)?.focus({ preventScroll: true });
  }
}
