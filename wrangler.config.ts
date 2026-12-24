/** cf 打包设置：静态文件取自 vite 的构建输出。 */
import { defineWranglerConfig } from "wrangler/experimental-config";

export default defineWranglerConfig({ assetsDirectory: "./dist" });
