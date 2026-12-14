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

/** Turns the example into a histogram of Rating with saved width bins. */
async function makeHistogram(page: Page) {
  const settings = panel(page);
  await settings.getByRole("combobox", { name: "Chart type" }).click();
  await page.getByRole("option", { name: "Bar Chart", exact: true }).click();
  // A bar chart from the scatter starts from its Y field, Rating, as a
  // histogram, and the chart beside the panel redraws.
  await expect(
    settings.getByRole("combobox", { name: /chart field/i })
  ).toHaveText("Rating");
  await expect(
    example(page).getByRole("group", { name: "Bar Chart" })
  ).toBeVisible();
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

  // Type, pause, then click the page's left margin, outside the chart. The
  // popover opens above or below the gear and can cover page text, but it
  // keeps 12px from the window's edges, so it never covers this point.
  const next = before === "7" ? "9" : "7";
  await typeInGear(page, next);
  await page.waitForTimeout(2000);
  await page.mouse.click(4, 450);
  await expect(popover(page)).toHaveCount(0);
  await expect(shown).toHaveValue(next);

  // The chart still reports the next edit, closed with Escape.
  await typeInGear(page, "3");
  await page.keyboard.press("Escape");
  await expect(popover(page)).toHaveCount(0);
  await expect(shown).toHaveValue("3");
});

// The chart builder keeps the host config in the URL, so each
// onConfigChange call shows there. A person's orbit and a person's typing
// still report, although host camera moves and the editing toggle do not.
const urlConfig = (page: Page) =>
  JSON.parse(new URL(page.url()).searchParams.get("config") ?? "{}");

async function openBuilder(page: Page, type: string) {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/docs/chart-builder");
  await page.locator("select.builder-select").selectOption(type);
}

test("a person's orbit of a 3D scatter reaches the host", async ({ page }) => {
  await openBuilder(page, "3d-scatter");
  const canvas = page.locator("canvas").first();
  await expect(canvas).toBeVisible();
  const box = (await canvas.boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(x + i * 15, y + i * 5);
  await page.mouse.up();
  // The camera saves a second after it stops.
  await expect
    .poll(() => urlConfig(page).cameraPosition, { timeout: 5000 })
    .toBeTruthy();
});

test("a person's typing in a note reaches the host", async ({ page }) => {
  await openBuilder(page, "markdown");
  const editor = page.locator("[contenteditable=true]").first();
  await editor.click();
  await page.keyboard.press("End");
  await page.keyboard.type(" typed here");
  await expect
    .poll(() => JSON.stringify(urlConfig(page).content ?? ""))
    .toContain("typed here");
});
