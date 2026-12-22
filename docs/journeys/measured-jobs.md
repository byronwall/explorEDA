# explorEDA jobs, measured

These are jobs that people do in explorEDA, tried in the running app by agents. The agents saw only screenshots: no code, no page structure. Code checked the result, not the agent. The steps, the odds and the files behind each screen are in [measured-jobs.yaml](measured-jobs.yaml).

Runs: December 2026, at commit `71066df8`, on the bundled order book example, in a 1280 by 800 window.

| Job | Odds given first | Done, new to the app | Done, told what exists | Actions (new / told) |
| --- | --- | --- | --- | --- |
| Average value of a web order for home goods | 70% | 3 of 3 | 3 of 3 | 2 / 2 |
| The biggest store order, then the biggest wholesale order | 29% | 3 of 3 | 3 of 3 | 12–18 / 13–18 |
| Make an existing chart compare regions | 26% | 3 of 3 | 3 of 3 | 8 / 7 |

- **Odds given first** is srcly's estimate of one clean try, written from the code before the app was opened.
- **New to the app** means that the agent got only the job. **Told what exists** means that it also knew the feature exists, but not where.
- Each column is three runs of one model. Read a count as a sign, not a rate. An agent is also more patient than a person: a job done in 30 actions is a job many people would drop.

## What happened

### Average value of a web order for home goods

> What does a web order for home goods bring in on average?

Every run clicked the two bars and read the card. This is the flow to protect: a click on a bar must keep filtering the whole page.

**Next change:** Nothing. Protect this flow.

### The biggest store order, then the biggest wholesale order

> Which single order was the biggest in stores, and which in wholesale?

No run sorted the table. A click on the Revenue column opened its filter, so every run typed a minimum revenue until one row was left. A click on Wholesale also added it to Store and did not replace it.

**Next change:** Let a click on a column name sort. Today hover icons cover the name.

### Make an existing chart compare regions

> Can the chart of order value by category show regions instead, with a heading that says so?

Every run found the settings by pointing at the chart. The heading kept its old text after the group changed, so each run also had to rename it.

**Next change:** Let a default title follow Group by.

## Keep this current

Run `srcly journeys check . --map docs/journeys/measured-jobs.yaml` after a change to one of these screens. When a fix lands, run the job again and replace its row. The harness and the full set of jobs are in srcly's [`eval/journeys`](https://github.com/byronwall/srcly/tree/main/eval/journeys), under `apps/exploreda`.
