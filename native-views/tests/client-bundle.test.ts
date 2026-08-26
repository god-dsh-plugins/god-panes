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

/** bundle 挂上的一个 MutationObserver：它是拿什么选项挂的，外加一个手动触发回调的把手 */
interface Observed {
  options: Record<string, unknown>;
  fire: () => void;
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
 * @param documentExtra 额外塞进假 document 的字段（覆盖同名默认值），给「要真的有几个
 *   视图页签按钮可点」的用例用——默认的假 document 查什么都是空
 * @param observed 收 bundle 挂的每一个 MutationObserver：观察选项 + 一个手动触发回调的
 *   把手，给「要验常驻盯守真的会重新点页签」的用例用
 * @returns 那份注册；bundle 没调 load 就是 null
 */
function loadBundle(
  search: string,
  runTimers = false,
  windowExtra: Record<string, unknown> = {},
  documentExtra: Record<string, unknown> = {},
  observed: Observed[] = [],
): Registration | null {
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
    ...documentExtra,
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
  // 这个替身**要跟浏览器一样挑剔**。一次真事故：observe 的选项给了 attributeFilter 却
  // 把 attributes 写成 false，Chrome 当场抛
  //   "Failed to execute 'observe' on 'MutationObserver': The options object may only set
  //    'attributeFilter' when 'attributes' is true or not present."
  // 而这发生在 apply 期——整个 client 插件不加载，那一格只剩一句 Failed to load plugins。
  // 当时的替身是个什么都不管的空壳，门禁全绿、人在浏览器里才看见。桩到哪一步就只能挡到
  // 哪一步，所以宁可把这条校验抄准。
  class FakeObserver {
    private readonly callback: () => void;
    constructor(callback: () => void) {
      this.callback = callback;
    }
    observe(_target: unknown, options: Record<string, unknown> = {}): void {
      const filtered = "attributeFilter" in options;
      const attributes = options["attributes"];
      if (filtered && attributes !== true && attributes !== undefined) {
        throw new TypeError(
          "Failed to execute 'observe' on 'MutationObserver': The options object may only " +
            "set 'attributeFilter' when 'attributes' is true or not present.",
        );
      }
      observed.push({
        options,
        fire: (): void => {
          this.callback();
        },
      });
    }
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

/** 一个会记事的假浏览器面：谁挂了监听、往外壳发了什么、localStorage 里躺着什么 */
interface Wired {
  /** 按事件名分桶的监听器，用来手动放一个 storage 事件进去 */
  listeners: Record<string, ((event: unknown) => void)[]>;
  /** `window.parent.postMessage` 收到的全部消息，按序 */
  posted: Record<string, unknown>[];
  /** 塞进 loadBundle 的 windowExtra */
  extra: Record<string, unknown>;
}

/**
 * @param store localStorage 的初始内容（只读得到，bundle 不写它）
 * @returns 记事面 + 要塞给假 window 的那几样
 */
function wiredWindow(store: Record<string, string> = {}): Wired {
  const listeners: Record<string, ((event: unknown) => void)[]> = {};
  const posted: Record<string, unknown>[] = [];
  const extra = {
    addEventListener(type: string, fn: (event: unknown) => void): void {
      const bucket = listeners[type] ?? [];
      bucket.push(fn);
      listeners[type] = bucket;
    },
    removeEventListener(type: string, fn: (event: unknown) => void): void {
      listeners[type] = (listeners[type] ?? []).filter((one) => one !== fn);
    },
    parent: {
      postMessage(message: Record<string, unknown>): void {
        posted.push(message);
      },
    },
    localStorage: {
      getItem: (key: string): string | null => store[key] ?? null,
    },
  };
  return { listeners, posted, extra };
}

/** 会记事的假 sessions 服务 */
interface SessionSpy {
  ctx: Record<string, unknown>;
  /** `sessions.open` 收到的 id，按序 */
  opened: string[];
  /** `sessions.openSubagent` 收到的地址，按序 */
  subagents: unknown[];
  /** 换掉 `list.getSnapshot()` 的返回值 */
  snapshot: { value: Record<string, unknown> };
  /** 触发一次 `list.subscribe` 的回调（模拟会话列表变动） */
  notify: () => void;
}

/**
 * `ctx.effect` 在这里是**真跑**的（调一次工厂）——跟随会话那条监听就挂在 effect 里，
 * 不跑就什么都测不到。
 *
 * @param initial 列表快照的初始值
 * @returns 假 ctx 与它记下的账
 */
function sessionCtx(initial: Record<string, unknown>): SessionSpy {
  const opened: string[] = [];
  const subagents: unknown[] = [];
  const subs: (() => void)[] = [];
  const snapshot = { value: initial };
  const ctx = {
    slots: {
      inject: (_name: string, factory: () => unknown[]): void => {
        factory();
      },
      register: (): (() => void) => (): void => {},
    },
    sessions: {
      list: {
        getSnapshot: (): Record<string, unknown> => snapshot.value,
        subscribe: (fn: () => void): (() => void) => {
          subs.push(fn);
          return (): void => {};
        },
      },
      open: (id: string): void => {
        opened.push(id);
      },
      openSubagent: (address: unknown): void => {
        subagents.push(address);
      },
    },
    layout: { openDetails: (): void => {} },
    effect: (fn: () => unknown): void => {
      fn();
    },
  };
  return {
    ctx,
    opened,
    subagents,
    snapshot,
    notify: (): void => {
      for (const fn of subs) fn();
    },
  };
}

/** 宿主持久化「当前会话选择」的那把钥匙，同源 iframe 共享 */
const SELECTION_KEY = "dsh.sessions.current";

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

  /**
   * 一个够 apply 用的假客户端 ctx。
   *
   * `effect` **要真的调那个工厂**：宿主的 ctx.effect 就是当场跑一遍、把返回的注销函数
   * 收起来。写成空壳的话，凡是挂在 effect 里的东西（监听器、MutationObserver）在测试里
   * 一行都不执行——那次 observe 选项非法的事故正是这么漏过门禁的。
   */
  const fakeCtx = (): Record<string, unknown> => ({
    slots: { inject: (): void => {}, register: (): void => {} },
    sessions: {
      list: {
        getSnapshot: () => ({ byId: {}, ids: [], current: null }),
        subscribe: () => (): void => {},
      },
      open: (): void => {},
      openSubagent: (): void => {},
    },
    layout: { openDetails: (): void => {} },
    effect: (factory: () => unknown): void => {
      factory();
    },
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

  it("没有 ?pane= 参数时只挂模式切换那一枚——不裁任何东西、不碰 sessions/layout/effect", () => {
    const registered = loadBundle("");
    const exports = registered?.factory(fakeHostRequire) ?? {};
    const apply = exports["apply"] as (ctx: unknown) => void;
    let injectedSlotName: unknown = null;
    const registeredIds: unknown[] = [];
    let layoutTouched = false;
    let sessionsTouched = false;
    let effectTouched = false;
    const ctx = {
      slots: {
        inject: (name: string, factory: () => unknown[]): void => {
          injectedSlotName = name;
          factory(); // 触发工厂函数，确认里面的 register 调用不抛
        },
        register: (spec: { id?: unknown }): (() => void) => {
          registeredIds.push(spec.id);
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
    // 普通界面只挂模式切换那一枚。「＋ 打开其他服务」是工作台侧栏格专属——普通界面
    // 走的是「对话 / 轨迹」旁那排原生视图页签，不需要再开一个弹窗选一次
    expect(injectedSlotName).toBe("sidebar.footer.action");
    expect(registeredIds).toEqual(["panes-mode"]);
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

  // ── 跟随会话 ────────────────────────────────────────────────────
  // 工作台左边那格点了别的会话，对话 / 轨迹 / 输入框几格得跟着切。走的是宿主持久化
  // 选择那把钥匙（同源 iframe 共享 localStorage，别的 window 写它就来 storage 事件），
  // 不是外壳转播——外壳那条载的是 cwd，喂的是第三方窗格。

  it("原生格跟着 storage 事件切会话", () => {
    const wired = wiredWindow({ [SELECTION_KEY]: JSON.stringify({ sessionId: "s1" }) });
    const registered = loadBundle("?pane=chat", false, wired.extra);
    const exports = registered?.factory(fakeHostRequire) ?? {};
    const spy = sessionCtx({
      ids: ["s1", "s2"],
      byId: { s1: { blank: false }, s2: { blank: false } },
      current: "s1",
      phase: "ready",
    });
    (exports["apply"] as (ctx: unknown) => void)(spy.ctx);

    const onStorage = wired.listeners["storage"] ?? [];
    expect(onStorage.length).toBe(1);
    // 持久化里 s1 可用，installSkipHero 让位、一个 open 都不该发
    expect(spy.opened).toEqual([]);

    onStorage[0]?.({ key: SELECTION_KEY, newValue: JSON.stringify({ sessionId: "s2" }) });
    expect(spy.opened).toEqual(["s2"]);

    // 别的键、解析不出来的值、不在列表里的 id——一律静默跳过，不是错
    onStorage[0]?.({ key: "别的键", newValue: JSON.stringify({ sessionId: "s1" }) });
    onStorage[0]?.({ key: SELECTION_KEY, newValue: "{ 不是 JSON" });
    onStorage[0]?.({ key: SELECTION_KEY, newValue: JSON.stringify({ sessionId: "查无此会话" }) });
    expect(spy.opened).toEqual(["s2"]);
  });

  it("带 subagentAddress 的选择走 openSubagent——子会话 id 用 open 打不开那个视图", () => {
    const wired = wiredWindow();
    const registered = loadBundle("?pane=trajectory", false, wired.extra);
    const exports = registered?.factory(fakeHostRequire) ?? {};
    const spy = sessionCtx({ ids: [], byId: {}, current: null, phase: "ready" });
    (exports["apply"] as (ctx: unknown) => void)(spy.ctx);

    const address = { parentSessionId: "p1", childSessionId: "c1", mode: "continuable" };
    wired.listeners["storage"]?.[0]?.({
      key: SELECTION_KEY,
      newValue: JSON.stringify({ sessionId: "c1", subagentAddress: address }),
    });
    expect(spy.subagents).toEqual([address]);
    // 子会话大多不在自己的 byId 里，走 open 那条只会静默跳过——这里钉死它没被调
    expect(spy.opened).toEqual([]);
  });

  it("storage 报的就是当前那个会话时不重复 open", () => {
    const wired = wiredWindow();
    const registered = loadBundle("?pane=chat", false, wired.extra);
    const exports = registered?.factory(fakeHostRequire) ?? {};
    const spy = sessionCtx({
      ids: ["s1"],
      byId: { s1: { blank: false } },
      current: "s1",
      phase: "ready",
    });
    (exports["apply"] as (ctx: unknown) => void)(spy.ctx);
    // 持久化是空的、当前会话非空白 —— installSkipHero 认这一条，也不 open
    expect(spy.opened).toEqual([]);

    wired.listeners["storage"]?.[0]?.({
      key: SELECTION_KEY,
      newValue: JSON.stringify({ sessionId: "s1" }),
    });
    expect(spy.opened).toEqual([]);
  });

  // 上报当前会话挂的是 sessions.list.subscribe，那个列表任何一点动静都通知（标题变了、
  // 某个会话在跑…）。不去重的话十几秒能发出二十几条一模一样的消息，外壳每条都要 POST
  // 一次白名单再广播一轮。
  it("会话列表格上报当前会话要去重：sessionId + cwd 没变就不再发", () => {
    const wired = wiredWindow();
    const registered = loadBundle("?pane=sidebar", false, wired.extra);
    const exports = registered?.factory(fakeHostRequire) ?? {};
    const spy = sessionCtx({
      ids: ["s1"],
      byId: { s1: { blank: false, cwd: "D:\\work", displayTitle: "甲" } },
      current: "s1",
      phase: "ready",
    });
    (exports["apply"] as (ctx: unknown) => void)(spy.ctx);
    const current = (): Record<string, unknown>[] =>
      wired.posted.filter((one) => one["type"] === "panes:current-session");
    expect(current().length).toBe(1);

    // 列表动了十次，值一个没变——一条都不该再发
    for (let i = 0; i < 10; i += 1) spy.notify();
    expect(current().length).toBe(1);

    // 真换了会话才再发一条
    spy.snapshot.value = {
      ids: ["s1", "s2"],
      byId: {
        s1: { blank: false, cwd: "D:\\work", displayTitle: "甲" },
        s2: { blank: false, cwd: "D:\\other", displayTitle: "乙" },
      },
      current: "s2",
      phase: "ready",
    };
    spy.notify();
    expect(current().length).toBe(2);
    expect(current()[1]?.["cwd"]).toBe("D:\\other");
  });

  // 工作台侧栏那格是「＋」唯一的宿主，而它点下去只发一条消息：弹窗归外壳画。本地再
  // 开一份就是在窄 iframe 里叠出第二个模态，遮罩被边界裁着点不到，只能刷新那一格才关
  // 得掉——所以这里连 useState 的 setter 被调用都要钉死为零次。
  it("工作台侧栏底栏两枚都在，点「＋」只发消息给外壳、不在 iframe 里自己开模态", () => {
    const wired = wiredWindow();
    const registered = loadBundle("?pane=sidebar", false, wired.extra);
    interface El {
      type: unknown;
      props: Record<string, unknown>;
      children: unknown[];
    }
    const setCalls: unknown[] = [];
    const hostRequire = (name: string): unknown => {
      if (name !== "react") throw new Error(`bundle 问宿主要了没桩过的模块：${name}`);
      return {
        createElement: (type: unknown, props: Record<string, unknown>, ...children: unknown[]): El => ({
          type,
          props,
          children,
        }),
        useState: (initial: unknown) => [
          initial,
          (next: unknown): void => {
            setCalls.push(next);
          },
        ],
        useEffect: (): void => {},
      };
    };
    const exports = registered?.factory(hostRequire) ?? {};
    const ids: unknown[] = [];
    const comps: ((props: { wide?: boolean }) => El)[] = [];
    const spy = sessionCtx({
      ids: ["s1"],
      byId: { s1: { blank: false, cwd: "D:\\work" } },
      current: "s1",
      phase: "ready",
    });
    const ctx = {
      ...spy.ctx,
      slots: {
        inject: (_name: string, factory: () => unknown[]): void => {
          factory();
        },
        register: (
          spec: { id?: unknown },
          comp: (props: { wide?: boolean }) => El,
        ): (() => void) => {
          ids.push(spec.id);
          comps.push(comp);
          return (): void => {};
        },
      },
    };
    (exports["apply"] as (c: unknown) => void)(ctx);

    // 工作台侧栏格两枚都在（普通界面只有前一枚，见上面那条用例）
    expect(ids).toEqual(["panes-mode", "panes-add"]);
    // ＋ 现在直接就是那颗按钮，没有外层包装 div（页内弹窗那套全删了）
    const button = comps[1]?.({});
    expect(button?.type).toBe("button");
    const onClick = button?.props["onClick"] as ((event: unknown) => void) | undefined;
    expect(typeof onClick).toBe("function");

    onClick?.(null);
    const modalCalls = wired.posted.filter((one) => one["type"] === "panes:kinds-modal");
    expect(modalCalls.length).toBe(1);
    // 关键：一个本地状态都没置起来（这颗按钮现在压根没有 useState）
    expect(setCalls).toEqual([]);
  });

  // DSH 设置面板是 fixed 铺满 + 800px 居中卡片，渲染在侧栏格自己那个 document 里；
  // 280px 宽的 iframe 里 100vw 就是 280，卡片被 max-width: calc(100vw - 48px) 压成
  // 232px、整张面板挤成一条。修法在外壳那边（把这一格临时铺满窗口），这一侧只报状态。
  it("侧栏格弹了模态就喊外壳铺满，收了再喊收回，状态不翻转不重发", () => {
    const wired = wiredWindow();
    const box = { present: false };
    const observed: Observed[] = [];
    const registered = loadBundle(
      "?pane=sidebar",
      false,
      wired.extra,
      {
        // 只有模态那条选择器给东西，其余一律 null——侧栏折叠那条盯守因此早早返回，
        // 不会跟这条用例抢戏
        querySelector: (selector: string): unknown =>
          selector === '[role="dialog"][aria-modal="true"]' && box.present ? { tag: "div" } : null,
      },
      observed,
    );
    const exports = registered?.factory(fakeHostRequire) ?? {};
    const spy = sessionCtx({ ids: [], byId: {}, current: null, phase: "ready" });
    (exports["apply"] as (ctx: unknown) => void)(spy.ctx);
    const modals = (): Record<string, unknown>[] =>
      wired.posted.filter((one) => one["type"] === "panes:modal");

    // 起手没有模态：一条都不发（别拿一句 open:false 去打扰外壳）
    expect(modals()).toEqual([]);
    // 模态是整棵子树进出，childList 就够——不必收 attributes
    const watch = observed.at(-1);
    expect(watch?.options).toEqual({ subtree: true, childList: true });

    box.present = true;
    watch?.fire();
    expect(modals()).toEqual([{ type: "panes:modal", open: true }]);

    // DOM 又动了两次但模态还在——不重发
    watch?.fire();
    watch?.fire();
    expect(modals().length).toBe(1);

    box.present = false;
    watch?.fire();
    expect(modals().length).toBe(2);
    expect(modals()[1]?.["open"]).toBe(false);
  });

  // 视图选择是**按会话存的**（ui-conversation 那个 session scope 的 chat store 里一个
  // view 字段）。启动时选一次只管住当时连上的那个会话——实测从 A3 切到 A1 后轨迹格
  // 显示的是对话内容，切回 A3 又是轨迹。所以那一格挂个常驻的盯守：页签一旦不是选中态
  // 就点回来。判据只看 DOM，不看会话列表——「current 与 DOM 谁先变」那个时序猜不得。
  it("视图格常驻守住自己的页签：回落成对话就点回来", () => {
    interface FakeTab {
      className: string;
      click: () => void;
    }
    const clicks: number[] = [];
    const tab0: FakeTab = {
      className: "",
      click: (): void => {
        clicks.push(0);
      },
    };
    const tab1: FakeTab = {
      className: "",
      click: (): void => {
        clicks.push(1);
      },
    };
    const wired = wiredWindow();
    const observed: Observed[] = [];
    const registered = loadBundle(
      "?pane=trajectory",
      false,
      wired.extra,
      {
        querySelectorAll: (selector: string): FakeTab[] =>
          selector === 'div[class*="_tabs"] > button' ? [tab0, tab1] : [],
      },
      observed,
    );
    const exports = registered?.factory(fakeHostRequire) ?? {};
    const spy = sessionCtx({
      ids: ["s1"],
      byId: { s1: { blank: false } },
      current: "s1",
      phase: "ready",
    });
    (exports["apply"] as (ctx: unknown) => void)(spy.ctx);
    // 启动那一次：轨迹格点 1 号页签（页签当场就在，走的是同步那条，不挂 observer）
    expect(clicks).toEqual([1]);
    tab1.className = "uV2eYG_tabActive"; // 宿主把它标成选中态

    // 常驻盯守挂上了，而且**必须**是「连 class 变动一起收」那套选项：换会话时页签按钮
    // 不增不减，变的只是谁挂着 tabActive，只盯 childList 根本通知不到
    const watch = observed.at(-1);
    expect(watch?.options).toEqual({
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["class"],
    });

    // DOM 动了但页签还是选中态——不该再点
    watch?.fire();
    expect(clicks).toEqual([1]);

    // 换到一个没选过轨迹的会话：宿主把视图回落成对话，这一格得把页签点回来
    tab1.className = "";
    watch?.fire();
    expect(clicks).toEqual([1, 1]);
  });
});
