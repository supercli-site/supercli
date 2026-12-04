/** 页面语言、双语文案与切换链接；路由：/、/en/ 及对应详情、标准与品牌页。 */
import { translate, type Language } from "./translations";
/** URL 是语言真源；不自动跳转，以便搜索引擎和用户稳定访问两种版本。 */
export const language: Language =
  typeof location !== "undefined" && location.pathname.startsWith("/en/")
    ? "en"
    : "zh";
/** 日期使用当前页面语言。 */
export const locale = language === "en" ? "en-US" : "zh-CN";
/** 翻译代码中的静态文案，不接收用户输入作为模板。 */
export const t = (text: string): string => translate(text, language);
/** 工具的可抓取静态页面路径。 */
export const toolPath = (id: string): string =>
  `${language === "en" ? "/en" : ""}/tools/${encodeURIComponent(id)}/`;
/** 只翻译静态模板片段；插值不再处理，避免修改名称、命令或已转义外部信息。 */
export function msg(
  strings: TemplateStringsArray,
  ...values: readonly unknown[]
): string {
  return strings.reduce(
    (result, part, index) =>
      result + t(part) + (index < values.length ? String(values[index]) : ""),
    "",
  );
}
/** 生成对应语言 URL，保留工具、筛选和锚点。 */
export function languageUrl(url: URL, target: Language): URL {
  const result = new URL(url);
  const path = result.pathname.replace(/^\/en(?=\/)/, "");
  result.pathname = target === "en" ? `/en${path}` : path;
  return result;
}
/** 设置可访问的语言切换链接；独立 URL 同时承担刷新后的偏好保存。 */
export function setupLanguage(): void {
  document
    .querySelectorAll<HTMLAnchorElement>("[data-language]")
    .forEach((link) => {
      const target = link.dataset.language === "en" ? "en" : "zh";
      link.href = languageUrl(new URL(location.href), target).href;
      // 点击前再读取最新筛选和详情 URL。
      link.addEventListener("click", () => {
        link.href = languageUrl(new URL(location.href), target).href;
      });
    });
}

/** 运行时会带数字输出的文案单位；新增时中英两栏都要给。 */
type CountUnit =
  | "results"
  | "tools"
  | "checks"
  | "matches"
  | "featured"
  | "loadMore"
  | "remaining";
/** 中文数量短语；每种单位保留上线原文案，译文改动不得改写中文页。 */
const ZH_COUNT: Readonly<Record<CountUnit, (value: number) => string>> = {
  results: (value) => `${value} 个`,
  tools: (value) => `${value} 个工具`,
  checks: (value) => `${value} 项有记录`,
  matches: (value) => `${value} 个匹配`,
  featured: (value) => `${value} 个推荐`,
  loadMore: (value) => `再看 ${value} 个`,
  remaining: (value) => `还有 ${value} 个`,
};
/** 需要变复数的英文量词；recorded 是定语，复数落在后面的名词上。 */
const EN_COUNT_NOUN: Readonly<Record<Exclude<CountUnit, "featured">, string>> = {
  results: "tool",
  tools: "tool",
  checks: "recorded check",
  matches: "match",
  loadMore: "tool",
  remaining: "tool",
};
/** 以 ch 结尾的名词复数加 es（match → matches），其余加 s。 */
function pluralize(noun: string, value: number): string {
  if (value === 1) return noun;
  return /ch$/i.test(noun) ? `${noun}es` : `${noun}s`;
}
/** 中英文数量标签，英文根据数量使用单复数。 */
export function countLabel(value: number, unit: CountUnit): string {
  if (language === "zh") return ZH_COUNT[unit](value);
  // 「N featured」是形容词，不随数量变形（与上线文案一致）。
  if (unit === "featured") return `${value} featured`;
  const count = `${value} ${pluralize(EN_COUNT_NOUN[unit], value)}`;
  if (unit === "loadMore") return `Show ${count} more`;
  if (unit === "remaining") return `${count} remaining`;
  return count;
}
