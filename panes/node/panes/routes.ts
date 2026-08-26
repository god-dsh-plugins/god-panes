/**
 * panes 自己那几条路由。
 *
 * 这里只有**所有窗格共用**的东西：老地址跳转、共用样式表、布局算法模块、窗格清单、
 * 文件类窗格的合法根集合。自制窗格的页面与接口由各自的插件注册，panes 不代管别人的
 * HTTP——它只在清单里记一笔「有这么个窗格、页面在哪」。
 *
 * **v2 之后这里不再发外壳页面。** 外壳搬进了 DSH runtime（`god-pane-native-views` 的
 * `?pane=workbench` 接管 `conversation` 座），门外那张 `shell.html` 连同它的路由一起
 * 退役了——门外的静态页永远拿不到宿主的平台模块，而外壳要的正是那些（primitives、
 * 主题 token、让步链求解出来的尺寸）。`/panes` 只剩一条 302。
 *
 * 不认识 cordis：吃的是静态件目录和一份注册表，吐的是 `{ path, handler }`，handler 的
 * 两个参数是 node:http 的原生类型。宿主接线在 `plugin/index.ts` 那一个文件里。
 */

import { readFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { join } from "node:path";
import { readJsonBody, sendJson, sendStatic, sendText } from "./http.ts";
import type { PaneRegistry } from "./registry.ts";
import type { KnownRoots } from "./roots.ts";

/** 工作台此刻的落点：DSH 主页 + 窗格模式 `workbench`（native-views 的 client 半认它） */
const WORKBENCH_PATH = "/?pane=workbench";

export interface PaneRoute {
  path: string;
  /** 宿主接线时 `await route.handler(req, res)`——async 也认，Promise 结果被吞掉无妨 */
  handler: (req: IncomingMessage, res: ServerResponse) => void | Promise<void>;
}

/**
 * @param staticDir 静态件目录（包根下的 `panes/`），样式表与布局模块从这里现读盘
 * @param registry 窗格注册表，`/panes/kinds` 就是把它的清单发出去
 * @param knownRoots 文件类窗格的合法根集合，`/panes/workspaces` 的登记与查询走它
 */
export function createPaneRoutes(
  staticDir: string,
  registry: PaneRegistry,
  knownRoots: KnownRoots,
): PaneRoute[] {
  return [
    // 老地址。v2 之后外壳不再是一张门外的静态页，而是 DSH runtime 里的一个窗格模式
    // （`god-pane-native-views` 接管 `conversation` 座）——所以这条只剩「把老书签送过去」
    // 一件事。**留着不删**：`/panes` 被写进了文档、贴过给人、可能还躺在谁的收藏夹里。
    {
      path: "/panes",
      handler: (_req, res) => {
        redirect(res, WORKBENCH_PATH);
      },
    },

    // 配色与 reset：静态页形态的第三方窗格 link 的还是这一份。CSS 变量不穿透 document
    // 边界，让每个窗格各抄一份色值是双 SSOT，改一次要改好几处、必漏。
    // **v2 里外壳自己不再用它**——外壳进了 runtime，直接吃宿主的 `--dsw-alias-*` token
    staticRoute("/panes/theme.css", join(staticDir, "theme.css"), "text/css"),

    // 布局树的纯算法。v2 的外壳（native-views 的 client 半）`import("/panes/layout.js")`
    // 动态拉它——那段代码是唯一「错了会静默把用户布局搞坏」的地方，抽成模块才挂得上
    // 单元测试，而算法住 panes 包、外壳住 native-views 包，两包之间只有 HTTP 相遇。
    // **content-type 必须是 JS**：浏览器对 ES module 的 MIME 是严格的，给错了外壳拿不到
    // 布局算法、整个 stage 画不出来
    staticRoute("/panes/layout.js", join(staticDir, "layout.js"), "text/javascript"),

    {
      path: "/panes/kinds",
      handler: (_req, res) => {
        // 外壳启动时拉一次，跟内置那几种合并。别的插件是在自己的 apply 里注册的，
        // 谁先谁后不定——外壳拉到的是「拉那一刻在册的」，晚到的要刷新才看得见
        sendJson(res, 200, registry.list());
      },
    },

    // 文件类窗格的合法根集合。外壳在收到「当前会话」上报时 POST 登记该会话的 cwd，
    // 文件类窗格的服务端路由收到 root 参数后在这里查——**根是否合法以这份集合为准，
    // 不是请求自证**（见 roots.ts 的威胁模型声明）
    {
      path: "/panes/workspaces",
      handler: async (req, res) => {
        if (req.method === "POST") {
          try {
            const body = await readJsonBody(req);
            const requested = pickRoots(body);
            if (requested.length === 0) {
              sendJson(res, 400, { error: "POST /panes/workspaces 需要 { root: 字符串 } 或 { roots: 字符串数组 }" });
              return;
            }
            const admitted: string[] = [];
            const rejected: string[] = [];
            for (const root of requested) {
              const canon = knownRoots.admit(root);
              if (canon === null) rejected.push(root);
              else admitted.push(canon);
            }
            sendJson(res, 200, { admitted, rejected });
            return;
          } catch (error) {
            sendJson(res, 400, { error: error instanceof Error ? error.message : String(error) });
            return;
          }
        }
        if (req.method === "GET") {
          sendJson(res, 200, { roots: knownRoots.list() });
          return;
        }
        sendJson(res, 405, { error: "use GET or POST" });
      },
    },
  ];
}

/** 从登记体里抽出要登记的根清单：`{ root }` 单条或 `{ roots }` 数组，别的形状一律空 */
function pickRoots(body: unknown): string[] {
  if (body === null || typeof body !== "object" || Array.isArray(body)) return [];
  const raw = body as Record<string, unknown>;
  if (typeof raw.root === "string") return [raw.root];
  if (Array.isArray(raw.roots)) return raw.roots.filter((item): item is string => typeof item === "string");
  return [];
}

/**
 * 302 跳转。
 *
 * **用 302 不用 301**：301 会被浏览器长期缓存，工作台将来换落点时那些缓存下来的老浏览器
 * 就再也回不到这条路由上了。这条路由的语义本来就是「此刻工作台在哪」，不是永久搬迁。
 */
function redirect(res: ServerResponse, location: string): void {
  res.writeHead(302, { location, "cache-control": "no-store", "content-length": 0 });
  res.end();
}

/** 静态件路由。**每次请求现读盘**——改文件保存即生效，不用等模块热重载 */
function staticRoute(path: string, file: string, contentType: string): PaneRoute {
  return {
    path,
    handler: (_req, res) => {
      try {
        sendStatic(res, readFileSync(file, "utf8"), contentType);
      } catch (error) {
        // 静默回空页会让人对着白屏猜，把找不到的那个路径直接摆出来
        sendText(res, 500, `读不到：${file}\n${String(error)}`);
      }
    },
  };
}
