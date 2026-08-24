/**
 * god-dsh-panes：窗格工作台的 panes 服务。
 *
 * 一个 apply 提供 `panes` 服务（register / knownRoots / admitRoot / isKnownRoot）+
 * 自带 probe 路由。这是从 `god-plugin-base` 的 `base/node/plugin/index.ts` 拆出的——
 * base 瘦成纯底座（pluginData + pluginSkill），窗格工作台整个住本仓。
 *
 * 占位骨架：panes 服务的完整实现（`node/panes/*`、`panes/shell.html`、路由与白名单）
 * 待后续搬入。先把本成员的身份（版本、服务名、门禁）立起来。
 */

import { VERSION } from "../version.ts";

export const name = "god-dsh-panes";

/**
 * 挂本插件需要的最小宿主形状（占位）。panes 服务提供与 probe 路由在搬入完整实现后补全。
 *
 * @param ctx 宿主上下文
 * @param _config 组合层配置
 */
export function apply(ctx: unknown, _config: unknown): void {
  void ctx;
  void _config;
  void VERSION;
}
