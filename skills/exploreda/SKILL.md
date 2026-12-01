---
name: exploreda
description: Load CSV, JSON or database data into explorEDA and build linked, cross-filtering dashboards and notebooks as readable text files — then check them against the data, open them in the browser and share them. Use when the user asks to explore, chart or analyze a data file or database, wants a dashboard or data notebook, mentions `.eda` or `.eda.md` files, `exploreda.eda` or explorEDA, or wants an analysis workspace embedded in a React app.
---

# explorEDA dashboards

An explorEDA project is a folder. `exploreda.eda` describes its data, each other `.eda` file is a
dashboard, and each `.eda.md` file is a notebook. All of it is plain text that you write and check,
and the user opens in the browser, edits and commits. Every chart in a dashboard cross-filters
the others and traces back to its rows.

It needs Node 22 or later (22.16 to read SQLite).

## Pick how you work

- **The explorEDA MCP tools are connected** (`project`, `fields`, `write_eda`, …): use them. See
  [With the MCP tools](#with-the-mcp-tools).
- **You can only run commands and edit files:** see [With the command line](#with-the-command-line).

To connect the MCP server, which the user does once for a folder:

```bash
claude mcp add exploreda -- npx exploreda mcp /path/to/folder
```

Other agents take `{"command": "npx", "args": ["exploreda", "mcp", "/path/to/folder"]}` under
`mcpServers`. The server joins an explorEDA that already runs on the folder, or starts one and
prints its link in the server's log.

## Plan before you write

1. Ask or work out the question the dashboard answers, and who reads it.
2. Read the fields and their example values. Never guess a field name or a value.
3. Choose a few charts, each for one question: a `metric` for a total, `row` for categories,
   `line` for change over time, `hist` for a spread, `scatter` for two numbers, `table` for the
   rows behind them.
4. Use one query per file. Put a second subject in its own file.

## With the MCP tools

1. `project`: the sources, queries, analyses and data files. For an empty folder, or files listed
   as `unsourced`, call `add_data`.
2. If `project` or `add_data` returns `suggestedLinks`, add the `relate` lines that are right to
   `exploreda.eda`. Check that both fields mean the same thing.
3. `fields`: the names to write, such as `orders.amount`.
4. `reference`, then `reference` with a chart word such as `hist` for that chart's settings.
5. `write_eda`: save the analysis. Fix every problem it lists and save again until `complete` is
   true. Read `notes` too. `check` does the same without saving.
6. [Verify the numbers](#verify-before-you-report) with `summarize`, and each view with `describe`.

To change a file that exists, call `read_eda` first and send its `version`. A refused version
means the user edited the file: read it again and merge. If a tool misbehaves, call
`submit_feedback` once; it only saves a file under `.exploreda/feedback/`.

## With the command line

The checker is a second command in the same package. It lists a data file's fields, types and
example values:

```bash
npx -p exploreda exploreda-dsl fields --data data/orders.csv
```

In a project folder, an analysis names a field with its source in front: the file's `amount` is
`orders.amount`.

Create `exploreda.eda` at the folder's top, with one `source` for each data file:

```text
project @shop

source @orders key=orderId path=data/orders.csv
```

Then write an analysis such as `orders.eda`:

```text
eda query=orders
dashboard "Orders"

amount:num=orders.amount
channel:cat=orders.channel
group @revenueByChannel sum(amount) by=channel

metric @revenue sum(amount) title="Total revenue"
row @byChannel channel group=revenueByChannel title="Revenue by channel"
line @perMonth x=orders.orderedAt title="Orders per month" {
  time.interval=month
  time.aggregation=count
}
hist @amounts amount bins=20 title="Spread of order amounts"

layout {
  2: revenue revenue revenue
  4: byChannel perMonth amounts
}
```

Check the whole folder after every edit:

```bash
npx -p exploreda exploreda-dsl project .
```

It exits 0 when every analysis is complete, 1 when something was left out, and 2 when nothing
builds. Each problem has a file, line and suggested fix. Add `--json` to read the result as data.
A line that can't be built is skipped, so exit code 1 can still draw a dashboard with a chart
missing: fix it.

The grammar comes from the installed version. Read it instead of guessing a setting:

```bash
npx -p exploreda exploreda-dsl reference
```

`reference project` covers sources, `relate` links and queries, `reference notebook` covers
`.eda.md` files, and `reference <chart>` lists every setting of one chart. `exploreda-dsl fmt
<file> --write` tidies a file.

### Related tables

Declare a `relate` line for each pair of tables that share a key, then join them in a `query`:

```text
relate @order-customer orders.customerId -> customers.customerId

query @order-lines "Orders with customers" glyph=◆ {
  source orders
  lookup customer via=order-customer
}
```

An analysis then starts with `eda query=order-lines` and names fields `orders.amount` and
`customer.region`.

### Databases

A `connection` line reads SQLite, DuckDB, PostgreSQL, MySQL or SQL Server. `npx exploreda schema`
lists tables and columns, and `npx exploreda read` copies each source's rows into the folder. Read
before you check. Never write a password into project text: it comes from
`EXPLOREDA_<CONNECTION>_PASSWORD`.

## Rules that save rounds

- An analysis starts with `eda query=<id>`. Every source has a query of its own name.
- Write aliases, `calc` and `group` lines above the views. They apply to the whole file.
- Give every chart a `title=` that says what it shows.
- A chart of totals keeps the rows and uses a `group`. Don't aggregate in a query only to draw
  one bar per category.
- Quote a value with spaces or commas: `title="Revenue, by channel"`.
- The text is the whole dashboard. A chart you delete from the text is gone.

## Verify before you report

A complete check proves the text builds, not that it answers the question.

- Compare at least one total and one category with the data: `summarize` with the MCP tools, or a
  short script over the file.
- Look for rows a chart drops: missing values, text in a number field, an unmatched lookup.
- Cite only numbers you computed. In a notebook, write `finding @n count chart=@name` and
  `{{n}}` so the prose stays current.

## Hand it over

Open the folder. The command runs until you stop it, so start it in the background, and give the
user the link it prints, including its `token=`:

```bash
npx exploreda . --no-open
```

Only this computer can open that link. To look at the result yourself, open the link in a browser
if you have one.

To share beyond this computer:

- **The files:** commit the project folder. Anyone with Node runs `npx exploreda` in it. Check
  that the data is safe to commit, and leave `.exploreda/` snapshots out if it is not.
- **A picture:** each chart's header has **Export image**, which copies or downloads a PNG.
- **A team:** `npx exploreda server --data ./team-data` serves projects with sign-in. Run
  `npx exploreda server --help` and ask the user before you expose a server on a network.

## Embed it in a React app

`pnpm add exploreda`, import `exploreda/dist/ExplorEda.css`, and render
`<ExplorEda data={rows} savedData={settings} onStateChange={save} />`. `onStateChange` gives JSON
settings without the rows. See the
[package docs](https://github.com/byronwall/explorEDA/tree/main/packages/explorEDA#readme).

More: [documentation](https://exploreda.dev/docs/agents) ·
[repository](https://github.com/byronwall/explorEDA)
