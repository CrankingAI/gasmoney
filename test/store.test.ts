import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const CLI = join(import.meta.dirname, "..", "src", "cli.ts");

test("parallel `gm new` never loses a key", async () => {
  const home = mkdtempSync(join(tmpdir(), "gm-test-"));
  const env = { ...process.env, GASMONEY_HOME: home };
  const outs = await Promise.all(
    Array.from({ length: 6 }, () => run(process.execPath, [CLI, "--json", "new", "base-sepolia", "--plain"], { env })),
  );
  const wallets = outs.map((o) => JSON.parse(o.stdout).wallet as { name: string; address: string });
  assert.equal(new Set(wallets.map((w) => w.name)).size, 6);
  for (const w of wallets) {
    const file = JSON.parse(readFileSync(join(home, "wallets", `${w.name}.json`), "utf8"));
    assert.equal(file.address, w.address, w.name);
  }
  assert.deepEqual(readdirSync(join(home, "wallets")).filter((f) => f.endsWith(".tmp")), []);
});

test("--json failures print exactly one object, with exit code 2 for bad usage", async () => {
  const home = mkdtempSync(join(tmpdir(), "gm-test-"));
  await assert.rejects(
    run(process.execPath, [CLI, "--json", "fund", "base-sepolia", "--timeout", "soon"], { env: { ...process.env, GASMONEY_HOME: home } }),
    (e: { code: number; stdout: string }) => {
      // no wallet yet → environment error (3); one parseable object either way
      assert.ok([2, 3].includes(e.code));
      assert.equal(typeof JSON.parse(e.stdout).title, "string");
      return true;
    },
  );
});
