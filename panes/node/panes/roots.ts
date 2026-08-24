/**
 * 文件类窗格的合法根集合（多根白名单）。
 *
 * 窗格工作台引入「跟随会话」之后，文件类服务（文件浏览器 / git / 星轨 / 图）的读根不再
 * 只有实例工作目录一个：会话切到哪个文件夹，服务就该看哪个文件夹。但它们的接口挂在本地
 * HTTP 上、**无鉴权**，让请求自己挑根就等于把「读任意目录」挂了出去——所以根必须过一层
 * 服务端权威白名单：**不是请求说了算，是登记过才算数**。
 *
 * 白名单的语义：
 *
 * - **只增不删**。会话还在、它的 cwd 就合法；会话归档了也不摘——保守方向，宁可多放一个
 *   旧根，也不让一个正被某会话使用的根突然失效
 * - **存 realpath 规范化后的值**。`C:\Work` 与 `c:\work`、软链指向同一处的两个名字，在
 *   白名单里是同一个根——规范化之后再比对，Windows 的大小写与软链都绕不过去
 * - **admit 要求目标真实存在**（realpath 必须成功）。会话 cwd 必然存在，这层挡的是乱写的
 *   路径，不是挡会话
 *
 * 威胁模型（如实声明）：这套机制防的是**路径穿越与误构造**——请求带 `root=C:\Windows`、
 * `root=..\..\..` 这种手工拼出来的东西，白名单直接拒绝。它**不防**本机浏览器里跑着的恶意
 * 页面：那种页面本来就能发同源请求、能 POST 自己想要的根进来——无鉴权 HTTP 架构下这一步
 * 不设防，是既有取舍，不是本模块能补的洞。
 *
 * 这一层不认识 cordis、不认识 HTTP——`plugin/index.ts` 把它组装进 `panes` 服务面，路由那边
 * 直接调，所以整块逻辑能单独测。
 */

import { realpathSync } from "node:fs";

export interface KnownRoots {
  /**
   * 登记一个根。realpath 规范化后加入集合。
   *
   * @param raw 请求里带进来的原始路径
   * @returns 规范化后的根；目录不存在 / 不是字符串时是 null（调用方据此回绝）
   */
  admit(raw: string): string | null;
  /**
   * 一个根合不合法。
   *
   * @param raw 请求里带进来的原始路径
   * @returns true 当且仅当 realpath 成功后落在集合里
   */
  isKnown(raw: string): boolean;
  /** 当前在册的根，规范化后的值 */
  list(): string[];
}

export function createKnownRoots(initial: readonly string[]): KnownRoots {
  const roots = new Set<string>();
  for (const root of initial) {
    const canon = canonRoot(root);
    if (canon !== null) roots.add(canon);
  }

  return {
    admit(raw) {
      const canon = canonRoot(raw);
      if (canon === null) return null;
      roots.add(canon);
      return canon;
    },
    isKnown(raw) {
      const canon = canonRoot(raw);
      return canon !== null && roots.has(canon);
    },
    list() {
      return [...roots];
    },
  };
}

/** realpath 规范化；空串 / 非字符串 / 目录不存在一律 null */
function canonRoot(raw: string): string | null {
  if (typeof raw !== "string" || raw === "") return null;
  try {
    return realpathSync(raw);
  } catch {
    return null;
  }
}
