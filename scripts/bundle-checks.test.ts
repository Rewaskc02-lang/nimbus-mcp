import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkBundle, embeddedFileUrls, isolatedEnv } from "./bundle-checks.mjs";

/**
 * The bundles here are small stand-ins, run by whatever runtime runs the tests. The real
 * `dist/index.js` under Node is `check-bundle.mjs`, which the workflows run.
 */

const ENTRY = join(import.meta.dir, "check-bundle.mjs");
const SPAWN_TIMEOUT_MS = 30_000;

const tempDirs: string[] = [];

afterAll(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

function bundle(source: string): string {
  const dir = mkdtempSync(join(tmpdir(), "nimbus-mcp-bundle-"));
  tempDirs.push(dir);
  const path = join(dir, "index.js");
  writeFileSync(path, source);
  return path;
}

const NOT_FOUND = `process.stderr.write("Could not find the Nimbus CLI."); process.exit(1);`;

function failuresOf(source: string): string[] {
  return checkBundle(bundle(source), { nodeBin: process.execPath }).failures;
}

test(
  "a bundle that takes the not-found branch and embeds no path passes",
  () => {
    expect(failuresOf(NOT_FOUND)).toEqual([]);
  },
  SPAWN_TIMEOUT_MS,
);

test(
  "an embedded build-machine file URL fails, even when the bundle runs",
  () => {
    const failures = failuresOf(`const u = "file:///home/runner/work/x/index.ts";\n${NOT_FOUND}`);
    expect(failures).toHaveLength(1);
    expect(failures[0]).toContain("file:///home/runner/work/x/index.ts");
  },
  SPAWN_TIMEOUT_MS,
);

test("the file URL search finds a Windows drive path too", () => {
  expect(embeddedFileUrls('x = "file:///D:/a/repo/src/index.ts"')).toEqual([
    "file:///D:/a/repo/src/index.ts",
  ]);
  expect(embeddedFileUrls('x = "https://nimbus-agent.dev/"')).toEqual([]);
});

test(
  "a launcher that resolves a binary and exits 0 fails",
  () => {
    const failures = failuresOf("process.exit(0);");
    expect(failures).toHaveLength(1);
    expect(failures[0]).toContain("expected exit 1");
  },
  SPAWN_TIMEOUT_MS,
);

test(
  "exit 1 without the not-found explanation fails",
  () => {
    const failures = failuresOf(`process.stderr.write("boom"); process.exit(1);`);
    expect(failures).toHaveLength(1);
    expect(failures[0]).toContain("not-found explanation");
  },
  SPAWN_TIMEOUT_MS,
);

test(
  "a launcher that never exits fails instead of hanging the job",
  () => {
    const run = checkBundle(bundle("setInterval(() => {}, 1000);"), {
      nodeBin: process.execPath,
      timeoutMs: 1_000,
    });
    expect(run.failures).toHaveLength(1);
    expect(run.failures[0]).toContain("expected exit 1");
  },
  SPAWN_TIMEOUT_MS,
);

test("every input resolution reads is redirected, whatever the case of its name", () => {
  const env = isolatedEnv(
    { nimbus_bin: "a", Path: "b", UserProfile: "c", ProgramData: "d", KEEP: "e" },
    "iso",
  );
  expect(env).toEqual({
    ProgramData: "d",
    KEEP: "e",
    PATH: join("iso", "bin"),
    HOME: join("iso", "home"),
    USERPROFILE: join("iso", "home"),
    LOCALAPPDATA: join("iso", "lad"),
    SCOOP: join("iso", "scoop"),
    SCOOP_GLOBAL: join("iso", "scoop-global"),
  });
});

test(
  "the script exits non-zero under Node when a check fails",
  async () => {
    const proc = Bun.spawn(["node", ENTRY, bundle("process.exit(0);")], {
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stderr, code] = await Promise.all([new Response(proc.stderr).text(), proc.exited]);
    expect(stderr).toContain("::error::expected exit 1");
    expect(code).toBe(1);
  },
  SPAWN_TIMEOUT_MS,
);

test(
  "the script refuses to run under Bun, which users do not run the launcher with",
  async () => {
    expect(existsSync(ENTRY)).toBe(true);
    const proc = Bun.spawn([process.execPath, ENTRY, bundle(NOT_FOUND)], {
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stderr, code] = await Promise.all([new Response(proc.stderr).text(), proc.exited]);
    expect(stderr).toContain("run this with node");
    expect(code).toBe(1);
  },
  SPAWN_TIMEOUT_MS,
);
