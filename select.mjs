import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire, Module } from "node:module";
import { dirname, join, resolve } from "node:path";
import ts from "typescript";
import { parse, stringify } from "yaml";
import { guardMode } from "./guard.mjs";

process.env.NX_DAEMON = "false";
const require = createRequire(import.meta.url);
const nxRoot = dirname(require.resolve("nx/package.json"));
const nx = createRequire(join(nxRoot, "package.json"));
const variant = process.argv[2];
const scenario = process.argv[3];
assert.ok(["release", "upstream", "guard", "all"].includes(variant));

// Only this child process sees the replacement; installed Nx files stay intact.
if (variant === "upstream") {
  const filename = join(
    nxRoot,
    "dist/src/plugins/js/project-graph/affected/lock-file-changes.js",
  );
  const module = new Module(filename);
  module.filename = filename;
  module.paths = Module._nodeModulePaths(dirname(filename));
  const source = readFileSync(
    new URL("./upstream/lock-file-changes.ts", import.meta.url),
    "utf8",
  );
  module._compile(
    ts.transpileModule(source, {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
      },
    }).outputText,
    filename,
  );
  require.cache[filename] = module;
}

// Synthetic parser fixture, not an installed pnpm dependency tree.
writeFileSync(resolve("node_modules/.modules.yaml"), "hoistPattern: []\n");
const { getPnpmLockfileNodes, getPnpmLockfileDependencies } = nx(
  "./dist/src/plugins/js/lock-file/pnpm-parser.js",
);
const { hashArray } = nx("./dist/src/hasher/file-hasher.js");
const { LockFileChange } = nx("./dist/src/project-graph/file-utils.js");
const { filterAffected } = nx(
  "./dist/src/project-graph/affected/affected-project-graph.js",
);
const { computeAffectedTasks } = nx(
  "./dist/src/project-graph/affected/affected-tasks.js",
);
const locator = nx(
  "./dist/src/plugins/js/project-graph/affected/lock-file-changes.js",
);
const base = readFileSync(
  new URL("./fixtures/base.yaml", import.meta.url),
  "utf8",
);
const lock = parse(base);
switch (scenario) {
  case "importer":
    lock.importers["apps/consumer"].dependencies["demo-leaf"].version = "1.1.0";
    break;
  case "snapshot":
    lock.snapshots["demo-host@1.0.0"].dependencies["demo-leaf"] = "1.1.0";
    break;
  case "mixed":
    lock.snapshots["demo-host@1.0.0"].dependencies["demo-leaf"] = "1.1.0";
    lock.packages["demo-unrelated@1.0.0"].resolution.integrity =
      "sha512-Y2hhbmdlZA==";
    break;
  case "integrity":
    lock.packages["demo-host@1.0.0"].resolution.integrity =
      "sha512-Y2hhbmdlZA==";
    break;
  case "unchanged":
    break;
  default:
    throw new Error(`Unknown scenario: ${scenario}`);
}
const head = stringify(lock);
writeFileSync(resolve("pnpm-lock.yaml"), head);
const hash = hashArray([head]);
const { nodes: externalNodes, keyMap } = getPnpmLockfileNodes(head, hash);
const graph = { nodes: {}, externalNodes, dependencies: {} };
for (const name of Object.keys(externalNodes)) graph.dependencies[name] = [];
for (const [root, importer] of Object.entries(lock.importers)) {
  if (root === ".") continue;
  const name = root.slice("apps/".length);
  graph.nodes[name] = {
    name,
    type: "app",
    data: {
      name,
      root,
      targets: {
        build: {
          executor: "nx:run-commands",
          options: { command: "node -e ''" },
          inputs: [
            { externalDependencies: Object.keys(importer.dependencies) },
          ],
        },
      },
    },
  };
  graph.dependencies[name] = Object.entries(importer.dependencies).map(
    ([dependency, entry]) => {
      const target = keyMap
        .get(`${dependency}@${entry.version}`)
        ?.values()
        .next().value;
      assert.ok(target, `fixture dependency ${dependency} must resolve`);
      return { source: name, target: target.name, type: "static" };
    },
  );
}
for (const dependency of getPnpmLockfileDependencies(
  head,
  hash,
  {
    projects: Object.fromEntries(
      Object.entries(graph.nodes).map(([name, node]) => [name, node.data]),
    ),
    externalNodes,
  },
  keyMap,
))
  graph.dependencies[dependency.source].push(dependency);

const config = {
  pluginsConfig: {
    "@nx/js": {
      projectsAffectedByDependencyUpdates:
        variant === "all"
          ? "all"
          : variant === "guard"
            ? guardMode(base, head)
            : "auto",
    },
  },
};
const touchedFiles = [
  {
    file: "pnpm-lock.yaml",
    hash,
    getChanges: () => [new LockFileChange(base, head)],
  },
];
const packageJson = { name: "fixture", private: true };
const affected = await filterAffected(graph, touchedFiles, config, packageJson);
let tasks = null;
if (typeof locator.lockFileDependencyChanges === "function") {
  const result = await computeAffectedTasks({
    projectGraph: graph,
    nxJson: config,
    packageJson,
    touchedFiles,
    targets: ["build"],
    excludeTaskDependencies: false,
  });
  tasks = [...result.affectedTaskIds].sort();
}
console.log(
  JSON.stringify({
    variant,
    scenario,
    projects: Object.keys(affected.nodes).sort(),
    tasks,
    mode: config.pluginsConfig["@nx/js"].projectsAffectedByDependencyUpdates,
    taskApiCompatible: typeof locator.lockFileDependencyChanges === "function",
  }),
);
