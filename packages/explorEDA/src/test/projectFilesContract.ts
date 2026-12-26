import { expect, it } from "vitest";
import { textVersion, type ProjectFiles } from "@/lib/project/files";

/**
 * What every project file adapter must do. `create` makes an adapter over
 * a folder that already holds `seed`.
 */
export function projectFilesContract(
  create: (seed: Record<string, string>) => Promise<ProjectFiles>
) {
  it("lists files with / separators, skipping .git and node_modules", async () => {
    const files = await create({
      "exploreda.eda": "project @p\n",
      "data/orders.csv": "id\n1\n",
      ".git/HEAD": "ref",
      "node_modules/x/index.js": "",
    });
    expect(await files.list()).toEqual(["data/orders.csv", "exploreda.eda"]);
  });

  it("reads what it writes, making folders as needed", async () => {
    const files = await create({});
    await files.write(
      "analyses/sales.eda",
      "hist revenue\n",
      textVersion(undefined)
    );
    expect(await files.read("analyses/sales.eda")).toBe("hist revenue\n");
    await files.write(
      "analyses/sales.eda",
      "row region\n",
      textVersion("hist revenue\n")
    );
    expect(await files.read("analyses\\sales.eda")).toBe("row region\n");
  });

  it("reports a missing file by code", async () => {
    const files = await create({});
    await expect(files.read("nope.csv")).rejects.toMatchObject({
      code: "missing",
    });
  });

  it("refuses writes outside the folder", async () => {
    const files = await create({});
    for (const target of [
      "../escape.eda",
      "/tmp/escape.eda",
      "a/../../b.eda",
    ]) {
      await expect(
        files.write(target, "x", textVersion(undefined))
      ).rejects.toMatchObject({
        code: "refused",
      });
    }
  });

  it("refuses a write when the file changed since the version given", async () => {
    const files = await create({ "a.eda": "one\n" });
    await files.write("a.eda", "two\n", textVersion("one\n"));
    // Another program's text is there now, not the text the caller read.
    await expect(
      files.write("a.eda", "three\n", textVersion("one\n"))
    ).rejects.toMatchObject({ code: "conflict" });
    expect(await files.read("a.eda")).toBe("two\n");
    // A save that already landed is not a conflict when sent again.
    await files.write("a.eda", "two\n", textVersion("one\n"));
    // A file that should be there but isn't was removed by someone else.
    await expect(
      files.write("gone.eda", "x\n", textVersion("was here\n"))
    ).rejects.toMatchObject({ code: "conflict" });
    await files.write("new.eda", "x\n", textVersion(undefined));
    expect(await files.list()).toEqual(["a.eda", "new.eda"]);
  });

  it("removes a file only while it holds the text of the version given", async () => {
    const files = await create({ "old.eda": "x" });
    for (const other of [textVersion("read before"), textVersion(undefined)]) {
      await expect(files.remove("old.eda", other)).rejects.toMatchObject({
        code: "conflict",
      });
    }
    expect(await files.read("old.eda")).toBe("x");
    await files.remove("old.eda", textVersion("x"));
    expect(await files.list()).toEqual([]);
    // A file that is already gone is not a conflict.
    await files.remove("old.eda", textVersion("x"));
  });
}
