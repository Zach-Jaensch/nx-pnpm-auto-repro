import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";

const commit = "b6f67aed7564fbd77de7fa134533be3e34f3c735";
const path =
  "packages/nx/src/plugins/js/project-graph/affected/lock-file-changes.ts";
const response = await fetch(
  `https://raw.githubusercontent.com/nrwl/nx/${commit}/${path}`,
);
if (!response.ok)
  throw new Error(`Upstream download failed: HTTP ${response.status}`);
const source = await response.text();
const hash = createHash("sha256").update(source).digest("hex");
if (
  hash !== "7c94f0c33bc1d790953fc09078c994dc7c0e376599aaf6c9e16a4ae077d08265"
) {
  throw new Error("Upstream source must match the pinned SHA-256");
}
await mkdir(new URL("./upstream/", import.meta.url), { recursive: true });
await writeFile(
  new URL("./upstream/lock-file-changes.ts", import.meta.url),
  source,
);
console.log(`Downloaded nrwl/nx#36930 at ${commit}; SHA-256 verified.`);
