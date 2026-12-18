import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Spec section 8.4: the four research-only triggers must never be
 * reachable from the live path — "never OR the triggers together, switch
 * triggers mid-session, or fall back to another trigger." This statically
 * walks mttpV4ScanJob.ts's own import graph (no bundler/dependency-graph
 * tool needed — a simple relative-import regex BFS is enough for this
 * repo's all-relative-import style) and fails if anything under
 * entryTriggers/research/ is reachable.
 */
const IMPORT_RE = /import\s+(?:type\s+)?(?:[^'"]*?from\s+)?["'](\.[^"']+)["']/g;

function resolveImportPath(fromFile: string, specifier: string): string {
  const base = resolve(dirname(fromFile), specifier);
  return base.endsWith(".js") ? base.slice(0, -3) + ".ts" : base + ".ts";
}

function collectImports(entryFile: string): Set<string> {
  const visited = new Set<string>();
  const queue = [entryFile];

  while (queue.length > 0) {
    const file = queue.pop() as string;
    if (visited.has(file)) continue;
    visited.add(file);

    let source: string;
    try {
      source = readFileSync(file, "utf-8");
    } catch {
      continue; // not every resolved path necessarily exists (e.g. a directory import) — skip rather than crash the walk
    }

    for (const match of source.matchAll(IMPORT_RE)) {
      const specifier = match[1];
      const resolved = resolveImportPath(file, specifier);
      if (!visited.has(resolved)) queue.push(resolved);
    }
  }
  return visited;
}

describe("mttpV4ScanJob import graph", () => {
  it("never reaches anything under entryTriggers/research/", () => {
    const entryFile = fileURLToPath(new URL("./mttpV4ScanJob.ts", import.meta.url));
    const allFiles = collectImports(entryFile);

    const researchImports = [...allFiles].filter((f) => f.includes("/entryTriggers/research/"));

    expect(researchImports).toEqual([]);
    expect(allFiles.size).toBeGreaterThan(5); // sanity check the walk actually traversed something
  });

  it("imports the live T1_COMBINED trigger", () => {
    const entryFile = fileURLToPath(new URL("./mttpV4ScanJob.ts", import.meta.url));
    const allFiles = collectImports(entryFile);
    expect([...allFiles].some((f) => f.endsWith("/entryTriggers/t1Combined.ts"))).toBe(true);
  });
});
