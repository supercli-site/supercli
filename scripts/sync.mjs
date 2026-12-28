/**
 * 手动拉取 GitHub 官方指标；网络失败有界重试，校验通过后原子写入快照。
 * 仓库明确失效（404/410/451）只降级该条目：保留旧快照并登记到 unavailable；
 * 限流、5xx、断网等无法判定的错误仍整体中止，避免把临时故障写成仓库失效。
 */
import { readFile, writeFile, rename, access, lstat } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { validateCatalog, validateMetrics } from "./validation.mjs";
import { readCatalogParts } from "./catalog-source.mjs";
const execute = promisify(execFile);
const GONE = new Set([404, 410, 451]);
const catalog = await readCatalogParts();
validateCatalog(catalog);
/** 任何联网前拒绝图标父目录及目标符号链接，避免校验后越界写盘。 */
async function validateIconPaths() {
  for (const path of [
    "public",
    "public/icons",
    ...catalog.map((item) => `public/icons/${item.icon}`),
  ]) {
    try {
      const info = await lstat(path);
      if (info.isSymbolicLink())
        throw new Error(`图标路径禁止符号链接: ${path}`);
      if ((path === "public" || path === "public/icons") && !info.isDirectory())
        throw new Error(`图标父路径不是目录: ${path}`);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }
}
if (process.argv.includes("--icons")) await validateIconPaths();
const headers = {
  Accept: "application/vnd.github+json",
  "User-Agent": "SuperCLI-directory",
};
if (process.env.GITHUB_TOKEN)
  headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
/** 旧快照只作降级来源；首次同步没有该文件，按无旧数据处理。 */
async function readPrevious() {
  try {
    return JSON.parse(await readFile("data/metrics.json", "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}
const previous = await readPrevious();
function httpError(repo, status) {
  return Object.assign(new Error(`${repo}: GitHub ${status}`), { status });
}
async function repository(repo) {
  if (process.argv.includes("--gh")) {
    try {
      const { stdout } = await execute("gh", ["api", `repos/${repo}`], {
        timeout: 30000,
      });
      return JSON.parse(stdout);
    } catch (error) {
      const status = /\(HTTP (\d{3})\)/.exec(error.stderr ?? "")?.[1];
      throw status ? httpError(repo, Number(status)) : error;
    }
  }
  const response = await fetch(`https://api.github.com/repos/${repo}`, {
    headers,
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) throw httpError(repo, response.status);
  return response.json();
}
async function withRetry(action, label) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      return await action();
    } catch (error) {
      if (GONE.has(error.status)) throw error;
      if (attempt === 3) throw new Error(`${label}: ${error.message}`);
    }
  }
}
const iconDownloads = new Map();
function syncIcon(item, repo) {
  if (!process.argv.includes("--icons")) return;
  const path = `public/icons/${item.icon}`;
  if (!iconDownloads.has(path))
    iconDownloads.set(path, downloadIcon(path, item, repo));
  return iconDownloads.get(path);
}
async function downloadIcon(path, item, repo) {
  try {
    await access(path);
    return;
  } catch {
    /* 新图标需要拉取。 */
  }
  const response = await withRetry(
    () =>
      fetch(`${repo.owner.avatar_url}&s=96`, {
        signal: AbortSignal.timeout(20000),
      }),
    `Icon ${item.icon}`,
  );
  if (!response.ok) throw new Error(`Icon ${item.icon}: ${response.status}`);
  await writeFile(path, Buffer.from(await response.arrayBuffer()), {
    flag: "wx",
  });
}
const unavailable = {};
/** 沿用同一仓库的旧指标并记下其真实日期；没有可用旧指标则为 null。 */
function degrade(item, status) {
  const old = previous?.repositories?.[item.id];
  const metric =
    old?.repo?.toLowerCase() === item.repo.toLowerCase() ? old : null;
  // 单独补录的条目可能晚于整份快照；数据不会早于它记录的最近推送。
  const snapshotAt = metric
    ? (previous.unavailable?.[item.id]?.snapshotAt ??
      new Date(
        Math.max(Date.parse(previous.fetchedAt), Date.parse(metric.pushedAt)),
      ).toISOString())
    : null;
  unavailable[item.id] = { repo: item.repo, status, snapshotAt };
  console.warn(
    `⚠️  ${item.id}: 仓库 ${item.repo} 不可用（GitHub ${status}），${
      metric ? `保留 ${snapshotAt} 的旧快照` : "无旧快照，指标记为 null"
    }；其余仓库照常更新，请人工核对该条目`,
  );
  return [item.id, metric];
}
async function syncItem(item) {
  if (!item.repo) return [item.id, null];
  let repo;
  try {
    repo = await withRetry(() => repository(item.repo), item.repo);
  } catch (error) {
    if (GONE.has(error.status)) return degrade(item, error.status);
    throw error;
  }
  await syncIcon(item, repo);
  console.log(`${item.id}: ${repo.stargazers_count} stars`);
  return [
    item.id,
    {
      repo: item.repo,
      stars: repo.stargazers_count,
      forks: repo.forks_count,
      pushedAt: repo.pushed_at,
      archived: repo.archived,
      language: repo.language,
      license: repo.license?.spdx_id ?? null,
    },
  ];
}
const rows = [];
for (let index = 0; index < catalog.length; index += 4)
  rows.push(
    ...(await Promise.all(catalog.slice(index, index + 4).map(syncItem))),
  );
const tracked = catalog.filter((item) => item.repo).length;
const gone = Object.keys(unavailable).length;
if (tracked > 0 && gone === tracked)
  throw new Error("所有仓库都返回不可用，疑似凭据或接口异常，保留原快照");
const snapshot = {
  fetchedAt: new Date().toISOString(),
  source: "GitHub REST API /repos/{owner}/{repo}",
  repositories: Object.fromEntries(rows),
  // 按目录顺序输出，避免并发完成顺序造成无意义的 diff。
  unavailable: Object.fromEntries(
    catalog
      .filter((item) => unavailable[item.id])
      .map((item) => [item.id, unavailable[item.id]]),
  ),
};
validateMetrics(snapshot, catalog);
/** 每个条目占一行：便于看 diff，也不触发提交门禁的文件长度上限。 */
function serialize({ repositories, ...rest }) {
  const lines = Object.entries(repositories).map(
    ([id, metric]) => `    ${JSON.stringify(id)}: ${JSON.stringify(metric)}`,
  );
  return `{
  "fetchedAt": ${JSON.stringify(rest.fetchedAt)},
  "source": ${JSON.stringify(rest.source)},
  "repositories": {
${lines.join(",\n")}
  },
  "unavailable": ${JSON.stringify(rest.unavailable)}
}
`;
}
await writeFile("data/metrics.json.tmp", serialize(snapshot));
await rename("data/metrics.json.tmp", "data/metrics.json");
console.log(
  `指标已写入：更新 ${tracked - gone} 个仓库，${gone} 个不可用已降级。`,
);
