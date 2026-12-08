import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { after, test } from "node:test";
import { parse, stringify } from "yaml";
import { guardMode } from "./guard.mjs";

const all = ["consumer", "keep-new", "keep-old"];
const base = readFileSync(
  new URL("./fixtures/base.yaml", import.meta.url),
  "utf8",
);
const results = [];

for (const scenario of [
  "importer",
  "snapshot",
  "mixed",
  "integrity",
  "unchanged",
]) {
  test(scenario, () => {
    const variants = {};
    for (const variant of ["release", "upstream", "guard", "all"]) {
      variants[variant] = JSON.parse(
        execFileSync(process.execPath, ["select.mjs", variant, scenario], {
          encoding: "utf8",
          env: { ...process.env, NX_DAEMON: "false" },
        }),
      );
    }
    const { release, upstream, guard, all: conservative } = variants;
    const expectedRelease =
      scenario === "mixed"
        ? ["keep-new"]
        : scenario === "integrity"
          ? ["consumer"]
          : [];
    const expectedUpstream =
      scenario === "snapshot" || scenario === "integrity"
        ? ["consumer"]
        : scenario === "mixed"
          ? ["consumer", "keep-new"]
          : [];
    const expectedGuard = ["unchanged", "integrity"].includes(scenario)
      ? expectedRelease
      : all;
    assert.deepEqual(release.projects, expectedRelease);
    assert.deepEqual(upstream.projects, expectedUpstream);
    assert.deepEqual(guard.projects, expectedGuard);
    assert.deepEqual(conservative.projects, all);
    assert.deepEqual(
      release.tasks,
      expectedRelease.map((project) => `${project}:build`),
    );
    assert.deepEqual(
      guard.tasks,
      expectedGuard.map((project) => `${project}:build`),
    );
    assert.equal(upstream.taskApiCompatible, false);
    assert.equal(upstream.tasks, null);
    results.push({
      scenario,
      released: release.projects.join(",") || "none",
      upstream: upstream.projects.join(",") || "none",
      guarded: guard.projects.join(",") || "none",
    });
  });
}

test("guard retains fallback for a redirect mixed with an unrelated inventory bump", () => {
  const head = parse(base);
  head.importers["apps/consumer"].dependencies["demo-leaf"].version = "1.1.0";
  head.packages["demo-unrelated@2.0.0"] = {
    resolution: { integrity: "sha512-bmV3" },
  };
  head.snapshots["demo-unrelated@2.0.0"] = {};
  assert.equal(guardMode(base, stringify(head)), "all");
});

test("guard covers peer contexts, optional dependencies, workspace links, catalogs and patches", () => {
  for (const change of [
    (lock) => {
      lock.importers["apps/consumer"].dependencies["demo-host"].version =
        "1.0.0(demo-leaf@1.1.0)";
    },
    (lock) => {
      lock.snapshots["demo-host@1.0.0"].optionalDependencies = {
        "demo-leaf": "1.1.0",
      };
    },
    (lock) => {
      lock.importers["apps/consumer"].dependencies["demo-host"].version =
        "link:../keep-new";
    },
    (lock) => {
      lock.catalogs = {
        default: { "demo-leaf": { specifier: "^1.0.0", version: "1.1.0" } },
      };
    },
    (lock) => {
      lock.patchedDependencies = { "demo-host@1.0.0": "changed" };
    },
    (lock) => {
      lock.packages["demo-host@1.0.0"].engines = { node: ">=30" };
    },
  ]) {
    const head = parse(base);
    change(head);
    assert.equal(guardMode(base, stringify(head)), "all");
  }
});

test("guard handles pnpm's environment document, CRLF and key reordering", () => {
  const prefix =
    '---\nlockfileVersion: "9.0"\npackageManagerDependencies: {}\n---\n';
  const reordered = stringify(
    Object.fromEntries(Object.entries(parse(base)).reverse()),
  );
  assert.equal(guardMode(base, reordered), "auto");
  assert.equal(
    guardMode(prefix + base, (prefix + reordered).replaceAll("\n", "\r\n")),
    "auto",
  );
  assert.equal(
    guardMode(prefix + base, prefix.replace("{}", "{pnpm: 12}") + base),
    "all",
  );
});

test("guard warns and falls back on malformed or unsupported lockfiles", (t) => {
  const warnings = t.mock.method(console, "warn", () => {});
  for (const invalid of [
    "not: [valid",
    "",
    "{}",
    base.replace('"9.0"', '"10.0"'),
    base + "\n---\n{}\n---\n{}\n",
  ]) {
    assert.equal(guardMode(base, invalid), "all");
    assert.equal(guardMode(invalid, invalid), "all");
  }
  assert.equal(warnings.mock.callCount(), 10);
});

after(() => console.table(results));
