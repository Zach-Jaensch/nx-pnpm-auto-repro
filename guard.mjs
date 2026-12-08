import { isDeepStrictEqual } from "node:util";
import { parseAllDocuments } from "yaml";

/**
 * Preserves conservative selection except for ordering and integrity-only
 * edits.
 */
export function guardMode(base, head) {
  try {
    return isDeepStrictEqual(selectionInputs(base), selectionInputs(head))
      ? "auto"
      : "all";
  } catch (error) {
    console.warn(`Lockfile guard falling back to all: ${error.message}`);
    return "all";
  }
}

function selectionInputs(text) {
  const documents = parseAllDocuments(text);
  if (documents.some((document) => document.errors.length)) {
    throw new Error("lockfile YAML must be valid");
  }
  const values = documents.map((document) => document.toJS());
  const lock = values.at(-1);
  if (
    !lock ||
    String(lock.lockfileVersion) !== "9.0" ||
    ![lock.importers, lock.packages, lock.snapshots].every(isRecord) ||
    documents.length > 2
  ) {
    throw new Error("lockfile must use the supported pnpm v9 structure");
  }
  for (const entry of Object.values(lock.packages)) {
    if (!isRecord(entry) || !isRecord(entry.resolution)) {
      throw new Error("package resolution must be an object");
    }
    // Nx fingerprints this field; retain every other selection input.
    delete entry.resolution.integrity;
  }
  return values;
}

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
