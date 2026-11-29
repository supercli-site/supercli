# supercli UI 审核

2026-10-22 更新，修复提交 `f53c5a5`。

| 状态 | 优先级 | 改动 | 文件 |
|---|---|---|---|
| ✅ 已修 | P1 | 字体栈换成 `-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif` | `src/styles/base.css:28` |
| ✅ 已修 | P2 | 分类标签 10px → 11px，字重 → 500 | `src/styles/directory.css:171` |
| ⏸ 不做 | — | 语义 warning/error 暂不加（当前无错误态，不提前造令牌） | — |

审核时，站点的基础字号为 14px，行高 1.6，默认圆角 8px。深浅主题共用设计令牌，强调色使用 Klein Blue。触控目标下限为 44px，动效支持 prefers-reduced-motion。对比度配置覆盖 54 组，其中深色主题占 27 组。
