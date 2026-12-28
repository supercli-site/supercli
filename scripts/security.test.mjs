/** 安全回归：不可信指标、仓库来源绑定与同步前的路径边界。 */
import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtemp,
  mkdir,
  writeFile,
  readFile,
  rm,
  symlink,
  access,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { catalog, metrics, stats } from "../src/catalog.ts";
import { detailMarkup } from "../src/html.ts";
import { validateCatalog, validateMetrics } from "./validation.mjs";
const entry = catalog.find((item) => item.repo);
const metric = stats(entry);
const snapshotFor = (value) => ({
  ...metrics,
  repositories: { [entry.id]: value },
});

test("detail renders external text and attribute values as inert HTML", () => {
  const attack = "\"><img src=x onerror=alert(1)>&'";
  const html = detailMarkup(
    {
      ...entry,
      name: attack,
      vendor: attack,
      description: attack,
      docs: `https://example.com/${attack}`,
      icon: attack,
      id: attack,
      install: attack,
      repo: attack,
    },
    { ...metric, language: attack, license: attack },
  );
  assert(!html.includes(attack));
  assert(!html.includes("<img src=x"));
  assert(!html.includes('src="/icons/"'));
  const escaped = "&quot;&gt;&lt;img src=x onerror=alert(1)&gt;&amp;&#39;";
  assert(html.includes(`<span>${escaped}</span>`));
  assert(html.includes(`许可证：${escaped}<br>`));
  assert(html.includes(`data-copy="${escaped}"`));
});

test("complete metrics contract rejects malformed fields and HTML metrics", () => {
  validateMetrics(metrics, catalog);
  for (const [field, value] of Object.entries({
    stars: -1,
    forks: 0.5,
    pushedAt: "bad date",
    archived: "false",
    language: {},
    license: 1,
  }))
    assert.throws(() =>
      validateMetrics(snapshotFor({ ...metric, [field]: value }), [entry]),
    );
  for (const field of Object.keys(metric)) {
    const incomplete = { ...metric };
    delete incomplete[field];
    assert.throws(() => validateMetrics(snapshotFor(incomplete), [entry]));
  }
  for (const field of ["language", "license"])
    assert.throws(() =>
      validateMetrics(
        snapshotFor({ ...metric, [field]: "<img src=x onerror=alert(1)>" }),
        [entry],
      ),
    );
  assert.throws(() =>
    validateMetrics({ ...snapshotFor(metric), fetchedAt: null }, [entry]),
  );
  assert.throws(() =>
    validateMetrics(snapshotFor({ ...metric, extra: true }), [entry]),
  );
  assert.throws(() => validateMetrics(snapshotFor(null), [entry]));
  assert.throws(() =>
    validateMetrics(snapshotFor(metric), [
      { ...entry, repo: "different/repository" },
    ]),
  );
  assert.throws(() =>
    validateMetrics({ ...metrics, repositories: {} }, catalog),
  );
});

test("catalog contract rejects duplicate ids, repositories and unsafe icons", () => {
  validateCatalog(catalog);
  assert.throws(() =>
    validateCatalog([entry, { ...entry, repo: "other/project" }]),
  );
  assert.throws(() =>
    validateCatalog([
      entry,
      { ...entry, id: "other", repo: entry.repo.toUpperCase() },
    ]),
  );
  assert.throws(() =>
    validateCatalog([{ ...entry, icon: "../../../outside.png" }]),
  );
});

async function fixture(run) {
  const root = await mkdtemp(join(tmpdir(), "supercli-security-"));
  const cwd = join(root, "work");
  await mkdir(join(cwd, "data"), { recursive: true });
  await mkdir(join(cwd, "public/icons"), { recursive: true });
  const sentinel = join(root, "network-called");
  const mock = join(root, "network.mjs");
  const iconWrites = join(root, "icon-writes");
  await writeFile(
    mock,
    `import { appendFileSync } from "node:fs";
    import fs from "node:fs/promises";
    import { syncBuiltinESMExports } from "node:module";
    const writeFile = fs.writeFile;
    fs.writeFile = async (path, ...args) => {
      if (String(path).startsWith("public/icons/"))
        appendFileSync(${JSON.stringify(iconWrites)}, String(path) + "\\n");
      return writeFile(path, ...args);
    };
    syncBuiltinESMExports();
    globalThis.fetch = async (url) => {
      appendFileSync(${JSON.stringify(sentinel)}, String(url) + "\\n");
      if (String(url).startsWith("https://example.com/avatar")) {
        await new Promise((resolve) => setTimeout(resolve, 25));
        return new Response("shared icon");
      }
      if (String(url).includes("/repos/gone/"))
        return new Response("{}", { status: 404 });
      if (String(url).includes("/repos/broken/"))
        return new Response("{}", { status: 503 });
      return new Response(JSON.stringify({ stargazers_count: 1, forks_count: 0,
        pushed_at: "2026-10-20T00:00:00Z", archived: false, language: "Go",
        license: { spdx_id: "MIT" }, owner: { avatar_url: "https://example.com/avatar?x=1" } }));
    };`,
  );
  const sync = (rows) => {
    return writeFile(join(cwd, "data/catalog.json"), JSON.stringify(rows)).then(
      () =>
        spawnSync(
          process.execPath,
          [
            "--import",
            mock,
            fileURLToPath(new URL("./sync.mjs", import.meta.url)),
            "--icons",
          ],
          {
            cwd,
            encoding: "utf8",
            timeout: 10000,
            env: { ...process.env, GITHUB_TOKEN: "" },
          },
        ),
    );
  };
  try {
    await run({ root, cwd, sentinel, iconWrites, sync });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

test("sync rejects malformed catalogs before fetch or writes, including traversal", async () => {
  await fixture(async ({ root, cwd, sentinel, sync }) => {
    for (const rows of [
      [{ ...entry, icon: "../../../outside.png" }],
      [entry, entry],
      [{ ...entry, docs: "javascript:alert(1)" }],
    ]) {
      const result = await sync(rows);
      assert.notEqual(result.status, 0, result.stdout);
      assert.match(result.stderr, /AssertionError/);
      await assert.rejects(access(sentinel));
      await assert.rejects(access(join(root, "outside.png")));
      await assert.rejects(access(join(cwd, "data/metrics.json")));
      await assert.rejects(access(join(cwd, "data/metrics.json.tmp")));
    }
  });
});

for (const link of ["public", "public/icons", `public/icons/${entry.icon}`]) {
  test(`sync rejects symlink ${link} before fetch or writes`, async () => {
    await fixture(async ({ root, cwd, sentinel, sync }) => {
      const outside = join(root, "outside");
      await mkdir(outside);
      await rm(join(cwd, link), { recursive: true, force: true });
      await symlink(outside, join(cwd, link));
      const result = await sync([entry]);
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, /禁止符号链接/);
      await assert.rejects(access(sentinel));
      await assert.rejects(access(join(outside, entry.icon)));
      await assert.rejects(access(join(cwd, "data/metrics.json")));
    });
  });
}

test("sync accepts valid catalog without old metrics and produces validated snapshot", async () => {
  await fixture(async ({ cwd, sentinel, sync }) => {
    const result = await sync([entry]);
    assert.equal(result.status, 0, result.stderr);
    await access(sentinel);
    const snapshot = JSON.parse(
      await readFile(join(cwd, "data/metrics.json"), "utf8"),
    );
    validateMetrics(snapshot, [entry]);
    assert.equal(snapshot.repositories[entry.id].repo, entry.repo);
    await access(join(cwd, `public/icons/${entry.icon}`));
  });
});

test("sync shares one icon download and exclusive write across different repositories", async () => {
  await fixture(async ({ cwd, sentinel, iconWrites, sync }) => {
    const rows = [
      entry,
      { ...entry, id: "shared-icon-peer", repo: "other/project" },
    ];
    const result = await sync(rows);
    assert.equal(result.status, 0, result.stderr);
    const snapshot = JSON.parse(
      await readFile(join(cwd, "data/metrics.json"), "utf8"),
    );
    validateMetrics(snapshot, rows);
    const requests = (await readFile(sentinel, "utf8")).trim().split("\n");
    assert.equal(
      requests.filter((url) => url.startsWith("https://api.github.com/repos/"))
        .length,
      2,
    );
    assert.equal(
      requests.filter((url) => url.startsWith("https://example.com/avatar"))
        .length,
      1,
    );
    assert.deepEqual((await readFile(iconWrites, "utf8")).trim().split("\n"), [
      `public/icons/${entry.icon}`,
    ]);
    assert.equal(
      await readFile(join(cwd, `public/icons/${entry.icon}`), "utf8"),
      "shared icon",
    );
  });
});

const goneItem = {
  ...entry,
  id: "gone-tool",
  repo: "gone/tool",
  icon: "gone-tool.png",
};
const oldMetric = { ...metric, repo: goneItem.repo, stars: 42 };
const oldSnapshot = (value, extra = {}) => ({
  fetchedAt: "2026-10-20T00:00:00.000Z",
  source: "test",
  repositories: { [entry.id]: { ...metric, stars: 9 }, [goneItem.id]: value },
  unavailable: {},
  ...extra,
});
const metricsFile = (cwd) => join(cwd, "data/metrics.json");
const readMetrics = async (cwd) =>
  JSON.parse(await readFile(metricsFile(cwd), "utf8"));

test("one missing repository keeps its old snapshot and does not block the others", async () => {
  await fixture(async ({ cwd, sentinel, sync }) => {
    const old = { ...oldMetric, pushedAt: "2026-10-01T00:00:00Z" };
    await writeFile(metricsFile(cwd), JSON.stringify(oldSnapshot(old)));
    const rows = [goneItem, entry];
    const result = await sync(rows);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stderr, /gone-tool: 仓库 gone\/tool 不可用（GitHub 404）/);
    const snapshot = await readMetrics(cwd);
    validateMetrics(snapshot, rows);
    assert.equal(snapshot.repositories[entry.id].stars, 1);
    assert.deepEqual(snapshot.repositories[goneItem.id], old);
    assert.deepEqual(snapshot.unavailable, {
      [goneItem.id]: {
        repo: goneItem.repo,
        status: 404,
        snapshotAt: "2026-10-20T00:00:00.000Z",
      },
    });
    assert(Date.parse(snapshot.fetchedAt) > Date.parse("2026-10-20"));
    // 明确的 404 不重试。
    const requests = (await readFile(sentinel, "utf8")).split("\n");
    assert.equal(requests.filter((url) => url.includes("/gone/")).length, 1);

    // 再次同步不能把旧数据的日期刷新成上次同步时间。
    const again = await sync(rows);
    assert.equal(again.status, 0, again.stderr);
    assert.deepEqual((await readMetrics(cwd)).unavailable, snapshot.unavailable);

    // 仓库恢复后登记自动清除。
    const restored = { ...goneItem, repo: "back/tool" };
    const recovery = await sync([restored, entry]);
    assert.equal(recovery.status, 0, recovery.stderr);
    assert.deepEqual((await readMetrics(cwd)).unavailable, {});
  });
});

test("a stale metric recorded after the full snapshot is not dated before its last push", async () => {
  await fixture(async ({ cwd, sync }) => {
    const old = { ...oldMetric, pushedAt: "2026-10-25T12:00:00Z" };
    await writeFile(metricsFile(cwd), JSON.stringify(oldSnapshot(old)));
    const result = await sync([goneItem, entry]);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(
      (await readMetrics(cwd)).unavailable[goneItem.id].snapshotAt,
      "2026-10-25T12:00:00.000Z",
    );
  });
});

test("a missing repository without a matching old snapshot becomes null", async () => {
  for (const old of [null, { ...oldMetric, repo: "previous/repository" }])
    await fixture(async ({ cwd, sync }) => {
      if (old)
        await writeFile(metricsFile(cwd), JSON.stringify(oldSnapshot(old)));
      const rows = [goneItem, entry];
      const result = await sync(rows);
      assert.equal(result.status, 0, result.stderr);
      const snapshot = await readMetrics(cwd);
      validateMetrics(snapshot, rows);
      assert.equal(snapshot.repositories[goneItem.id], null);
      assert.equal(snapshot.unavailable[goneItem.id].snapshotAt, null);
      assert.equal(snapshot.repositories[entry.id].stars, 1);
    });
});

test("transient failures and a fully missing catalog leave the old snapshot untouched", async () => {
  for (const [rows, message] of [
    [[{ ...goneItem, repo: "broken/tool" }, entry], /GitHub 503/],
    [[goneItem], /所有仓库都返回不可用/],
  ])
    await fixture(async ({ cwd, sync }) => {
      const before = JSON.stringify(oldSnapshot(oldMetric));
      await writeFile(metricsFile(cwd), before);
      const result = await sync(rows);
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, message);
      assert.equal(await readFile(metricsFile(cwd), "utf8"), before);
    });
});

test("metrics contract only excuses repositories registered as unavailable", () => {
  const rows = [goneItem, entry];
  const record = { repo: goneItem.repo, status: 404, snapshotAt: null };
  const withRecord = (value, change) =>
    oldSnapshot(value, {
      unavailable: { [goneItem.id]: { ...record, ...change } },
    });
  validateMetrics(withRecord(null, {}), rows);
  assert.throws(() => validateMetrics(oldSnapshot(null), rows));
  for (const [value, change] of [
    [null, { snapshotAt: "2026-10-19T00:00:00Z" }],
    [oldMetric, {}],
    [oldMetric, { snapshotAt: "2026-10-21T00:00:00Z" }],
    [null, { repo: "other/repository" }],
    [null, { status: 503 }],
  ])
    assert.throws(() => validateMetrics(withRecord(value, change), rows));
});
