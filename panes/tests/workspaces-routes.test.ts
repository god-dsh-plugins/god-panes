/**
 * `/panes/workspaces`（文件类窗格合法根集合的登记与查询）的门禁。
 *
 * 这是「跟随会话」的服务端入口：外壳收到会话列表格上报后 POST 登记 cwd，文件类窗格的
 * Node 路由用 `isKnownRoot` 查。登记与查询都在这一个端点收口，契约钉在这里。
 */

import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createPaneRegistry } from "../node/panes/registry.ts";
import { createKnownRoots } from "../node/panes/roots.ts";
import { createPaneRoutes } from "../node/panes/routes.ts";

let root: string;
let route: {
  path: string;
  handler: (req: IncomingMessage, res: ServerResponse) => void | Promise<void>;
};

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "panes-workspaces-test-"));
  const routes = createPaneRoutes(
    root, // staticDir：这条测试只摸 /panes/workspaces，静态件不碰
    createPaneRegistry(),
    createKnownRoots([root]),
  );
  const found = routes.find((r) => r.path === "/panes/workspaces");
  if (found === undefined) throw new Error("routes 里没有 /panes/workspaces");
  route = found;
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

/** 假请求：body 作为 async iterable 流出，跟 node:http 的 IncomingMessage 同形 */
function fakeReq(method: string, url: string, body?: string): IncomingMessage {
  const chunks: Buffer[] = body === undefined ? [] : [Buffer.from(body)];
  return {
    method,
    url,
    [Symbol.asyncIterator]: async function* () {
      for (const chunk of chunks) yield chunk;
    },
  } as unknown as IncomingMessage;
}

/** 假应答：writeHead / end 写进 captured，getter 现读——解构拿不到响应后的值 */
function fakeRes(): {
  res: ServerResponse;
  readonly status: number | null;
  readonly body: unknown;
} {
  const captured: { status: number | null; body: unknown } = { status: null, body: null };
  const res = {
    writeHead(status: number) {
      captured.status = status;
    },
    end(text: string) {
      captured.body = JSON.parse(text);
    },
  } as unknown as ServerResponse;
  return {
    res,
    get status() {
      return captured.status;
    },
    get body() {
      return captured.body;
    },
  };
}

describe("POST 登记", () => {
  it("登记一个存在的目录 → admitted 里带回规范化值，之后 isKnown 通过", async () => {
    const child = join(root, "child");
    mkdirSync(child);
    const f = fakeRes();
    await route.handler(fakeReq("POST", "/panes/workspaces", JSON.stringify({ root: child })), f.res);
    expect(f.status).toBe(200);
    expect((f.body as { admitted: string[] }).admitted).toEqual([child]);
    expect((f.body as { rejected: string[] }).rejected).toEqual([]);
  });

  it("登记不存在的目录 → rejected 原样退回，不进白名单", async () => {
    const missing = join(root, "missing");
    const f = fakeRes();
    await route.handler(fakeReq("POST", "/panes/workspaces", JSON.stringify({ root: missing })), f.res);
    expect(f.status).toBe(200);
    expect((f.body as { admitted: string[] }).admitted).toEqual([]);
    expect((f.body as { rejected: string[] }).rejected).toEqual([missing]);
  });

  it("支持一次登记多个根（roots 数组）", async () => {
    const a = join(root, "a");
    const b = join(root, "b");
    mkdirSync(a);
    mkdirSync(b);
    const f = fakeRes();
    await route.handler(
      fakeReq("POST", "/panes/workspaces", JSON.stringify({ roots: [a, b] })),
      f.res,
    );
    expect(f.status).toBe(200);
    expect((f.body as { admitted: string[] }).admitted.sort()).toEqual([a, b].sort());
  });

  it("请求体不是合法 JSON → 400", async () => {
    const f = fakeRes();
    await route.handler(fakeReq("POST", "/panes/workspaces", "not json"), f.res);
    expect(f.status).toBe(400);
  });

  it("请求体缺 root/roots → 400，指名道姓说缺什么", async () => {
    const f = fakeRes();
    await route.handler(fakeReq("POST", "/panes/workspaces", JSON.stringify({})), f.res);
    expect(f.status).toBe(400);
    expect((f.body as { error: string }).error).toMatch(/root/);
  });
});

describe("GET 查询", () => {
  it("初始集合只含构造时的根（实例 cwd）", async () => {
    const f = fakeRes();
    await route.handler(fakeReq("GET", "/panes/workspaces"), f.res);
    expect(f.status).toBe(200);
    expect((f.body as { roots: string[] }).roots).toEqual([root]);
  });

  it("POST 登记过的根出现在随后的 GET 里", async () => {
    const child = join(root, "child");
    mkdirSync(child);
    const post = fakeRes();
    await route.handler(
      fakeReq("POST", "/panes/workspaces", JSON.stringify({ root: child })),
      post.res,
    );
    expect(post.status).toBe(200);
    const get = fakeRes();
    await route.handler(fakeReq("GET", "/panes/workspaces"), get.res);
    expect(get.status).toBe(200);
    expect((get.body as { roots: string[] }).roots.sort()).toEqual([root, child].sort());
  });
});
