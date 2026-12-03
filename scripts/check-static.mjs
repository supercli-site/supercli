/** 构建产物验收：静态页面、语言标记、分享卡片与机器索引不可缺失。 */
import assert from "node:assert/strict";
import { readFileSync, existsSync, statSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
const read = (path) => readFileSync(resolve("dist", path), "utf8");
const snapshot = JSON.parse(read("catalog.json"));
const paths = [...read("sitemap.xml").matchAll(/<loc>([^<]+)<\/loc>/g)].map(
  (match) => new URL(match[1]),
);
assert.equal(
  paths.length,
  (snapshot.tools.length + snapshot.guides.length + 4) * 2,
);
for (const url of paths) {
  const file =
    url.pathname === "/"
      ? "index.html"
      : url.pathname.endsWith("/")
        ? `${url.pathname.slice(1)}index.html`
        : url.pathname.endsWith(".html")
          ? url.pathname.slice(1)
          : `${url.pathname.slice(1)}.html`;
  const html = read(file);
  const lang = url.pathname.startsWith("/en/") ? "en" : "zh-CN";
  assert(html.includes(`<html lang="${lang}">`), file);
  assert(html.includes(`<link rel="canonical" href="${url.href}">`), file);
  assert.match(html, /hreflang="en"/);
  assert.match(html, /hreflang="zh-CN"/);
  // 分享卡按页面区分：工具页用本工具独立卡，其余页面英文站英文卡、中文站中文卡。
  const tool = url.pathname.match(/\/tools\/([^/]+)\/$/);
  const card = tool
    ? `og/tools/${tool[1]}.png`
    : lang === "en"
      ? "social-card.png"
      : "social-card-zh.png";
  assert(
    html.includes(
      `name="twitter:image" content="https://supercli.site/${card}"`,
    ),
    file,
  );
  assert(
    html.includes(
      `property="og:image" content="https://supercli.site/${card}"`,
    ),
    file,
  );
  for (const script of html.matchAll(
    /<script type="application\/ld\+json">(.*?)<\/script>/gs,
  )) {
    const data = JSON.parse(script[1]);
    assert.equal(data.url, url.href);
    assert.equal(data.inLanguage, lang);
  }
  for (const asset of html.matchAll(/(?:src|href)="(\/assets\/[^"?#]+)"/g))
    assert(existsSync(resolve("dist", asset[1].slice(1))), asset[1]);
}
assert.match(read("llms.txt"), /Machine-readable catalog/);
// 补充发现入口不能指向未构建的页面；数据文件则必须真实存在。
const publicPaths = new Set(paths.map((url) => url.pathname));
for (const match of read("llms.txt").matchAll(
  /\]\((https:\/\/supercli\.site\/[^)]*)\)/g,
)) {
  const url = new URL(match[1]);
  const target = resolve("dist", url.pathname.slice(1));
  assert(
    publicPaths.has(url.pathname) ||
      (existsSync(target) && statSync(target).isFile()),
    `llms.txt links to missing page or file: ${url.pathname}`,
  );
}
assert(!JSON.stringify(snapshot).includes("locallyInstalled"));
// 仓库已迁到 supercli-site/supercli。旧仓的 issue 数字路径不会重定向（直接 404），
// 一旦旧路径回流，首页推荐官评语的「查看原帖」就会变成死链。
// commit/pull/blob 路径虽会 301，但也要一起拦掉，避免继续依赖重定向。
const legacyRepository = "github.com/webkubor/supercli";
const legacyHits = [];
const walk = (dir) => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = resolve(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full);
      continue;
    }
    if (!/\.(html|js|json|txt|xml)$/.test(entry.name)) continue;
    if (readFileSync(full, "utf8").includes(legacyRepository))
      legacyHits.push(full);
  }
};
walk(resolve("dist"));
assert.deepEqual(
  legacyHits,
  [],
  `构建产物残留迁移前的仓库路径（${legacyRepository}），请改用 supercli-site/supercli：\n${legacyHits.join("\n")}`,
);
// 两种语言的分享卡都必须是真实 PNG，社交平台不支持 SVG。
const pngHeader = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
for (const card of ["social-card.png", "social-card-zh.png"]) {
  assert(
    readFileSync(resolve("dist", card)).subarray(0, 8).equals(pngHeader),
    card,
  );
}
// 每个收录工具的独立分享卡都必须随构建产出且为真实 PNG。
for (const tool of snapshot.tools) {
  assert(
    readFileSync(resolve("dist", `og/tools/${tool.id}.png`))
      .subarray(0, 8)
      .equals(pngHeader),
    `og/tools/${tool.id}.png`,
  );
}
console.log(
  `Validated ${paths.length} localized pages, linked assets, share metadata and public discovery indexes.`,
);
