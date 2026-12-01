import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { registerAllCharts } from "@/charts/registerAllCharts";
import { memoryProjectFiles } from "@/lib/project/files";
import { readProjectFolder } from "@/lib/project/folder";

const repo = path.resolve(__dirname, "../../../..");
const read = (file: string) => readFileSync(path.join(repo, file), "utf8");

// `npx skills add byronwall/explorEDA` installs skills/exploreda for people
// who use explorEDA.
describe("agent skill", () => {
  const skill = read("skills/exploreda/SKILL.md");

  it("teaches text that builds against the shop data", async () => {
    const [project, analysis, links] = [
      ...skill.matchAll(/```text\n([\s\S]*?)```/g),
    ].map((match) => match[1]!);
    const data = "packages/explorEDA/examples/shop/data";
    const files = memoryProjectFiles({
      "exploreda.eda": `${project}source @customers path=data/customers.csv\n${links}`,
      "orders.eda": analysis!,
      "data/orders.csv": read(`${data}/orders.csv`),
      "data/customers.csv": read(`${data}/customers.csv`),
    });
    registerAllCharts();
    const folder = await readProjectFolder(files);
    expect(folder.problems).toEqual([]);
    expect(folder.analyses[0]!.result.charts).toHaveLength(4);
  });

  // The installer also reads these folders, and skips a skill marked internal.
  it("is the only skill the repository offers", () => {
    for (const root of [".agents/skills", ".claude/skills"]) {
      for (const name of readdirSync(path.join(repo, root))) {
        expect(read(`${root}/${name}/SKILL.md`), name).toMatch(
          /^---\n(?:(?!---).*\n)*?metadata:\n {2}internal: true\n/
        );
      }
    }
  });
});
