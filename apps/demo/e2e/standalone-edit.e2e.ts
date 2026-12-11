import { expect, test, type Page } from "@playwright/test";

// A standalone chart reports a typed value from its own settings popover
// when a click on the host page, or Escape, closes the popover while the
// field still has focus. The docs example binds a `Chart` with its gear and a
// `ChartSettings` panel to one host state, so the panel shows what the host
// received through `onConfigChange`.

const example = (page: Page) =>
  page.locator('[data-docs-standalone="editable"]');
const panel = (page: Page) => example(page).locator(".eda-standalone").last();
const popover = (page: Page) => page.locator(".eda-settings-popover");

/** Turns the example into a histogram of Price with saved width bins. */
async function makeHistogram(page: Page) {
  const settings = panel(page);
  await settings.getByRole("combobox", { name: "Chart type" }).click();
  await page.getByRole("option", { name: "Bar Chart", exact: true }).click();
  // A bar chart from the scatter keeps its main field, Price, as a histogram.
  await expect(
    settings.getByRole("combobox", { name: /chart field/i })
  ).toHaveText("Price");
  await settings
    .getByRole("group", { name: "Bin edges" })
    .getByRole("radio", { name: "Width" })
    .click();
  await expect(
    settings.getByRole("textbox", { name: "Bin width" })
  ).toBeVisible();
}

async function typeInGear(page: Page, width: string) {
  await example(page)
    .getByRole("button", { name: /configure/i })
    .click();
  const field = popover(page).getByRole("textbox", { name: "Bin width" });
  await field.click();
  await field.fill(width);
  return field;
}

test("a typed Bin width reaches the host when the popover closes", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/docs/standalone-charts");
  await example(page).scrollIntoViewIfNeeded();
  await makeHistogram(page);
  const shown = panel(page).getByRole("textbox", { name: "Bin width" });
  const before = await shown.inputValue();

  // Type, pause, then click the section heading, outside the chart.
  const next = before === "7" ? "9" : "7";
  await typeInGear(page, next);
  await page.waitForTimeout(2000);
  await page.getByRole("heading", { name: "Edit settings at runtime" }).click();
  await expect(popover(page)).toHaveCount(0);
  await expect(shown).toHaveValue(next);

  // The chart still reports the next edit, closed with Escape.
  await typeInGear(page, "3");
  await page.keyboard.press("Escape");
  await expect(popover(page)).toHaveCount(0);
  await expect(shown).toHaveValue("3");
});
