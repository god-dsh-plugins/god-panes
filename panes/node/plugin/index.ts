/**
 * god-dsh-panes 的 DSH 插件端：窗格工作台的 panes 服务。
 *
 * 一个 apply 提供 `panes` 服务（窗格登记 + 文件类窗格合法根白名单）——插件的 UI 底座服务。
 * 从 `god-plugin-base` 的 `base/node/plugin/index.ts` 拆出：base 瘦成纯底座
 * （pluginData + pluginSkill），窗格工作台整个住本仓。
 *
 * **本包不提供任何窗格、也不认识任何一种**：打开 /panes 看到的全是别的插件报上来的。
 * DSH 自己那几种（对话/轨迹/输入框/…）归 native-views 注册，走的是跟第三方一模一样的
 * register——这块画布因此零宿主界面依赖，抠 DSH 前端 DOM 的那些契约一条都不在这里。
 */

import path from "node:path";
import { spawn } from "node:child_process";
import type { ServerResponse } from "node:http";
import type { Context } from "@deepseek-ai/cordis";
// 触发官方包对 Context 的模块扩充（webServer）——只进类型位置，运行时零依赖
import type {} from "@deepseek-ai/dsh-host-webserver";
import { createPaneRegistry } from "../panes/registry.ts";
import { createKnownRoots } from "../panes/roots.ts";
import { createPaneRoutes } from "../panes/routes.ts";
import { PACKAGE_ROOT, readVersion } from "../package-meta.ts";

/** 窗格工作台的静态件：外壳页面与共用样式表 */
const PANES_DIR = path.join(PACKAGE_ROOT, "panes");

/** 编辑器打开的目标：实例的工作目录，也就是会话的工作区 */
const WORKSPACE_DIR = path.resolve(process.cwd());

export const name = "god-dsh-panes";

/** webServer 撑 panes 服务的注册面与路由 */
export const inject = ["webServer"] as const;

const MODULE_LOADED_AT = new Date().toISOString();

/**
 * 运行中这份代码的版本，**在入口模块顶层求值一次**——hmr 重载时插件入口必然被重新
 * import，这个值与这份模块实例同生共死（时机依据见 package-meta.ts 头部注释）。
 */
const VERSION = readVersion();

function sendJson(res: ServerResponse, status: number, value: unknown): void {
  const text = JSON.stringify(value);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "content-length": Buffer.byteLength(text),
  });
  res.end(text);
}

export function apply(ctx: Context): void {
  const appliedAt = new Date().toISOString();

  // 窗格登记处 + 文件类窗格的合法根集合：初始只有实例工作目录（兜底根），
  // 会话 cwd 由外壳经 `/panes/workspaces` 登记进来（roots.ts 的语义与威胁模型见该文件）
  const paneRegistry = createPaneRegistry();
  const knownRoots = createKnownRoots([WORKSPACE_DIR]);

  // 服务面：register 回的注销函数**原样透传**——不在这里包 ctx.effect，标签归消费方写。
  // 白名单三动作跟着同一份服务走：文件类窗格的 Node 侧在路由里注入 panes 查 isKnownRoot
  ctx.provide("panes", {
    register: (kind: unknown) => paneRegistry.register(kind),
    knownRoots: () => knownRoots.list(),
    admitRoot: (root: string) => knownRoots.admit(root),
    isKnownRoot: (root: string) => knownRoots.isKnown(root),
  });

  ctx.effect(
    () =>
      ctx.webServer.register({
        kind: "exact",
        path: "/panes/probe",
        handler: (_req, res) => {
          sendJson(res, 200, {
            plugin: name,
            version: VERSION,
            moduleLoadedAt: MODULE_LOADED_AT,
            appliedAt,
            // 此刻在册的窗格。「我的窗格怎么没出现在菜单里」最常见的问题，
            // 看一眼这里就分得清是没注册上、还是注册了而外壳没拉到
            kinds: paneRegistry.list().map((kind) => kind.id),
          });
        },
      }),
    "god-dsh-panes: panes probe route",
  );

  // 外壳页面、共用样式表、窗格清单、合法根集合——所有窗格共用的那几条
  ctx.effect(() => {
    const offs = createPaneRoutes(PANES_DIR, paneRegistry, knownRoots).map((route) =>
      ctx.webServer.register({ kind: "exact", path: route.path, handler: route.handler }),
    );
    return () => {
      for (const off of offs) off();
    };
  }, "god-dsh-panes: panes shell routes");

  ctx.effect(
    () =>
      ctx.webServer.register({
        kind: "exact",
        path: "/panes/open-editor",
        handler: (req, res) => {
          // 只认 POST：这条会起进程，不该被一个链接或预取顺手触发
          if (req.method !== "POST") {
            sendJson(res, 405, { error: "use POST" });
            return;
          }
          try {
            // 目标写死成本实例的工作区，不吃请求里的任何路径——本地可达的无鉴权接口，
            // 让它接受任意参数就等于把「随便开个程序」挂了出去
            const child = spawn("code", [WORKSPACE_DIR], {
              shell: true, // Windows 上 code 是 .cmd，不走 shell 起不来
              detached: true,
              stdio: "ignore",
            });
            let failure: string | null = null;
            child.on("error", (error) => {
              failure = String(error);
            });
            child.on("exit", (status) => {
              if (status !== 0) failure = `code 命令退出码 ${status}`;
            });
            setTimeout(() => {
              if (failure !== null) {
                sendJson(res, 500, { error: failure, dir: WORKSPACE_DIR });
                return;
              }
              child.unref();
              sendJson(res, 200, { opened: true, dir: WORKSPACE_DIR });
            }, 800);
          } catch (error) {
            sendJson(res, 500, { error: String(error), dir: WORKSPACE_DIR });
          }
        },
      }),
    "god-dsh-panes: panes open editor route",
  );
}
