/** 官网的 Workers 静态托管配置；构建产物目录见 wrangler.config.ts。 */
import { defineConfig } from "cf/config";

export default defineConfig({
  worker: {
    name: "supercli",
    compatibilityDate: "2026-10-20",
    workersDev: false,
    domains: ["supercli.site"],
    assets: { notFoundHandling: "404-page" },
  },
});
