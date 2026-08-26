/**
 * Node 半那张原生窗格清单的门禁。
 *
 * 这一半只做一件事：把六种「DSH 界面裁出来的窗格」报给 `panes` 服务。测的也就这一件——
 * 报了几种、地址怎么拼、图标是什么形状。**跟 `client-bundle.test.ts` 分开**：那份验的是
 * 浏览器半（一份手写的模块表条目），跟这份连加载方式都不是一回事。
 */

import { describe, expect, it } from "vitest";
import { apply } from "../node/plugin/index.ts";

/**
 * 跑一遍 `apply`，把报给 `panes.register` 的那几份描述符收下来。
 *
 * `inject` 的回调与 `effect` 的工厂都**真跑**：注册全挂在 effect 里，写成空壳的话这份
 * 门禁一条都验不到。
 *
 * @returns 注册进去的窗格描述符，按序
 */
function registeredKinds(): Record<string, unknown>[] {
  const kinds: Record<string, unknown>[] = [];
  const scoped = {
    effect: (factory: () => unknown): void => {
      factory();
    },
    panes: {
      register: (kind: Record<string, unknown>): (() => void) => {
        kinds.push(kind);
        return (): void => {};
      },
    },
  };
  const ctx = {
    effect: (factory: () => unknown): void => {
      factory();
    },
    inject: (_deps: readonly string[], callback: (s: unknown) => void): void => {
      callback(scoped);
    },
  };
  (apply as (c: unknown) => void)(ctx);
  return kinds;
}

describe("六种原生窗格", () => {
  it("报的就是这六种，地址由 id 现拼", () => {
    const kinds = registeredKinds();
    expect(kinds.map((one) => one["id"])).toEqual([
      "chat",
      "trajectory",
      "composer",
      "details",
      "full",
      "contract",
    ]);
    // id 与 query 是同一个值，所以只写 id、src 现拼，不给第二处走样的机会
    for (const kind of kinds) {
      expect(kind["src"]).toBe(`/?pane=${String(kind["id"])}`);
      expect(kind["group"]).toBe("native");
    }
  });

  // 标签图标以前是 emoji（💬🪐🔧…），跟宿主全线框 SVG 的气质不搭：一排标签里那几个彩色
  // 方块比文字还抢眼，而它们只是索引。全部换成宿主图标集里的名字（`{ host }`），跟着
  // currentColor 走。
  it("图标全走宿主图标集，一个 emoji 都不剩", () => {
    const kinds = registeredKinds();
    for (const kind of kinds) {
      const icon = kind["icon"];
      expect(typeof icon).toBe("object");
      const host = (icon as { host?: unknown }).host;
      expect(typeof host).toBe("string");
      // ui-primitives 再导出的那批一律 Icon 开头
      expect(String(host)).toMatch(/^Icon[A-Za-z0-9]+$/);
    }
  });

  it("panes 不在场时一个字都不做——那是局部 inject 的语义", () => {
    let touched = false;
    (apply as (c: unknown) => void)({
      effect: (): void => {
        touched = true;
      },
      // 服务缺席：回调根本不跑
      inject: (): void => {},
    });
    expect(touched).toBe(false);
  });
});
