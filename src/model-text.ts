/** 端侧小模型快照里按页面语言取值的纯函数；不碰 DOM，供页面脚本与回归测试共用。 */
import type { Language } from "./translations";

export interface ModelMethodology {
  readonly scope: { readonly zh: string; readonly en: string };
  readonly size_basis: { readonly zh: string; readonly en: string };
  readonly license_note: { readonly zh: string; readonly en: string };
}

/** 上游仓库未标注许可时的原样记录值。 */
export const UNLABELED_LICENSE = "未标注";

/** 体积口径说明：英文页取 size_basis_en，不得回落到中文。 */
export function sizeBasisText(
  model: { readonly size_basis: string; readonly size_basis_en: string },
  language: Language,
): string {
  return language === "en" ? model.size_basis_en : model.size_basis;
}
/** 口径说明按语言分栏；缺栏是数据契约错误，不静默换成另一种语言。 */
export function methodologyText(
  methodology: ModelMethodology,
  key: keyof ModelMethodology,
  language: Language,
): string {
  return methodology[key][language];
}
/** 许可值原样展示；仅「未标注」是本站用语，英文页需要翻译。 */
export function licenseBadgeName(
  license: string,
  language: Language,
  translateUnlabeled: (text: string) => string,
): string {
  if (language !== "en" || license !== UNLABELED_LICENSE) return license;
  return translateUnlabeled(UNLABELED_LICENSE);
}
