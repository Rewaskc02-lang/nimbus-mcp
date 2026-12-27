// Usage: node scripts/check-bundle.mjs [bundle]. Run it after `bun run build`.
import { checkBundle } from "./bundle-checks.mjs";

// The published bin runs under Node, and a Bun run would prove nothing about it.
if (process.versions["bun"] !== undefined) {
  process.stderr.write("::error::run this with node, not bun.\n");
  process.exit(1);
}

const { failures, log } = checkBundle(process.argv[2] ?? "dist/index.js");
process.stdout.write(`${log}\n`);
for (const failure of failures) process.stderr.write(`::error::${failure}\n`);
if (failures.length === 0) process.stdout.write("bundle checks OK\n");
process.exitCode = failures.length === 0 ? 0 : 1;
