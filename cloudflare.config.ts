/** Workers 静态托管配置（试迁）；域名切换前不写 domains，线上仍由 Pages 提供。 */
import { defineConfig } from "cf/config";

export default defineConfig({
  worker: {
    name: "supercli",
    compatibilityDate: "2026-10-20",
    workersDev: false,
    assets: { notFoundHandling: "404-page" },
  },
});
