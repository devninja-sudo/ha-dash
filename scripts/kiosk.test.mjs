import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmod, mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

test("launches Chromium in kiosk mode with an isolated profile and configured URL", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ha-dash-kiosk-"));
  const bin = join(directory, "bin");
  const cache = join(directory, "cache");
  const argsFile = join(directory, "args");

  try {
    await mkdir(bin);
    await writeFile(join(bin, "chromium"), '#!/bin/sh\nprintf "%s\\n" "$@" > "$TEST_ARGS"\n');
    await writeFile(join(bin, "sleep"), "#!/bin/sh\nexit 1\n");
    await chmod(join(bin, "chromium"), 0o755);
    await chmod(join(bin, "sleep"), 0o755);
    const result = spawnSync("sh", [fileURLToPath(new URL("./kiosk.sh", import.meta.url))], {
      env: {
        ...process.env,
        PATH: `${bin}:/usr/bin:/bin`,
        HOME: directory,
        XDG_CACHE_HOME: cache,
        HA_DASH_URL: "http://127.0.0.1:4000/",
        TEST_ARGS: argsFile,
      },
      encoding: "utf8",
    });
    assert.equal(result.status, 1, result.stderr);
    assert.deepEqual((await readFile(argsFile, "utf8")).trimEnd().split("\n"), [
      "--kiosk",
      "--no-first-run",
      `--user-data-dir=${cache}/ha-dash/profile-v2`,
      "http://127.0.0.1:4000/",
    ]);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
