/** 运行时文案的双语回归。
 *  2026-12-04 线上实测事故：i18n.test 只扫构建出的静态 HTML，
 *  首页「再看 N 个 / 还有 N 个」、命令台「N 个匹配」和模型页口径说明都是
 *  脚本运行后才渲染，静态扫描全过却在 /en/ 上显示中文。
 *  这里直接断言页面实际调用的函数，两种语言各验一遍。
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) =>
  readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

/** 语言是模块级常量（URL 即真源），每种语言各加载一份模块。 */
async function loadI18n(pathname) {
  globalThis.location = { pathname };
  const module = `../src/i18n.ts?lang=${pathname}`;
  return import(module);
}

test("counted runtime copy is translated on English pages and unchanged in Chinese", async () => {
  const en = await loadI18n("/en/");
  // 首页「再看」按钮与剩余数
  assert.equal(en.countLabel(12, "loadMore"), "Show 12 tools more");
  assert.equal(en.countLabel(88, "remaining"), "88 tools remaining");
  assert.equal(en.countLabel(1, "loadMore"), "Show 1 tool more");
  // 命令台搜索命中数；空搜索的推荐位沿用「N featured」
  assert.equal(en.countLabel(10, "matches"), "10 matches");
  assert.equal(en.countLabel(1, "matches"), "1 match");
  assert.equal(en.countLabel(3, "featured"), "3 featured");
  // 目录结果数与核验记录数（既有用法不得回退）
  assert.equal(en.countLabel(17, "tools"), "17 tools");
  assert.equal(en.countLabel(1, "tools"), "1 tool");
  assert.equal(en.countLabel(1, "results"), "1 tool");
  assert.equal(en.countLabel(2, "checks"), "2 recorded checks");
  for (const unit of ["loadMore", "remaining", "matches", "featured", "tools", "checks", "results"])
    assert.doesNotMatch(en.countLabel(7, unit), /[\u3400-\u9fff]/, `English ${unit} leaked Chinese`);

  const zh = await loadI18n("/");
  // 中文页逐字保留上线原文案
  assert.equal(zh.countLabel(12, "loadMore"), "再看 12 个");
  assert.equal(zh.countLabel(88, "remaining"), "还有 88 个");
  assert.equal(zh.countLabel(10, "matches"), "10 个匹配");
  assert.equal(zh.countLabel(3, "featured"), "3 个推荐");
  assert.equal(zh.countLabel(17, "tools"), "17 个工具");
  assert.equal(zh.countLabel(1, "checks"), "1 项有记录");
});

test("homepage count copy goes through countLabel instead of raw Chinese templates", () => {
  // 运行时插值模板里的中文片段查不到词典就会原样输出（本次事故根因）。
  const main = read("src/main.ts");
  const consoleSource = read("src/console.ts");
  assert.doesNotMatch(main, />再看 \$\{/, "load-more 按钮应走 countLabel");
  assert.doesNotMatch(consoleSource, /\$\{String\(total\)\} 个匹配/, "搜索计数应走 countLabel");
  assert.match(main, /countLabel\(Math\.min\(remaining, PAGE_SIZE\), "loadMore"\)/);
  assert.match(main, /countLabel\(remaining, "remaining"\)/);
  assert.match(consoleSource, /countLabel\(total, "matches"\)/);
});

test("model leaderboard text is fully English on the English page", async () => {
  const { translate } = await import("../src/translations.ts");
  const { sizeBasisText, methodologyText, licenseBadgeName } = await import(
    "../src/model-text.ts"
  );
  const snapshot = JSON.parse(read("data/edge-models.json"));
  for (const model of snapshot.models) {
    // 体积依据：英文页取 size_basis_en，不回落到中文
    assert.equal(sizeBasisText(model, "en"), model.size_basis_en);
    assert.doesNotMatch(sizeBasisText(model, "en"), /[\u3400-\u9fff]/, `${model.id} 英文体积依据含中文`);
    // 中文页原文不变
    assert.equal(sizeBasisText(model, "zh"), model.size_basis);
    if (/[\u3400-\u9fff]/.test(model.size_basis))
      assert.notEqual(sizeBasisText(model, "en"), model.size_basis, `${model.id} 体积依据未翻译`);
    // 许可：原样记录，只有「未标注」翻译
    assert.equal(licenseBadgeName(model.license, "zh", translate), model.license);
    const enLicense = licenseBadgeName(model.license, "en", (text) => translate(text, "en"));
    assert.doesNotMatch(enLicense, /[\u3400-\u9fff]/, `${model.id} 英文许可含中文`);
    if (model.license !== "未标注") assert.equal(enLicense, model.license);
  }
  assert.equal(licenseBadgeName("未标注", "en", (text) => translate(text, "en")), "Unmarked");
  // 口径说明里点名的展示词，必须等于页面徽章实际显示的词，否则自相矛盾。
  const shown = licenseBadgeName("未标注", "en", (text) => translate(text, "en"));
  assert.ok(
    snapshot.methodology.license_note.en.includes(`"${shown}"`),
    `口径说明应引用页面实际显示的 "${shown}"`,
  );
  // 口径说明：三段都按语言取，英文页不得出现中文
  for (const key of ["scope", "size_basis", "license_note"]) {
    assert.equal(methodologyText(snapshot.methodology, key, "zh"), snapshot.methodology[key].zh);
    const english = methodologyText(snapshot.methodology, key, "en");
    assert.equal(english, snapshot.methodology[key].en);
    assert.doesNotMatch(english, /[\u3400-\u9fff]/, `methodology.${key} 英文版含中文`);
  }
});

test("model page reads methodology and size basis by page language", () => {
  // 2026-12-04 根因：三元运算两个分支相同，英文页恒取中文。
  const source = read("src/model-ranking.ts");
  assert.doesNotMatch(source, /language === "en" \? "(\w+)" : "\1"/, "禁止写两分支相同的三元");
  assert.match(source, /methodologyText\(data\.methodology, "scope", language\)/);
  assert.match(source, /methodologyText\(data\.methodology, "size_basis", language\)/);
  assert.match(source, /methodologyText\(data\.methodology, "license_note", language\)/);
  assert.match(source, /sizeBasisText\(model, language\)/);
  assert.doesNotMatch(source, /textContent = data\.methodology\.\w+;/, "口径说明不得绕过按语言取值");
  // 许可筛选下拉的选项文字也要按语言显示，否则英文页筛选项出现「未标注」
  // （2026-12-04 本地浏览器实测漏网：值用原值匹配，文字走 licenseName）。
  const licenseOptions = source.slice(
    source.indexOf("for (const value of licenses)"),
    source.indexOf("for (const value of licenses)") + 320,
  );
  assert.match(licenseOptions, /option\.value = value;/, "选项值保持上游原值");
  assert.match(licenseOptions, /option\.textContent = licenseName\(value\);/, "选项文字按语言显示");
});

test("leaderboard search uses the same visible fields in both languages", async () => {
  // 2026-12-04 实测：/en/models 任务列写着 Speech recognition 的有 6 个，
  // 但搜这个词返回 No models match —— haystack 漏了任务字段。
  const { searchableFields } = await import("../src/model-text.ts");
  const snapshot = JSON.parse(read("data/edge-models.json"));
  const match = (lang, query) =>
    snapshot.models.filter((model) =>
      searchableFields(model, lang)
        .join(" ")
        .toLowerCase()
        .includes(query.toLowerCase()),
    ).length;

  // 任务词：两种语言各按页面上看到的词搜索
  const enSpeech = match("en", "speech recognition");
  const zhSpeech = match("zh", "语音识别");
  assert.equal(enSpeech, 6, "英文搜 speech recognition 应命中 6 条");
  assert.equal(zhSpeech, 6, "中文搜 语音识别 应命中 6 条");
  assert.equal(match("en", "text-to-speech"), 3);
  assert.equal(match("en", "vision-language"), 2);
  // 负对照：旧的字段集只有 name/creator/format/note，确实搜不到这些任务词
  const oldHaystack = (model, lang) =>
    `${model.name} ${model.creator} ${lang === "en" ? model.format_en : model.format} ${lang === "en" ? model.note_en : model.note}`
      .toLowerCase();
  assert.equal(
    snapshot.models.filter((m) => oldHaystack(m, "en").includes("speech recognition")).length,
    0,
    "负对照：旧字段集下英文任务词应搜不到",
  );
  // 格式与体积依据也在可见字段内，英文页按英文依据词可命中
  assert.ok(match("en", "gguf") >= 4, "英文搜 GGUF 至少 4 条");
  assert.ok(match("en", "params_shard") >= 1, "英文搜体积依据 params_shard 至少 1 条");
  // 语言不串味：英文页搜中文任务词应为空
  assert.equal(match("en", "语音识别"), 0);
});
