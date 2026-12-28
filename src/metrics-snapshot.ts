/** 指标日期：仓库失效的条目沿用旧快照，展示时必须用旧快照自己的日期。 */
import metrics from "../data/metrics.json" with { type: "json" };
const unavailable: Readonly<
  Record<string, { readonly snapshotAt: string | null }>
> = metrics.unavailable;
/** 仓库已失效且仍展示旧指标时返回旧快照日期（YYYY-MM-DD），否则为 null。 */
export function staleDay(id: string): string | null {
  return unavailable[id]?.snapshotAt?.slice(0, 10) ?? null;
}
/** 条目指标实际对应的快照日期（YYYY-MM-DD）。 */
export function snapshotDay(id: string): string {
  return staleDay(id) ?? metrics.fetchedAt.slice(0, 10);
}
