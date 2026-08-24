/**
 * god-pane-native-views：DSH 原生视图窗格。
 *
 * 两件事：
 * 1. 把 DSH 自己的界面裁成窗格（?pane=<kind>）——Node 这半报清单，client.js 那半裁剪。
 * 2. 把第三方业务窗格注册成原生视图页签（conversation.view 座位）——A 方案双宿主原生侧。
 *
 * 走 panes 服务名相遇（从 god-plugin-base 拆出后，panes 服务由 god-dsh-panes 提供）。
 *
 * 占位骨架：client.js（裁剪 + 原生业务页签）与完整清单待搬入。先把身份立起来。
 */

import { VERSION } from "../version.ts";

export const name = "god-pane-native-views";

/**
 * @param ctx 宿主上下文（占位）
 * @param _config 组合层配置
 */
export function apply(ctx: unknown, _config: unknown): void {
  void ctx;
  void _config;
  void VERSION;
}
