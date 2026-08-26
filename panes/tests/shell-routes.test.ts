/**
 * `/panes` 与几条静态件路由的门禁。
 *
 * v2 把外壳搬进了 DSH runtime，门外那张 `shell.html` 退役——但 `/panes` 这个地址被写进
 * 过文档、贴过给人、可能还躺在谁的收藏夹里，所以它**必须还在，且必须把人送到工作台**。
 * 这条钉死那件事；顺带钉死几条不许跟着一起退役的路由（第三方静态页窗格还在 link
 * `theme.css`，v2 外壳还在动态 import `layout.js`）。
 */

import { mkdtempSync, rmSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createPaneRegistry } from "../node/panes/registry.ts";
import { createKnownRoots } from "../node/panes/roots.ts";
import { createPaneRoutes } from "../node/panes/routes.ts";

let root: string;
let routes: {
  path: string;
  handler: (req: IncomingMessage, res: ServerResponse) => void | Promise<void>;
}[];

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "panes-shell-routes-test-"));
  routes = createPaneRoutes(root, createPaneRegistry(), createKnownRoots([root]));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

/** 假应答：记下状态码与响应头，getter 现读 */
function fakeRes(): {
  res: ServerResponse;
  readonly status: number | null;
  readonly headers: Record<string, unknown>;
} {
  const captured: { status: number | null; headers: Record<string, unknown> } = {
    status: null,
    headers: {},
  };
  const res = {
    writeHead(status: number, headers: Record<string, unknown> = {}) {
      captured.status = status;
      captured.headers = headers;
    },
    end() {},
  } as unknown as ServerResponse;
  return {
    res,
    get status() {
      return captured.status;
    },
    get headers() {
      return captured.headers;
    },
  };
}

describe("/panes 老地址", () => {
  it("302 到工作台窗格模式，不再发一张外壳页面", async () => {
    const route = routes.find((one) => one.path === "/panes");
    if (route === undefined) throw new Error("routes 里没有 /panes");
    const f = fakeRes();
    await route.handler({ method: "GET", url: "/panes" } as IncomingMessage, f.res);
    expect(f.status).toBe(302);
    expect(f.headers["location"]).toBe("/?pane=workbench");
    // 301 会被浏览器长期缓存，工作台换落点时那些老浏览器就再也回不到这条路由上了
    expect(f.status).not.toBe(301);
  });
});

describe("不许跟着 shell.html 一起退役的那几条", () => {
  // theme.css：静态页形态的第三方窗格还 link 着它（CSS 变量不穿透 document 边界）
  // layout.js：v2 外壳在 runtime 里 `import("/panes/layout.js")` 动态拉它
  it.each(["/panes/theme.css", "/panes/layout.js", "/panes/kinds", "/panes/workspaces"])(
    "%s 还在",
    (path) => {
      expect(routes.some((one) => one.path === path)).toBe(true);
    },
  );
});
