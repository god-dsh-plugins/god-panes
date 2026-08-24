/**
 * 几个自制窗格共用的应答助手。
 *
 * 每条路由都要写一遍「算 content-length、拼 header、end」，抄三遍就会有一处漏掉
 * charset 或者忘了 no-store。集中一处，各路由只管算出要回什么。
 *
 * 一律 no-store：这些接口回的是磁盘和 git 的此刻状态，缓存住等于给人看假象。页面本身
 * 也一样——改完 HTML 保存即生效，是这套东西开发起来顺手的前提。
 */

import type { IncomingMessage, ServerResponse } from "node:http";

/** JSON 应答。payload 里的 undefined 字段会被 JSON.stringify 丢掉，别用它表示「无」 */
export function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  const text = JSON.stringify(payload);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "content-length": Buffer.byteLength(text),
  });
  res.end(text);
}

/** 纯文本应答，出错时把原因摆出来用 */
export function sendText(res: ServerResponse, status: number, text: string): void {
  res.writeHead(status, {
    "content-type": "text/plain; charset=utf-8",
    "cache-control": "no-store",
    "content-length": Buffer.byteLength(text),
  });
  res.end(text);
}

/** 静态件应答（HTML / CSS）。内容由调用方现读盘，读不到的处置也归调用方 */
export function sendStatic(res: ServerResponse, body: string, contentType: string): void {
  res.writeHead(200, {
    "content-type": `${contentType}; charset=utf-8`,
    "cache-control": "no-store",
    "content-length": Buffer.byteLength(body),
  });
  res.end(body);
}

/**
 * 从请求 URL 里取一个查询参数。
 *
 * `req.url` 只有路径和查询串、没有主机名，而 URL 构造函数要求绝对地址——base 随便给
 * 一个合法的就行，反正只取 searchParams。
 *
 * @param rawUrl `req.url`
 * @param key 参数名
 * @returns 参数值；缺席时是空串，省得每个调用点各写各的兜底
 */
export function query(rawUrl: string | undefined, key: string): string {
  if (rawUrl === undefined) return "";
  try {
    return new URL(rawUrl, "http://127.0.0.1").searchParams.get(key) ?? "";
  } catch {
    return "";
  }
}

/** 读请求体最多这么多字节——`/panes/workspaces` 的登记体很小，超了就是有人乱发 */
const MAX_BODY_BYTES = 64 * 1024;

/**
 * 读完整请求体并按 JSON 解析。
 *
 * @param req 要读的请求
 * @returns 解析后的值（未知形状，调用方自己收窄）
 * @throws 体太大、流读失败、JSON 解析失败时抛 Error（调用方回 400）
 */
export async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    // 流的 asyncIterator 类型是 any，这里显式钉成 Buffer——length 与 push 才有类型
    const piece = chunk as Buffer;
    total += piece.length;
    if (total > MAX_BODY_BYTES) throw new Error("请求体过大");
    chunks.push(piece);
  }
  const text = Buffer.concat(chunks).toString("utf8");
  if (text.trim() === "") throw new Error("请求体是空的");
  try {
    return JSON.parse(text);
  } catch {
    throw new Error("请求体不是合法 JSON");
  }
}
