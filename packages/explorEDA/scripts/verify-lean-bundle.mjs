import {
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { spawnSync } from "node:child_process";
import { gzipSync } from "node:zlib";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));

// Entries the README says run without React: no chunk they load may import it.
for (const entry of [
  "analysis",
  "readers",
  "calculations",
  "analysis-worker",
]) {
  const files = new Set([join(root, `dist/${entry}.js`)]);
  const packages = new Set();
  for (const file of files) {
    const source = readFileSync(file, "utf8");
    for (const [, path] of source.matchAll(
      /(?:^|[;}\s])(?:import|export)\s*(?:[^"';()]*?\sfrom\s*)?["']([^"']+)["']/g
    )) {
      if (path.startsWith(".")) files.add(join(dirname(file), path));
      else packages.add(path);
    }
  }
  const react = [...packages].filter((name) =>
    /^(react|react-dom|lucide-react|@radix-ui)(\/|$)/.test(name)
  );
  if (react.length > 0) {
    throw new Error(
      `exploreda/${entry} must run without React: it loads ${react.join(", ")}`
    );
  }
  console.log(`${entry}: ${files.size} files, no React`);
}

const temp = mkdtempSync(join(tmpdir(), "exploreda-lean-"));
const input = join(temp, "consumer.ts");
const output = join(temp, "consumer.js");
const esbuild = join(
  resolve(realpathSync(join(root, "node_modules/tsup")), "..", "esbuild"),
  "bin/esbuild"
);

writeFileSync(
  input,
  `import { chartRegistry } from ${JSON.stringify(join(root, "dist/core.js"))};
import { barChartDefinition } from ${JSON.stringify(join(root, "dist/charts/bar.js"))};
chartRegistry.register(barChartDefinition);
console.log(chartRegistry.has("bar"));
`
);

// On Windows the esbuild launcher is a Node script without a .cmd extension.
const [command, ...args] =
  process.platform === "win32" ? [process.execPath, esbuild] : [esbuild];
const result = spawnSync(
  command,
  [
    ...args,
    input,
    "--bundle",
    "--format=esm",
    "--external:react",
    `--outfile=${output}`,
  ],
  { cwd: root, encoding: "utf8" }
);

try {
  if (result.status !== 0) {
    process.stderr.write(
      result.stderr ?? result.error?.message ?? "esbuild failed\n"
    );
    process.exit(result.status ?? 1);
  }

  const bundle = readFileSync(output, "utf8");
  if (/@tiptap|from\s*["']three["']/.test(bundle)) {
    throw new Error("lean bundle includes Tiptap or Three.js");
  }
  if (!bundle.includes("bar")) {
    throw new Error("lean bundle does not include the selected bar chart");
  }
  console.log(
    `lean consumer bundle: ${bundle.length} bytes (${gzipSync(bundle).length} bytes gzip)`
  );
} finally {
  rmSync(temp, { recursive: true, force: true });
}
