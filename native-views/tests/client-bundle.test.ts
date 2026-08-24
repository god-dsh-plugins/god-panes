/**
 * client bundle 的可加载性门禁。
 *
 * 这个文件是被一次真事故逼出来的：CSS 注释里写了一对反引号，而那整段 CSS 是模板字符串
 * ——字符串当场被截断，后半截变成裸标识符，bundle 解析失败。表现是浏览器里一句
 * "failed to import loader entry … loaded without register"，而 `node --check` 照样绿。
 *
 * 所以这里不查风格、不查逻辑，只回答一个问题：**把这份 bundle 丢进浏览器，它能不能把
 * 自己注册进模块表**。顶层跑通、factory 跑通、每种窗格类型都 apply 一遍——凡是能让
 * ModuleLoader 收不到注册的错，都该在这里当场炸出来。
 */

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const CLIENT_PATH = join(dirname(fileURLToPath(import.meta.url)), "..", "node", "client.js");

/** ModuleLoader 收到的那份注册。`factory` 是懒的——`load` 只登记，不执行。 */
interface Registration {
  id: string;
  factory: (hostRequire: (name: string) => unknown) => Record<string, unknown>;
}

/**
 * 一个够 bundle 用的假元素。
 *
 * 刻意不做成通用的 DOM 模拟——只补 bundle 真正会调的那几个方法。没桩到的会以
 * TypeError 失败，那正是「这段代码在浏览器里会炸」的信号，不该被一个万能 Proxy 吞掉。
 */
function makeElement(): Record<string, unknown> {
  const kids: unknown[] = [];
  const el: Record<string, unknown> = {
    className: "",
    textContent: "",
    style: {},
    title: "",
    children: kids,
    appendChild(child: unknown): unknown {
      kids.push(child);
      return child;
    },
    append(...items: unknown[]): void {
      kids.push(...items);
    },
    replaceChildren(...items: unknown[]): void {
      kids.length = 0;
      kids.push(...items);
    },
    addEventListener(): void {},
    remove(): void {},
  };
  return el;
}

/**
 * 造一个刚好够 client.js 跑起来的假浏览器。
 *
 * 刻意做得很薄：真出现没桩到的 API，测试会以 TypeError 失败——那正是「这份 bundle 在
 * 浏览器里会炸」的信号，不该被一个万能 Proxy 吞掉。
 *
 * @param search `window.location.search`，决定这一格是什么窗格
 * @param runTimers true 时让 setTimeout 的回调同步跑掉，用来验延迟渲染的那段
 * @param windowExtra 额外塞进假 window 的字段（覆盖同名默认值），给「要真的点一下
 *   launcher 按钮」的用例用——默认的假 window 没有 matchMedia / open / location.href
 * @returns 那份注册；bundle 没调 load 就是 null
 */
function loadBundle(search: string, runTimers = false, windowExtra: Record<string, unknown> = {}): Registration | null {
  const code = readFileSync(CLIENT_PATH, "utf8");
  let registered: Registration | null = null;

  const fakeWindow = {
    __ModuleLoader__: {
      load(entry: Registration): void {
        registered = entry;
      },
    },
    location: { search },
    origin: "http://127.0.0.1:0",
    parent: { postMessage(): void {} },
    addEventListener(): void {},
    // runTimers 时立刻执行：契约自检的报告是延迟画的，不放行就永远测不到那段渲染
    setTimeout(fn: () => void): number {
      if (runTimers) fn();
      return 0;
    },
    setInterval(): number {
      return 0;
    },
    getComputedStyle: () => ({ getPropertyValue: () => "16px" }),
    HTMLTextAreaElement: { prototype: {} },
    ...windowExtra,
  };
  const fakeDocument = {
    createElement: () => makeElement(),
    head: { appendChild(): void {} },
    body: makeElement(),
    querySelector: () => null,
    querySelectorAll: () => [],
  };

  // 用 Function 而不是 import：这份文件不是 ESM，浏览器就是当普通脚本吃的，测试得用
  // 同一种吃法，不然测的不是同一件事——尤其是「模板字符串被截断」这类错，import 那条路
  // 根本走不到。代码来自本仓自己的源文件、不是外部输入，这里的 eval 风险为零。
  // oxlint-disable-next-line typescript/no-implied-eval -- 见上：这正是本测试要复刻的浏览器加载方式
  const run = new Function("window", "document", "MutationObserver", code) as (
    w: unknown,
    d: unknown,
    m: unknown,
  ) => void;
  class FakeObserver {
    observe(): void {}
    disconnect(): void {}
  }
  run(fakeWindow, fakeDocument, FakeObserver);
  return registered;
}

/** 一个只认 react 的假模块表——宿主传进 factory 的就是这种东西，不是 Node 的 require。 */
function fakeHostRequire(name: string): unknown {
  if (name !== "react") throw new Error(`bundle 问宿主要了没桩过的模块：${name}`);
  return {
    createElement: () => ({}),
    useState: (initial: unknown) => [initial, (): void => {}],
    useEffect: (): void => {},
  };
}

describe("client bundle", () => {
  it("顶层执行完必须把自己注册进模块表", () => {
    const registered = loadBundle("");
    expect(registered).not.toBeNull();
    expect(registered?.id).toBe("god-pane-native-views");
  });

  it("factory 跑得通，并按客户端 cordis 的要求列全要碰的服务", () => {
    const registered = loadBundle("");
    const exports = registered?.factory(fakeHostRequire) ?? {};
    // 未声明的服务在客户端 cordis 是抛错、不是给 undefined，所以这张表少一个就崩一格
    expect(exports["inject"]).toEqual(["slots", "sessions", "layout"]);
    expect(typeof exports["apply"]).toBe("function");
  });

  /** 一个够 apply 用的假客户端 ctx */
  const fakeCtx = (): Record<string, unknown> => ({
    slots: { inject: (): void => {}, register: (): void => {} },
    sessions: {
      list: {
        getSnapshot: () => ({ byId: {}, ids: [], current: null }),
        subscribe: () => (): void => {},
      },
      open: (): void => {},
    },
    layout: { openDetails: (): void => {} },
    effect: (): void => {},
  });

  // 每种类型都要 apply 一遍：paneModeCss 是模板字符串拼出来的，只有真跑到才暴露截断
  it.each([
    "chat",
    "trajectory",
    "composer",
    "details",
    "sidebar",
    "full",
    "contract",
    "不认识的类型",
  ])("?pane=%s 能 apply 而不抛", (kind) => {
    const registered = loadBundle(`?pane=${kind}`);
    const exports = registered?.factory(fakeHostRequire) ?? {};
    const apply = exports["apply"] as (ctx: unknown) => void;
    expect(() => {
      apply(fakeCtx());
    }).not.toThrow();
  });

  // 自检报告是延迟画的，放行定时器才跑得到那段。它是「升级后用来发现界面变了」的工具，
  // 自己先坏掉最讽刺——所以这条单独钉一个用例。
  it("?pane=contract 的自检报告画得出来", () => {
    const registered = loadBundle("?pane=contract", true);
    const exports = registered?.factory(fakeHostRequire) ?? {};
    const apply = exports["apply"] as (ctx: unknown) => void;
    expect(() => {
      apply(fakeCtx());
    }).not.toThrow();
  });

  it("没有 ?pane= 参数时只挂 launcher 按钮——不裁任何东西、不碰 sessions/layout/effect", () => {
    const registered = loadBundle("");
    const exports = registered?.factory(fakeHostRequire) ?? {};
    const apply = exports["apply"] as (ctx: unknown) => void;
    let injectedSlotName: unknown = null;
    let registeredCount = 0;
    let layoutTouched = false;
    let sessionsTouched = false;
    let effectTouched = false;
    const ctx = {
      slots: {
        inject: (name: string, factory: () => unknown[]): void => {
          injectedSlotName = name;
          factory(); // 触发工厂函数，确认里面的 register 调用不抛
        },
        register: (): (() => void) => {
          registeredCount += 1;
          return (): void => {};
        },
      },
      sessions: {
        list: {
          getSnapshot: (): unknown => {
            sessionsTouched = true;
            return { byId: {}, ids: [], current: null };
          },
          subscribe: (): (() => void) => {
            sessionsTouched = true;
            return (): void => {};
          },
        },
        open: (): void => {
          sessionsTouched = true;
        },
      },
      layout: {
        openDetails: (): void => {
          layoutTouched = true;
        },
      },
      effect: (): void => {
        effectTouched = true;
      },
    };
    apply(ctx);
    // 挂了底栏：模式切换 + ＋ 两个入口，占的还是同一个 list 座
    expect(injectedSlotName).toBe("sidebar.footer.action");
    expect(registeredCount).toBe(2);
    // 没走任何裁剪逻辑——那是窗格模式才做的事，裸页面不该碰
    expect(layoutTouched).toBe(false);
    expect(sessionsTouched).toBe(false);
    expect(effectTouched).toBe(false);
  });

  // 模式切换按钮（裸页面底栏第一枚）的点击要真的点一下才测得到：onClick 藏在 React 元素里，
  // 默认那个假 createElement 把 props 丢了，拿不到。这里换一个会收 props 的假 React，把
  // 注册进去的第一个组件渲染出来、掏出 onClick，点一下验它走的是「原地切到 /panes」。
  //
  // 这是 0.2.1 修的那个 bug 的延续：原来「普通标签页新开标签、独立窗口原地打开」两条路由，
  // 现在统一成模式切换——原地把当前页换成 /panes，不再开第二个窗口。会话在服务端、不随页
  // 面走，原地切换没有丢现场的问题。
  it("模式切换点击原地切到 /panes，不再新开窗口", () => {
    const openCalls: string[][] = [];
    const location = { search: "", href: "http://127.0.0.1:0/" };
    const registered = loadBundle("", false, {
      open: (url: string, target: string) => {
        openCalls.push([url, target]);
      },
      location,
    });
    const hostRequire = (name: string): unknown => {
      if (name !== "react") throw new Error(`bundle 问宿主要了没桩过的模块：${name}`);
      return {
        createElement: (type: unknown, props: Record<string, unknown>) => ({ type, props }),
        useState: (initial: unknown) => [initial, (): void => {}],
        useEffect: (): void => {},
      };
    };
    const exports = registered?.factory(hostRequire) ?? {};
    type ModeComponent = (args: { wide?: boolean }) => { props: { onClick?: () => void } };
    // 用盒子对象装渲染结果，不走 let 变量：TS 对「闭包里赋值 + 外面读」的 let 变量
    // 会把控制流收窄成 never，盒子属性的类型则永远是声明的那份
    const box: { rendered: { props: { onClick?: () => void } } | null } = { rendered: null };
    const ctx = {
      slots: {
        inject: (_name: string, factory: () => unknown[]): void => {
          factory();
        },
        register: (_spec: unknown, comp: ModeComponent): (() => void) => {
          // 就在注册回调里把第一个组件渲染出来：这里 comp 一定非空，不用拿 null 联合
          // 类型绕来绕去（第一个注册的是模式切换）
          if (box.rendered === null) box.rendered = comp({});
          return (): void => {};
        },
      },
      sessions: {
        list: {
          getSnapshot: (): unknown => ({ byId: {}, ids: [], current: null }),
          subscribe: (): (() => void) => (): void => {},
        },
        open: (): void => {},
      },
      layout: { openDetails: (): void => {} },
      effect: (): void => {},
    };
    (exports["apply"] as (ctx: unknown) => void)(ctx);
    const onClick = box.rendered?.props.onClick;
    expect(typeof onClick).toBe("function");

    // 模式切换：原地把当前页换成 /panes，不开新窗口
    onClick?.();
    expect(openCalls).toEqual([]);
    expect(location.href).toBe("/panes");
  });
});
