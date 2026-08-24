/**
 * 包自身的元数据。
 *
 * `readVersion()` **每次调用真的读一次文件**，故意不缓存成模块级常量。
 *
 * ⚠️ **调用它的时机决定了它准不准**：插件侧必须在入口模块的顶层调一次（见
 * `plugin/index.ts`）；不要在请求处理函数里调（读到盘上此刻的包清单而非运行中代码版本）；
 * 不要在本模块顶层求值（hmr 会把它连同子树一起跳过）。
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** 包根目录（语言根 `node/` 的上一级） */
export const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export function readVersion(): string {
  const manifestPath = path.join(PACKAGE_ROOT, "package.json");
  const raw = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as Record<string, unknown>;
  if (typeof raw.version !== "string") {
    throw new Error(`包清单缺少 version 字段：${manifestPath}`);
  }
  return raw.version;
}
