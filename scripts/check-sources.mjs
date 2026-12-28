/**
 * 手动体检目录里的官方来源链接：每个条目的 docs 与 repo 逐个探测。
 *
 * 只读：不写盘、不改数据、不进构建链（联网结果随网络与对方站点策略波动，
 * 不能当门禁）。存在明确死链（404/410）时退出码为 1，供人工判断后再改数据。
 *
 * 分类口径：
 *   ok          最终响应 2xx
 *   dead        404 / 410 —— 来源确实没了，需要人工处理条目
 *   blocked     401 / 403 / 429 / 5xx —— 对方拦爬虫或临时故障，不能判死链
 *   unreachable 本机网络、DNS、超时 —— 同样不能判死链
 */
import { readCatalogParts } from "./catalog-source.mjs";
import { validateCatalog } from "./validation.mjs";

const catalog = await readCatalogParts();
validateCatalog(catalog);

const targets = [];
for (const item of catalog) {
  targets.push({ id: item.id, kind: "docs", url: item.docs });
  if (item.repo)
    targets.push({ id: item.id, kind: "repo", url: `https://github.com/${item.repo}` });
}

const headers = {
  "User-Agent": "SuperCLI-directory",
  Accept: "text/html,*/*",
};
const CONCURRENCY = 6;
const TIMEOUT = 20000;
const ATTEMPTS = 2;

async function attempt(url) {
  const response = await fetch(url, {
    headers,
    redirect: "follow",
    signal: AbortSignal.timeout(TIMEOUT),
  });
  // 读完再丢弃，避免连接堆积。
  await response.arrayBuffer().catch(() => {});
  return response;
}

async function probe(target) {
  let last = { verdict: "unreachable", detail: "未尝试" };
  for (let round = 1; round <= ATTEMPTS; round += 1) {
    try {
      const response = await attempt(target.url);
      const status = response.status;
      if (response.ok) return { ...target, verdict: "ok", detail: String(status) };
      if (status === 404 || status === 410)
        return { ...target, verdict: "dead", detail: String(status) };
      last = { verdict: "blocked", detail: String(status) };
      // 429 与 5xx 可能是瞬时故障，重试一次再定性。
      if (status !== 429 && status < 500) break;
    } catch (error) {
      last = { verdict: "unreachable", detail: error?.cause?.code ?? error?.name ?? "error" };
    }
  }
  return { ...target, ...last };
}

const results = [];
let cursor = 0;
async function worker() {
  while (cursor < targets.length) {
    const target = targets[cursor];
    cursor += 1;
    results.push(await probe(target));
  }
}
await Promise.all(Array.from({ length: CONCURRENCY }, worker));

const order = { dead: 0, blocked: 1, unreachable: 2, ok: 3 };
results.sort(
  (a, b) => order[a.verdict] - order[b.verdict] || a.id.localeCompare(b.id),
);
const count = (verdict) => results.filter((r) => r.verdict === verdict).length;
console.log(
  `来源链接 ${results.length} 条：ok ${count("ok")} · dead ${count("dead")} · blocked ${count("blocked")} · unreachable ${count("unreachable")}`,
);
for (const result of results)
  if (result.verdict !== "ok")
    console.log(`${result.verdict.padEnd(11)} ${result.id} ${result.kind} ${result.detail} ${result.url}`);

const dead = count("dead");
if (dead > 0) {
  console.error(`发现 ${dead} 条明确死链，需人工判断后再改目录数据。`);
  process.exitCode = 1;
}
