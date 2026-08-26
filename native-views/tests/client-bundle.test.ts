/**
 * client bundle 的可加载性 + 工作台那几段纯逻辑的门禁。
 *
 * 这个文件最早是被一次真事故逼出来的：CSS 注释里写了一对反引号，而那整段 CSS 是模板
 * 字符串——字符串当场被截断，后半截变成裸标识符，bundle 解析失败。表现是浏览器里一句
 * "failed to import loader entry … loaded without register"，而 `node --check` 照样绿。
 *
 * 所以头几条不查风格、不查逻辑，只回答一个问题：**把这份 bundle 丢进浏览器，它能不能把
 * 自己注册进模块表**。顶层跑通、factory 跑通、每种窗格类型都 apply 一遍。
 *
 * v2 之后又多了一摊：外壳搬进了 runtime，工作台的合并 / 转播 / 排序几段纯逻辑挂在
 * `window.__godPanesWorkbench` 上（见 client.js 末尾那段注释），下半篇测的就是它们。
 *
 * 替身**跟浏览器一样挑剔**：没桩到的 API 以 TypeError 失败，那正是「这段代码在浏览器里
 * 会炸」的信号，不该被一个万能 Proxy 吞掉。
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

/** bundle 挂在假 window 上的那个调试出口，也是这份门禁摸纯函数的唯一入口 */
interface WorkbenchInternals {
  mergeKinds: (
    srcKinds: unknown,
    views: unknown[],
  ) => {
    id: string;
    label: string;
    /** 三种形状之一，或者 null——**不收窄成字符串**，见 normalizeIcon */
    icon: unknown;
    description: string;
    group: string;
    src: string | null;
    component: unknown;
  }[];
  createWorkspaceSync: (options: {
    admit: (cwd: string) => void;
    targets: () => { postMessage: (message: unknown, origin: string) => void }[];
  }) => {
    set: (workspace: unknown) => boolean;
    refill: (win: unknown) => boolean;
    current: () => unknown;
  };
  greetFrame: (win: unknown) => void;
  workbenchBus: {
    emit: (topic: string) => void;
    subscribe: (fn: (topic: string) => void) => () => void;
  };
  OPEN_PICKER: string;
  createViewHub: () => {
    attach: (service: unknown) => () => void;
    list: () => unknown[];
    subscribe: (fn: () => void) => () => void;
  };
  routeSessionTitle: (
    event: unknown,
    frames: Map<string, unknown>,
    board: { set: (tabId: string, text: unknown) => void },
    origin: string,
  ) => string | null;
  createTitleBoard: (onChange: () => void) => {
    sink: (tabId: string) => (text: unknown) => void;
    set: (tabId: string, text: unknown) => void;
    get: (tabId: string) => string;
    drop: (tabId: string) => void;
  };
  PaneTab: (props: Record<string, unknown>) => {
    type: unknown;
    props: Record<string, unknown>;
    children: unknown[];
  };
  ghostStyle: (
    point: { x?: number; y?: number } | null,
    stageRect: { left: number; top: number } | null,
    nudge: number,
  ) => { left: number; top: number };
  resolveIcon: (icon: unknown, size: number) => unknown;
  passedThreshold: (from: { x: number; y: number }, to: { x: number; y: number }) => boolean;
  DRAG_THRESHOLD: number;
  paneSrc: (src: string, instanceKey: string) => string;
  computeLayout: (
    node: unknown,
    rect: { x: number; y: number; w: number; h: number },
    panes: { node: { id: string }; rect: { x: number; y: number; w: number; h: number } }[],
    dividers: { dir: string; rect: { x: number; y: number; w: number; h: number } }[],
  ) => void;
  stageInsets: () => { top: number; right: number; bottom: number; left: number };
  GAP: number;
  filterKinds: (kinds: unknown, query: unknown) => { id: string }[];
  stepCurrent: (index: number, delta: number, count: number) => number;
  KindPickerBody: (props: Record<string, unknown>) => unknown;
  readLayout: (layoutApi: unknown) => { seed: number; tree: Record<string, unknown> } | null;
  orderTabs: (previous: string[], liveIds: string[]) => string[];
  pickWorkspace: (snapshot: unknown) => { sessionId: string; cwd: string; title: string } | null;
  PaneContent: (props: Record<string, unknown>) => { type: unknown; props: Record<string, unknown> };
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
 * @param windowOut 收那只假 window 本身——bundle 会往它上面挂调试出口，而
 *   `windowExtra` 是被展开进一个**新对象**的，从外面那份读不到 bundle 写进去的东西
 * @returns 那份注册；bundle 没调 load 就是 null
 */
function loadBundle(
  search: string,
  runTimers = false,
  windowExtra: Record<string, unknown> = {},
  documentExtra: Record<string, unknown> = {},
  observed: Observed[] = [],
  windowOut: Record<string, unknown>[] = [],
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
    clearTimeout(): void {},
    getComputedStyle: () => ({ getPropertyValue: () => "16px" }),
    HTMLTextAreaElement: { prototype: {} },
    ...windowExtra,
  };
  windowOut.push(fakeWindow as unknown as Record<string, unknown>);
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

/**
 * 跑一遍 factory，顺手把调试出口掏出来。
 *
 * @returns exports 与工作台那几段纯逻辑
 */
function loadInternals(
  hostRequire: (name: string) => unknown = fakeHostRequire,
  windowExtra: Record<string, unknown> = {},
): WorkbenchInternals {
  const windowOut: Record<string, unknown>[] = [];
  const registered = loadBundle("", false, windowExtra, {}, [], windowOut);
  registered?.factory(hostRequire);
  const internals = windowOut[0]?.["__godPanesWorkbench"] as WorkbenchInternals | undefined;
  if (internals === undefined) throw new Error("bundle 没挂出 window.__godPanesWorkbench");
  return internals;
}

/** 一只假 window，只认 postMessage——转播那条链的收方就长这样 */
function fakeFrameWindow(): {
  win: { postMessage: (message: unknown, origin: string) => void };
  got: unknown[];
} {
  const got: unknown[] = [];
  return {
    win: {
      postMessage(message: unknown): void {
        got.push(message);
      },
    },
    got,
  };
}

/** 一个会把 props 原样收下的假模块表——要验「组件拿到了哪几样 props」时用它 */
function recordingHostRequire(name: string): unknown {
  if (name !== "react") throw new Error(`bundle 问宿主要了没桩过的模块：${name}`);
  return {
    createElement: (type: unknown, props: Record<string, unknown>, ...children: unknown[]) => ({
      type,
      props: props ?? {},
      children,
    }),
    useState: (initial: unknown) => [initial, (): void => {}],
    useEffect: (): void => {},
    useRef: (initial: unknown) => ({ current: initial }),
    useMemo: (factory: () => unknown) => factory(),
    useCallback: (fn: unknown) => fn,
  };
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

/** 一个会记事的假浏览器面：谁挂了监听、往外发了什么、localStorage 里躺着什么 */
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
    // 局部注入：`paneViews` 不在场时这段回调根本不跑——工作台照旧，只是没有组件形态窗格
    inject: (): void => {},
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
    // 未声明的服务在客户端 cordis 是抛错、不是给 undefined，所以这张表少一个就崩一格。
    // **paneViews 刻意不在里面**：整插件级 inject 是等待语义，panes 的 client 半没起来
    // 会让整个 fiber 静默 PENDING，连对话 / 轨迹那几格的裁切都不生效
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
    slots: {
      inject: (_name: string, factory: () => unknown): void => {
        factory();
      },
      register: (): (() => void) => (): void => {},
    },
    inject: (): void => {},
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

  // 每种类型都要 apply 一遍：paneModeCss 是模板字符串拼出来的，只有真跑到才暴露截断。
  // `sidebar` 在 v2 删了（左栏就是原生侧栏本体，不再是一格 iframe），`workbench` 是新来的
  it.each([
    "chat",
    "trajectory",
    "composer",
    "details",
    "full",
    "contract",
    "workbench",
    "sidebar",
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

  // 模块表探针：外壳进 runtime 这条路成不成立，全看那七个平台种子词此刻拿不拿得到。
  // slot-probe 当年查错了表、判定 primitives「require 不到」，把 v1 推去了门外静态页那条
  // 路——所以自检格必须逐个真问一遍宿主，而不是照着一张写死的表打勾。
  it("?pane=contract 把七个平台种子词逐个问了一遍宿主", () => {
    const asked: string[] = [];
    const recordingRequire = (name: string): unknown => {
      asked.push(name);
      return fakeHostRequire(name);
    };
    const registered = loadBundle("?pane=contract", true);
    const exports = registered?.factory(recordingRequire) ?? {};
    (exports["apply"] as (ctx: unknown) => void)(fakeCtx());
    expect(asked).toEqual(
      expect.arrayContaining([
        "react",
        "react/jsx-runtime",
        "react-dom",
        "react-dom/client",
        "@deepseek-ai/cordis",
        "@deepseek-ai/dsh-client-ui-slots",
        "@deepseek-ai/dsh-client-ui-primitives",
      ]),
    );
  });

  // 实测撞到的假警报：首帧稳定画出「1 条对不上」，点一下「重新检查」或刷新就全绿。
  // 老写法是 setTimeout(draw, 1500)，而那 1.5 秒早于 installSkipHero 跳过 hero——hero
  // 相位下页签整块不渲染，「视图页签」那条当场报断。一个升级后用来发现界面变了的工具，
  // 自己先给了个假警报，人会开始不信这张表。判据改成盯 DOM：页签一出现就画。
  it("自检报告等视图页签出现了才画头一遍，不拿 hero 相位当「断了」", () => {
    const body = makeElement();
    const tabs: { className: string; click: () => void }[] = [];
    const observed: Observed[] = [];
    const registered = loadBundle(
      "?pane=contract",
      false, // 不放行定时器：这一条要验的正是「没到点、也没有页签时不画」
      {},
      {
        body,
        querySelectorAll: (selector: string): unknown[] =>
          selector === 'div[class*="_tabs"] > button' ? tabs : [],
      },
      observed,
    );
    const exports = registered?.factory(fakeHostRequire) ?? {};
    (exports["apply"] as (ctx: unknown) => void)(fakeCtx());

    const report = (body["children"] as { className?: string; children?: unknown[] }[]).find(
      (el) => el.className === "panes-contract",
    );
    expect(report).toBeDefined();
    // 页签还没出现（hero 相位）——报告壳在，但一个字都还没画
    expect(report?.children?.length).toBe(0);

    // 跳过 hero 之后页签长出来了，盯 DOM 那条当场收网
    tabs.push({ className: "", click: (): void => {} }, { className: "", click: (): void => {} });
    const watch = observed.at(-1);
    // 页签是整块子树被插进来的，childList 就够；不必收 attributes
    expect(watch?.options).toEqual({ subtree: true, childList: true });
    watch?.fire();
    expect((report?.children?.length ?? 0) > 0).toBe(true);
  });

  // 实测的假警报：自检那一格里「侧栏那道缝」永远报「不在」。那一格是个不宽的 iframe，
  // 宿主按视口宽度**自动**把侧栏收成轨，而收起时它压根不渲染那条拖拽把手。更糟的是反过来
  // ——早先那条只标了个笼统的「状态相关、不在也别算断」，于是宿主真把它删了也永远红不
  // 起来，探针等于没装。现在按状态问一句：侧栏展开着才验它。
  it("侧栏收起时「那道缝」判不适用；展开却找不到才算断", () => {
    /**
     * 造一份假 DOM：AppFrame 在场，按参数决定两列各自收没收起、两种把手各有几枚。
     *
     * 判据全在 `.frame` 上那两个折叠标记——**收起时才有那个属性**，跟宿主一致。
     */
    const probe = (opts: {
      sidebar?: "open" | "closed";
      details?: "open" | "closed";
      /** `[data-side="sidebar"]` 命中几枚 */
      sidebarHandles?: number;
      /** `div[data-side]` 命中几枚（两条把手合起来） */
      anyHandles?: number;
    }): Record<string, unknown> => {
      const collapsed = new Set<string>();
      if ((opts.sidebar ?? "closed") === "closed") collapsed.add("data-sidebar-collapsed");
      if ((opts.details ?? "closed") === "closed") collapsed.add("data-details-collapsed");
      const frame = { hasAttribute: (name: string): boolean => collapsed.has(name) };
      const many = (n: number): unknown[] => Array.from({ length: n }, () => ({}));
      const body = makeElement();
      return {
        body,
        querySelector: (selector: string): unknown =>
          selector === 'div[class*="_frame"]' ? frame : null,
        querySelectorAll: (selector: string): unknown[] => {
          if (selector === 'div[class*="_frame"]') return [frame];
          if (selector === '[data-side="sidebar"]') return many(opts.sidebarHandles ?? 0);
          if (selector === "div[data-side]") return many(opts.anyHandles ?? opts.sidebarHandles ?? 0);
          if (selector === 'div[class*="_tabs"] > button') return [{ className: "", click: (): void => {} }];
          return [];
        },
      };
    };
    /** 跑一遍自检，把报告里那一行的状态文字掏出来 */
    const stateOf = (documentExtra: Record<string, unknown>, key: string): string => {
      const registered = loadBundle("?pane=contract", true, {}, documentExtra);
      const exports = registered?.factory(fakeHostRequire) ?? {};
      (exports["apply"] as (ctx: unknown) => void)(fakeCtx());
      const body = documentExtra["body"] as { children: { className?: string; children?: unknown[] }[] };
      const report = body.children.find((el) => el.className === "panes-contract");
      // 报告是「标题 / 说明 / 工具条 / 小标题 + 表格 …」平铺的，表格里每行四个格子
      const rows: { className?: string; textContent?: string }[][] = [];
      for (const node of (report?.children ?? []) as { children?: unknown[] }[]) {
        for (const tr of (node.children ?? []) as { children?: unknown[] }[]) {
          const cells = (tr.children ?? []) as { className?: string; textContent?: string }[];
          if (cells.length === 4) rows.push(cells);
        }
      }
      const row = rows.find((cells) => cells[1]?.textContent === key);
      if (row === undefined) throw new Error(`报告里没有「${key}」那一行`);
      return `${row[0]?.textContent ?? ""}|${row[0]?.className ?? ""}`;
    };

    // 侧栏收起：把手本就不在，判「不适用」、灰、不算断
    expect(stateOf(probe({ sidebar: "closed" }), "侧栏那道缝")).toBe("不适用|c-state skip");
    // 同一状态下「侧栏折叠标记」正好是镜像——它此刻才是该验的那条
    expect(stateOf(probe({ sidebar: "closed" }), "侧栏折叠标记")).toBe("断了|c-state bad");
    // 侧栏展开却找不到把手：这才是真断了
    expect(stateOf(probe({ sidebar: "open" }), "侧栏那道缝")).toBe("断了|c-state bad");
    // 展开且在场
    expect(stateOf(probe({ sidebar: "open", sidebarHandles: 1 }), "侧栏那道缝")).toBe("在|c-state ok");

    // 中列锚点没有 applies：窗格模式收列用的是 display: none，被收掉的元素照样在
    // querySelectorAll 里，所以它没有「此刻不适用」这种状态，找不到就是真断了
    expect(stateOf(probe({ sidebar: "closed" }), "中列锚点")).toBe("断了|c-state bad");
  });

  // 老探针「列宽拖拽把手」（`div[data-side]`，窗格模式要夺掉它的交互那条）同一根因：
  // **两条把手是一起有无的一族**——侧栏那条只在侧栏展开时渲染、详情那条只在详情列打开时
  // 渲染，而自检那一格是个窄 iframe，两列默认都收着，宿主一枚都不画。
  it("两列都收着时「列宽拖拽把手」判不适用，任一列开着就该验得到", () => {
    /** 四种开合组合 × 命中几枚把手 */
    const frameWith = (
      sidebar: "open" | "closed",
      details: "open" | "closed",
      handles: number,
    ): Record<string, unknown> => {
      const collapsed = new Set<string>();
      if (sidebar === "closed") collapsed.add("data-sidebar-collapsed");
      if (details === "closed") collapsed.add("data-details-collapsed");
      const frame = { hasAttribute: (name: string): boolean => collapsed.has(name) };
      const body = makeElement();
      return {
        body,
        querySelector: (selector: string): unknown =>
          selector === 'div[class*="_frame"]' ? frame : null,
        querySelectorAll: (selector: string): unknown[] => {
          if (selector === 'div[class*="_frame"]') return [frame];
          if (selector === "div[data-side]") return Array.from({ length: handles }, () => ({}));
          if (selector === 'div[class*="_tabs"] > button') return [{ className: "", click: (): void => {} }];
          return [];
        },
      };
    };
    const handleRow = (documentExtra: Record<string, unknown>): string => {
      const registered = loadBundle("?pane=contract", true, {}, documentExtra);
      const exports = registered?.factory(fakeHostRequire) ?? {};
      (exports["apply"] as (ctx: unknown) => void)(fakeCtx());
      const body = documentExtra["body"] as { children: { className?: string; children?: unknown[] }[] };
      const report = body.children.find((el) => el.className === "panes-contract");
      for (const node of (report?.children ?? []) as { children?: unknown[] }[]) {
        for (const tr of (node.children ?? []) as { children?: unknown[] }[]) {
          const cells = (tr.children ?? []) as { className?: string; textContent?: string }[];
          if (cells.length === 4 && cells[1]?.textContent === "列宽拖拽把手") {
            return `${cells[0]?.textContent ?? ""}|${cells[0]?.className ?? ""}`;
          }
        }
      }
      throw new Error("报告里没有「列宽拖拽把手」那一行");
    };

    // 两列都收着：宿主一枚都不画，这条此刻没在验什么
    expect(handleRow(frameWith("closed", "closed", 0))).toBe("不适用|c-state skip");
    // 任一列开着就该有
    expect(handleRow(frameWith("open", "closed", 1))).toBe("在|c-state ok");
    expect(handleRow(frameWith("closed", "open", 1))).toBe("在|c-state ok");
    expect(handleRow(frameWith("open", "open", 2))).toBe("在|c-state ok");
    // 开着却一枚都找不到：这才是真断了——探针不能永远红不起来
    expect(handleRow(frameWith("open", "closed", 0))).toBe("断了|c-state bad");
    expect(handleRow(frameWith("closed", "open", 0))).toBe("断了|c-state bad");
  });

  // ── hero 相位（空白会话）────────────────────────────────────────
  // 点「新会话」之后宿主画的是**另一套东西**：不画页头、不画底部输入条，改把光晕 +
  // 「探索未至之境」标题壳 + 工作区选择器行 + 输入卡一起塞进编辑器座里居中。按「有对话流」
  // 的形状裁就出事：对话格整格纯黑（座被收了）、输入框格的卡片高度被压成 0（HeroShell 的根
  // 写着 height: 100%，跟卡片那条链同住一个 flex 列，把高度吃光）。三种格各一套 hero 规则。
  const HERO = '[data-phase="hero"]';
  const ACTIVE = '[data-phase="active"]';
  const SEAT = "[data-composer-seat]";
  const STACK = `${SEAT} [class*="_composerStack"]`;
  const ROW = '[class*="_heroWorkspaceRow"]';
  const CARD = "[data-composer-card]";

  /** 跑一遍某种窗格模式，把注入 document.head 的样式全拼起来 */
  const paneCss = (kind: string): string => {
    const styles: { textContent?: string }[] = [];
    const registered = loadBundle(
      `?pane=${kind}`,
      false,
      {},
      {
        head: {
          appendChild(el: { textContent?: string }): void {
            styles.push(el);
          },
        },
      },
    );
    const exports = registered?.factory(fakeHostRequire) ?? {};
    (exports["apply"] as (ctx: unknown) => void)(fakeCtx());
    return styles.map((one) => one.textContent ?? "").join("\n");
  };
  /** 有没有一条「**就是**这个选择器」的隐藏规则。整行相等，带前缀的那条不算 */
  const hiddenBy = (css: string, selector: string): boolean =>
    css.split("\n").includes(`${selector} { display: none !important; }`);

  it("对话格 · hero：整份 hero 原样留着，一样都不藏", () => {
    const css = paneCss("chat");
    // 收编辑器座那条**带 active 条件**
    expect(hiddenBy(css, `${ACTIVE} ${SEAT}`)).toBe(true);
    // 没有无条件收座的那一条——它正是「点新会话之后对话格一片黑」的来源
    expect(hiddenBy(css, SEAT)).toBe(false);
    // 对话格一条 hero 规则都不写：标题、选择器行、输入卡全在。不管布局里有没有输入框格，
    // 新会话在对话格里一定能打字；发出第一句相位转 active，座自己藏回去
    expect(css).not.toContain(HERO);
  });

  it("轨迹格 · hero：留装饰那两样，藏选择器行与输入卡", () => {
    const css = paneCss("trajectory");
    expect(hiddenBy(css, `${ACTIVE} ${SEAT}`)).toBe(true);
    expect(hiddenBy(css, SEAT)).toBe(false);
    // 一条规则两个目标：选择器行、以及「里面装着输入卡」的那个直接孩子
    expect(css).toContain(
      `${HERO} ${ROW},\n${HERO} ${STACK} > :has(${CARD}) { display: none !important; }`,
    );
  });

  it("输入框格 · hero：藏光晕与标题壳，选择器行必须留着", () => {
    const css = paneCss("composer");
    // 标题壳的类名认不得（它自己的模块里就叫 .root），所以反着选：栈的直接孩子里既不是
    // 选择器行、又不是 slot 出口、里面也没有卡的那些——剩下正好是光晕与标题壳
    expect(css).toContain(`${HERO} ${STACK} > :not(${ROW}):not([data-slot]):not(:has(${CARD}))`);
    // **选择器行只在那句 :not() 里出现一次**，绝不当隐藏目标：空白会话发第一句前要先选
    // 工作区，没选时输入卡是 inert 的——藏了这一行等于把这一格锁死
    expect(css.split(ROW)).toHaveLength(2);
    expect(css).toContain(`:not(${ROW})`);
    // 这一格靠编辑器座活着，哪一相都不收它
    expect(hiddenBy(css, SEAT)).toBe(false);
    expect(hiddenBy(css, `${ACTIVE} ${SEAT}`)).toBe(false);
  });

  /** 造一份假 DOM：相位由 data-phase 说了算，选择器行 / 视图页签各命中几枚由参数定 */
  const phaseProbe = (
    phase: string | null,
    counts: { rows?: number; tabs?: number } = {},
  ): Record<string, unknown> => {
    const frame = { hasAttribute: (): boolean => true };
    const root =
      phase === null
        ? null
        : { getAttribute: (name: string): string | null => (name === "data-phase" ? phase : null) };
    const body = makeElement();
    return {
      body,
      querySelector: (selector: string): unknown => {
        if (selector === 'div[class*="_frame"]') return frame;
        if (selector === "[data-phase]") return root;
        return null;
      },
      querySelectorAll: (selector: string): unknown[] => {
        if (selector === 'div[class*="_frame"]') return [frame];
        if (selector === "[data-phase]") return root === null ? [] : [root];
        if (selector === ROW) return Array.from({ length: counts.rows ?? 0 }, () => ({}));
        if (selector === 'div[class*="_tabs"] > button') {
          return Array.from({ length: counts.tabs ?? 0 }, () => ({
            className: "",
            click: (): void => {},
          }));
        }
        return [];
      },
    };
  };
  /** 跑一遍自检，把报告里某一行的状态文字掏出来 */
  const phaseStateOf = (documentExtra: Record<string, unknown>, key: string): string => {
    const registered = loadBundle("?pane=contract", true, {}, documentExtra);
    const exports = registered?.factory(fakeHostRequire) ?? {};
    (exports["apply"] as (ctx: unknown) => void)(fakeCtx());
    const body = documentExtra["body"] as { children: { className?: string; children?: unknown[] }[] };
    const report = body.children.find((el) => el.className === "panes-contract");
    for (const node of (report?.children ?? []) as { children?: unknown[] }[]) {
      for (const tr of (node.children ?? []) as { children?: unknown[] }[]) {
        const cells = (tr.children ?? []) as { className?: string; textContent?: string }[];
        if (cells.length === 4 && cells[1]?.textContent === key) {
          return `${cells[0]?.textContent ?? ""}|${cells[0]?.className ?? ""}`;
        }
      }
    }
    throw new Error(`报告里没有「${key}」那一行`);
  };

  // 跟「侧栏那道缝」同一个道理：hero 那套形状只有空白会话才在场，不按状态问一句，自检里
  // 它要么永远红、要么永远绿——两种都等于没装探针。
  it("hero 相位才验「hero 选择器行」，active 时判不适用", () => {
    // 有对话流：hero 那一套本就不渲染，这条此刻没在验什么
    expect(phaseStateOf(phaseProbe("active", { tabs: 1 }), "hero 选择器行")).toBe("不适用|c-state skip");
    // 空白会话却找不到那一行：这才是真断了——探针不能永远红不起来
    expect(phaseStateOf(phaseProbe("hero"), "hero 选择器行")).toBe("断了|c-state bad");
    expect(phaseStateOf(phaseProbe("hero", { rows: 1 }), "hero 选择器行")).toBe("在|c-state ok");
    // 相位根本身没有 applies：它任何时候都该在，找不到就是宿主换了写法
    expect(phaseStateOf(phaseProbe(null), "会话相位根")).toBe("断了|c-state bad");
  });

  // 镜像的那一条：页签**只在 active 相位渲染**（宿主 ConversationSession.tsx:77 那句
  // hideChrome = blank && composerPhase === 'blank'——hero 与 settling 都满足它，整个
  // <header> 连页签一起隐掉）。放宽 installSkipHero 的判据之后，空白会话下新开的自检格
  // 会老老实实停在 hero，那时报「视图页签断了」纯属自己造的假警报。
  it("active 相位才验「视图页签」，hero 下判不适用", () => {
    expect(phaseStateOf(phaseProbe("hero"), "视图页签")).toBe("不适用|c-state skip");
    expect(phaseStateOf(phaseProbe("active", { tabs: 2 }), "视图页签")).toBe("在|c-state ok");
    // 有对话流却一个页签都找不到：这才是真断了。轨迹格会静默显示对话内容，这条得红得起来
    expect(phaseStateOf(phaseProbe("active"), "视图页签")).toBe("断了|c-state bad");
  });

  it("一个有内容的会话都没有时 8 秒兜底照画，不让人对着空白等下去", () => {
    const body = makeElement();
    // runTimers：把兜底定时器同步跑掉，模拟「等了 8 秒页签还是没出现」
    const registered = loadBundle("?pane=contract", true, {}, { body });
    const exports = registered?.factory(fakeHostRequire) ?? {};
    (exports["apply"] as (ctx: unknown) => void)(fakeCtx());
    const report = (body["children"] as { className?: string; children?: unknown[] }[]).find(
      (el) => el.className === "panes-contract",
    );
    expect((report?.children?.length ?? 0) > 0).toBe(true);
  });

  it("拿不到 primitives 也要能 apply——那一整批是可有可无的，不该炸掉整个插件", () => {
    // fakeHostRequire 对 react 之外一律抛错，正是「宿主没把 primitives 共享进模块表」
    // 那种情形；工作台该退回自己画的朴素弹窗，而不是整页 Failed to load plugins
    const registered = loadBundle("?pane=workbench");
    expect(() => {
      const exports = registered?.factory(fakeHostRequire) ?? {};
      (exports["apply"] as (ctx: unknown) => void)(fakeCtx());
    }).not.toThrow();
  });

  it("没有 ?pane= 参数时只挂模式切换那一枚——不裁任何东西、不碰 sessions/layout", () => {
    const registered = loadBundle("");
    const exports = registered?.factory(fakeHostRequire) ?? {};
    const apply = exports["apply"] as (ctx: unknown) => void;
    const injectedSlotNames: unknown[] = [];
    const registeredIds: unknown[] = [];
    let layoutTouched = false;
    let sessionsTouched = false;
    const ctx = {
      slots: {
        inject: (name: string, factory: () => unknown): void => {
          injectedSlotNames.push(name);
          factory(); // 触发工厂函数，确认里面的 register 调用不抛
        },
        register: (spec: { id?: unknown }): (() => void) => {
          registeredIds.push(spec.id);
          return (): void => {};
        },
      },
      inject: (): void => {},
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
      effect: (factory: () => unknown): void => {
        factory();
      },
    };
    apply(ctx);
    // 普通界面只挂模式切换那一枚。「＋ 打开其他服务」在 v2 摆在 stage 的标签栏右端，
    // 侧栏这边一枚都不给
    expect(injectedSlotNames).toEqual(["sidebar.footer.action"]);
    expect(registeredIds).toEqual(["panes-mode"]);
    // 没走任何裁剪逻辑——那是窗格模式才做的事，裸页面不该碰
    expect(layoutTouched).toBe(false);
    expect(sessionsTouched).toBe(false);
  });

  // 模式切换按钮（裸页面底栏第一枚）的点击要真的点一下才测得到：onClick 藏在 React 元素里，
  // 默认那个假 createElement 把 props 丢了，拿不到。这里换一个会收 props 的假 React，把
  // 注册进去的第一个组件渲染出来、掏出 onClick，点一下验它去的是工作台。
  //
  // v1 去的是 /panes（一张门外的静态页）；v2 外壳进了 runtime，落点变成同一页的
  // ?pane=workbench——/panes 只剩一条 302 送到这儿。
  it("模式切换点击原地切到 /?pane=workbench，不再新开窗口", () => {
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
    interface Rendered {
      type: (props: unknown) => { props: { onClick?: () => void } };
      props: Record<string, unknown>;
    }
    type ModeComponent = (args: { wide?: boolean }) => Rendered;
    // 用盒子对象装渲染结果，不走 let 变量：TS 对「闭包里赋值 + 外面读」的 let 变量
    // 会把控制流收窄成 never，盒子属性的类型则永远是声明的那份
    const box: { rendered: Rendered | null } = { rendered: null };
    const ctx = {
      slots: {
        inject: (_name: string, factory: () => unknown[]): void => {
          factory();
        },
        register: (_spec: unknown, comp: ModeComponent): (() => void) => {
          if (box.rendered === null) box.rendered = comp({});
          return (): void => {};
        },
      },
      inject: (): void => {},
      sessions: {
        list: {
          getSnapshot: (): unknown => ({ byId: {}, ids: [], current: null }),
          subscribe: (): (() => void) => (): void => {},
        },
        open: (): void => {},
      },
      layout: { openDetails: (): void => {} },
      effect: (factory: () => unknown): void => {
        factory();
      },
    };
    (exports["apply"] as (ctx: unknown) => void)(ctx);
    // 注册进去的是一层**绑好 `inWorkbench` 的包装**（名字与图标在注册那一刻就定了，
    // 不现读 location），再调一次才是按钮本体
    const outer = box.rendered;
    const onClick = outer === null ? undefined : outer.type(outer.props).props.onClick;
    expect(typeof onClick).toBe("function");

    onClick?.();
    expect(openCalls).toEqual([]);
    expect(location.href).toBe("/?pane=workbench");
  });

  // ── 跟随会话 ────────────────────────────────────────────────────
  // 工作台里几格原生视图得跟着原生侧栏切会话。走的是宿主持久化选择那把钥匙（同源 iframe
  // 共享 localStorage，别的 window 写它就来 storage 事件），不是 stage 转播——stage 那条
  // 载的是 cwd，喂的是静态页形态的第三方窗格。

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

  // 实测的白格：刷新 /?pane=workbench 之后对话那一格永远停在 hero——顶层页标题带着会话名，
  // 格子里的 iframe 标题还是「DeepSeek Harness」，等十几秒都不变，去左栏点一下别的会话才
  // 跟上。根因是 installSkipHero 见到持久化里有可用选择就直接 settled 让位给宿主，可宿主的
  // 启动选择只连**空白**会话、从不恢复持久化的那一个——两边都以为对方会开，谁都没开。
  it("持久化指着的会话在列表里 → 这一格自己 open 它，不指望宿主恢复", () => {
    const wired = wiredWindow({ [SELECTION_KEY]: JSON.stringify({ sessionId: "s2" }) });
    const registered = loadBundle("?pane=chat", false, wired.extra);
    const exports = registered?.factory(fakeHostRequire) ?? {};
    const spy = sessionCtx({
      ids: ["s1", "s2"],
      // s1 是宿主启动时新连的那个空白会话，s2 才是用户上次点的
      byId: { s1: { blank: true }, s2: { blank: false } },
      current: "s1",
      phase: "ready",
    });
    (exports["apply"] as (ctx: unknown) => void)(spy.ctx);
    expect(spy.opened).toEqual(["s2"]);

    // 只开一次：列表再动也不该重放
    spy.notify();
    expect(spy.opened).toEqual(["s2"]);
  });

  // 实测的分岔：在工作台里已经进了空白「新会话」的状态下按「＋」临时加一格 trajectory，
  // 它落在了最近那个非空会话上——人没做过任何选择，界面自己分了岔。老判据是
  // 「持久化指着空白会话就当不可用、另挑最近非空的」，那是 hero 相位还没法用的年代定的；
  // 现在三种格在 hero 下各有自己的画法，**跟随一致性比跳过 hero 重要**。
  it("持久化指着一个空白会话、且它在列表里 → 照样开它，不去挑最近那个非空的", () => {
    const wired = wiredWindow({ [SELECTION_KEY]: JSON.stringify({ sessionId: "blank1" }) });
    const registered = loadBundle("?pane=trajectory", false, wired.extra);
    const exports = registered?.factory(fakeHostRequire) ?? {};
    const spy = sessionCtx({
      // blank1 是用户刚新建的那个空白会话，a2 是最近一个有内容的——老判据会去开 a2
      ids: ["blank1", "a2"],
      byId: { blank1: { blank: true }, a2: { blank: false } },
      // 这一格自己的启动选择连的是另一个空白会话
      current: "other",
      phase: "ready",
    });
    (exports["apply"] as (ctx: unknown) => void)(spy.ctx);
    expect(spy.opened).toEqual(["blank1"]);

    spy.notify();
    expect(spy.opened).toEqual(["blank1"]);
  });

  // 兜底那条还在：持久化不可用（这里是 id 不在自己的列表里）才轮到「挑最近一个非空会话」
  it("持久化的 id 不在列表里 → 才回到「挑最近一个非空会话」", () => {
    const wired = wiredWindow({ [SELECTION_KEY]: JSON.stringify({ sessionId: "查无此会话" }) });
    const registered = loadBundle("?pane=chat", false, wired.extra);
    const exports = registered?.factory(fakeHostRequire) ?? {};
    const spy = sessionCtx({
      ids: ["blank1", "a2"],
      byId: { blank1: { blank: true }, a2: { blank: false } },
      current: "blank1",
      phase: "ready",
    });
    (exports["apply"] as (ctx: unknown) => void)(spy.ctx);
    expect(spy.opened).toEqual(["a2"]);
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

  // ── 标题上报的握手 ──────────────────────────────────────────────
  // 首发跟「外壳登记这一格」是一场竞速：外壳在 iframe 的 load 事件里记 contentWindow
  // （实测 529ms），而这一格装好就自报一次标题（531ms）。消息先到 = 外壳还不认识这个
  // 窗口、静默丢弃，而标题此后不再变化，那一格的副标题就永远空着。
  it("收到外壳的 panes:hello 就把标题重报一遍", () => {
    const wired = wiredWindow();
    const registered = loadBundle("?pane=chat", false, wired.extra);
    const exports = registered?.factory(fakeHostRequire) ?? {};
    const spy = sessionCtx({
      ids: ["s1"],
      byId: { s1: { blank: false, displayTitle: "改工作台的皮" } },
      current: "s1",
      phase: "ready",
    });
    (exports["apply"] as (ctx: unknown) => void)(spy.ctx);

    const titles = (): Record<string, unknown>[] =>
      wired.posted.filter((one) => one["type"] === "panes:session-title");
    // 装好就自报一次
    expect(titles()).toEqual([{ type: "panes:session-title", title: "改工作台的皮" }]);

    const onMessage = wired.listeners["message"] ?? [];
    expect(onMessage.length).toBe(1);
    // 招呼来了：清掉去重记忆，同一句话真的再发一遍（不清的话 push 会当「没变」直接返回）
    onMessage[0]?.({ origin: "http://127.0.0.1:0", data: { type: "panes:hello" } });
    expect(titles()).toEqual([
      { type: "panes:session-title", title: "改工作台的皮" },
      { type: "panes:session-title", title: "改工作台的皮" },
    ]);

    // 跨源、别的 type、载荷不是对象——一律不响应
    onMessage[0]?.({ origin: "http://别处", data: { type: "panes:hello" } });
    onMessage[0]?.({ origin: "http://127.0.0.1:0", data: { type: "别的消息" } });
    onMessage[0]?.({ origin: "http://127.0.0.1:0", data: null });
    expect(titles().length).toBe(2);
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

// ══ 工作台 ═══════════════════════════════════════════════════════════════════

/**
 * 跑一遍工作台那条分支，把 `ctx.slots` 上发生的事、以及注入 `document.head` 的那份样式表
 * 全记下来。
 *
 * @returns 注册的 spec、经过的 slots.inject、注入的样式文本
 */
function applyWorkbench(hostRequire: (name: string) => unknown = fakeHostRequire): {
  injected: unknown[];
  specs: Record<string, unknown>[];
  seats: { spec: Record<string, unknown>; component: (props: unknown) => unknown }[];
  internals: WorkbenchInternals;
  css: string;
} {
  const styles: { textContent?: string }[] = [];
  const windowOut: Record<string, unknown>[] = [];
  const registered = loadBundle(
    "?pane=workbench",
    false,
    {},
    {
      head: {
        appendChild(el: { textContent?: string }): void {
          styles.push(el);
        },
      },
    },
    [],
    windowOut,
  );
  const exports = registered?.factory(hostRequire) ?? {};
  const injected: unknown[] = [];
  const specs: Record<string, unknown>[] = [];
  const seats: { spec: Record<string, unknown>; component: (props: unknown) => unknown }[] = [];
  const ctx = {
    slots: {
      inject: (name: string, factory: () => unknown): void => {
        injected.push(name);
        factory();
      },
      register: (
        spec: Record<string, unknown>,
        component: (props: unknown) => unknown,
      ): (() => void) => {
        specs.push(spec);
        seats.push({ spec, component });
        return (): void => {};
      },
    },
    inject: (): void => {},
    sessions: {
      list: { getSnapshot: () => ({ byId: {}, ids: [], current: null }), subscribe: () => (): void => {} },
      open: (): void => {},
      openSubagent: (): void => {},
    },
    layout: { openDetails: (): void => {} },
    effect: (factory: () => unknown): void => {
      factory();
    },
  };
  (exports["apply"] as (c: unknown) => void)(ctx);
  const internals = windowOut[0]?.["__godPanesWorkbench"] as WorkbenchInternals | undefined;
  if (internals === undefined) throw new Error("bundle 没挂出 window.__godPanesWorkbench");
  return {
    injected,
    specs,
    seats,
    internals,
    css: styles.map((one) => one.textContent ?? "").join("\n"),
  };
}

describe("?pane=workbench 画布住 shell.overlay，conversation 座只放空占位", () => {
  // 根因：conversation 是 session-maybe 作用域，身份只有一次「无会话 → 首个会话」的
  // adoption 能保住，**会话 A→B 必然重挂**（宿主 scoped-slots.tsx:534-546 / 562-591）。
  // 重挂的后果不是「状态丢了」这么轻：工作台里每一格 iframe 都是一份完整 DSH 前端，
  // 全都整页重载；而 store 那条续命的路我们走不通——iframe 重载是 DOM 级的事。
  // shell.overlay 是 root 作用域，走 RootEntry，会话怎么切都不重挂。
  it("画布注册进 shell.overlay，带自己的 id（list 座、加法语义，不顶任何人）", () => {
    const { injected, specs } = applyWorkbench();
    expect(injected).toContain("shell.overlay");
    const overlay = specs.filter((one) => one["name"] === "shell.overlay");
    expect(overlay.length).toBe(1);
    expect(overlay[0]?.["id"]).toBe("god-panes-workbench");
    // list 座认 id，不认 priority——别把 single 座那套抄过来
    expect(overlay[0]?.["priority"]).toBeUndefined();
  });

  it("conversation 座里坐的是空占位，不是 stage——画布不能挂在会随会话重挂的座上", () => {
    const { seats } = applyWorkbench(recordingHostRequire);
    const seat = seats.find((one) => one.spec["name"] === "conversation");
    expect(seat).toBeDefined();
    const rendered = seat?.component({}) as {
      type: unknown;
      props: Record<string, unknown>;
      children: unknown[];
    };
    expect(rendered.type).toBe("div");
    // 一个字都不画：它的全部作用就是把宿主原生对话页压掉
    expect(rendered.children.filter((one) => one !== undefined && one !== null)).toEqual([]);
    expect(rendered.props["data-panes-workbench-seat"]).toBe("");
    // 三条硬规则还在——这一格仍然在让步链里，撑破了照样能把求解器搅进震荡
    const style = rendered.props["style"] as Record<string, unknown>;
    expect(style["width"]).toBe("100%");
    expect(style["contain"]).toBe("layout paint");
    expect(style["position"]).not.toBe("fixed");
    expect(style["position"]).not.toBe("absolute");
  });

  it("经 slots.inject 注册进 conversation 座，priority 必须是 -1", () => {
    const { injected, specs } = applyWorkbench();
    // inject 那一层不能省：座位只在声明它的那条 entry 挂载期间存在，往没声明的座位
    // 注册是当场抛错，而那发生在 apply 期——整页只剩一句 Failed to load plugins
    expect(injected).toContain("conversation");
    const seat = specs.find((one) => one["name"] === "conversation");
    expect(seat).toBeDefined();
    // single 座同优先级重复注册直接抛：
    // single slot "conversation" already has a registration at priority 0 —
    // register at a different priority to shadow it (lowest renders)
    expect(seat?.["priority"]).toBe(-1);
  });

  it("不重新声明 conversation 的子座——工作台一个都不需要，声明了就得管", () => {
    const { specs } = applyWorkbench();
    const seat = specs.find((one) => one["name"] === "conversation");
    expect(seat?.["children"]).toBeUndefined();
  });

  // 「＋」早先在每个格子标签栏的右端、外加空态右上角一枚——格子一多，同一枚按钮就在屏幕上
  // 出现四五次，做的却是同一件事。收进侧栏底栏之后全页只此一枚，位置固定。
  it("工作台页的底栏两枚：「＋」排在模式切换之前", () => {
    const { specs } = applyWorkbench();
    const footer = specs.filter((one) => one["name"] === "sidebar.footer.action");
    expect(footer.map((one) => one["id"])).toEqual(["panes-mode", "panes-open-kinds"]);
    // 显示顺序看 order，不看注册顺序
    const byId = new Map(footer.map((one) => [one["id"], one["order"]]));
    expect(byId.get("panes-open-kinds")).toBe(4);
    expect(byId.get("panes-mode")).toBe(5);
  });

  it("普通界面一枚「＋」都不给——那一页没有画布来接这条信号", () => {
    const registered = loadBundle("");
    const exports = registered?.factory(fakeHostRequire) ?? {};
    const ids: unknown[] = [];
    (exports["apply"] as (ctx: unknown) => void)({
      slots: {
        inject: (_name: string, factory: () => unknown): void => {
          factory();
        },
        register: (spec: Record<string, unknown>): (() => void) => {
          ids.push(spec["id"]);
          return (): void => {};
        },
      },
      inject: (): void => {},
      sessions: {
        list: { getSnapshot: () => ({ byId: {}, ids: [], current: null }), subscribe: () => (): void => {} },
        open: (): void => {},
      },
      layout: { openDetails: (): void => {} },
      effect: (factory: () => unknown): void => {
        factory();
      },
    });
    expect(ids).toEqual(["panes-mode"]);
  });

  it("按下侧栏那枚「＋」就发一条 open-picker——它跟画布没有共同的 React 祖先", () => {
    const { seats, internals } = applyWorkbench(recordingHostRequire);
    const picker = seats.find((one) => one.spec["id"] === "panes-open-kinds");
    expect(picker).toBeDefined();
    const heard: string[] = [];
    const off = internals.workbenchBus.subscribe((topic) => heard.push(topic));

    const rendered = picker?.component({ wide: true }) as {
      props: Record<string, unknown>;
      children: unknown[];
    };
    expect(rendered.props["className"]).toBe("panes-add panes-add-wide");
    (rendered.props["onClick"] as () => void)();
    expect(heard).toEqual([internals.OPEN_PICKER]);

    // 收起成轨时是圆形纯图标钮，同一条信号
    const narrow = picker?.component({}) as { props: Record<string, unknown> };
    expect(narrow.props["className"]).toBe("panes-add");
    (narrow.props["onClick"] as () => void)();
    expect(heard.length).toBe(2);

    // 退订之后不再收；没有订阅者时 emit 什么都不发生，也不炸（画布还没挂上就是这情形）
    off();
    expect(() => internals.workbenchBus.emit(internals.OPEN_PICKER)).not.toThrow();
    expect(heard.length).toBe(2);
  });
});

describe("工作台那副皮：--pw-* token 层与 VS Code 风格", () => {
  // 暗色主题下 --dsw-alias-brand-primary 是 #f9fafb 纯白。拿它画分割线与落点提示，一拖
  // 拽整条缝就白得刺眼——这条钉的就是「别再手滑用回去」。强调色一律走
  // state-business-primary（宿主自己页签下划线用的那个蓝）。
  it("样式里一处 brand-primary 都不许有", () => {
    const { css } = applyWorkbench();
    expect(css).toContain(".pw-stage");
    expect(css).not.toContain("brand-primary");
    expect(css).toContain("--dsw-alias-state-business-primary");
  });

  // 用户照 VS Code 1.9x 的圆角布局拍的板。这四个数是**反复迭代的对象**，钉住它们在场
  // （不钉具体观感，那本来就要改）——散到各处规则里之后，第一次调就会有一处漏掉。
  it("旋钮四个变量都在，格子是一张有圆角有边的卡", () => {
    const { css } = applyWorkbench();
    expect(css).toContain("--pw-radius: 8px;");
    // --pw-gap 是从 JS 的 GAP 插进来的：布局计算与 CSS 只能有一个源
    expect(css).toContain("--pw-gap: 8px;");
    expect(css).toContain("--pw-line:");
    expect(css).toContain("--pw-well:");
    expect(css).toMatch(/\.pw-pane \{[^}]*border-radius: var\(--pw-radius\)/);
    expect(css).toMatch(/\.pw-pane \{[^}]*border: 1px solid var\(--pw-line\)/);
    // box-sizing 不能少：矩形是 JS 算好后 inline 塞进来的，content-box 会让每张卡宽出 2px
    expect(css).toMatch(/\.pw-pane \{[^}]*box-sizing: border-box/);
    // 舞台不是卡，是几张卡之间那片井
    expect(css).toMatch(/\.pw-stage \{[^}]*background: var\(--pw-well\)/);
    // 沟本身就是分隔，平时一根线都不画——只有 hover / 拖动才在沟里亮 2px
    expect(css).toMatch(/\.pw-divider::before \{[^}]*background: transparent/);
    expect(css).toContain(".pw-divider:hover::before { background: var(--pw-accent);");
  });

  it("颜色全走自己那层 --pw-*，老的右端标题板整块撤掉", () => {
    const { css } = applyWorkbench();
    expect(css).toContain("--pw-bg:");
    expect(css).toContain("--pw-line:");
    expect(css).toContain("--pw-accent:");
    expect(css).toContain("--pw-drop:");
    // 副标题搬进每个标签里之后，标签栏右端那块 .pw-session 就没有存在的理由了
    expect(css).not.toContain("pw-session");
    expect(css).toContain(".pw-tab-sub");
  });

  // 选中那一格正是人在看的，一枚常驻的叉杵在旁边只会让人担心手滑；而切 display 的话
  // 标签宽度会在鼠标进出时跳一下，一排标签跟着抖，所以位置一直占着、只切 opacity。
  it("叉只在悬停这枚标签时出现，盒子 20px，选中态不再常驻", () => {
    const { css } = applyWorkbench();
    expect(css).toContain(".pw-tab:hover .pw-tab-close { opacity: 0.7; }");
    expect(css).not.toContain(".pw-tab.is-active .pw-tab-close");
    expect(css).toMatch(/\.pw-tab-close \{\s*width: 20px; height: 20px/);
    expect(css).not.toContain("display: none");
  });

  // **左侧栏一个字都不碰**：用户拍板「保持左侧栏不变」。曾经把它也做成卡（外边距、圆角、
  // 整圈边、换掉宿主那条 border-right），实物看下来不要——它是宿主自己的东西。
  // 详情列成卡那条保留；关着时要有覆盖，因为列宽是 0 但 border-box 下宽度会被钳到边框
  // 那两像素，屏幕右边会多出一条竖线。
  it("只有详情列进卡片布局，侧栏一条规则都不给", () => {
    const { css } = applyWorkbench();
    // 井色落在 .frame 上：舞台与详情卡之间露出来的都是它
    expect(css).toContain('div[class*="_frame"] { background: var(--pw-well); }');
    expect(css).toContain('div[class*="_frame"] > div[class*="_detailsCol"] {');
    expect(css).toContain('div[class*="_frame"][data-details-collapsed] > div[class*="_detailsCol"] {');
    // 详情卡左边只让 4，剩下的由舞台让，宿主那条把手正好填满中间
    expect(css).toMatch(/> div\[class\*="_detailsCol"\] \{[^}]*margin: 8px 8px 8px 4px/);
    // 侧栏：注入的样式里连提都不该提它（注释里那句「不碰」不算规则，用选择器形状判）
    expect(css).not.toContain('> div[class*="_sidebarCol"]');
    // 认的是 CSS module 的语义类名，**不碰哈希本体**——那半截每次构建都变
    expect(css).not.toMatch(/\.[A-Za-z0-9]{4,}_detailsCol/);
  });

  // 侧栏跟舞台之间那道沟吃的是宿主一条**未公开的 data 属性**：AppFrame 在侧栏边上渲染
  // 一条没有任何视觉的 8px 拖拽热区，宽度正好等于 GAP，我们把那道沟的视觉画上去。
  // 只认属性、不碰哈希类名——那个类名每次构建都变。
  it("侧栏那道沟的规则在场，且只认 data-side 属性", () => {
    const { css } = applyWorkbench();
    expect(css).toContain('[data-side="sidebar"]::before');
    expect(css).toContain('[data-side="sidebar"][data-dragging="true"]::before');
    // 跟格与格之间那道沟同一套：平时什么都不画，hover / 拖动才亮
    expect(css).toMatch(/\[data-side="sidebar"\]::before \{[^}]*background: transparent/);
    // **普通界面一根毛不动**——这是用户从头到尾的边界。裸页面那条分支根本不调
    // injectWorkbenchStyle，所以拿裸页面再跑一遍，注入的样式里不该有任何一条碰宿主三列
    // 或那两条把手的规则
    const styles: { textContent?: string }[] = [];
    const bare = loadBundle("", false, {}, {
      head: {
        appendChild(el: { textContent?: string }): void {
          styles.push(el);
        },
      },
    });
    const exports = bare?.factory(fakeHostRequire) ?? {};
    (exports["apply"] as (ctx: unknown) => void)({
      slots: {
        inject: (_name: string, factory: () => unknown): void => {
          factory();
        },
        register: (): (() => void) => (): void => {},
      },
      inject: (): void => {},
      sessions: {
        list: { getSnapshot: () => ({ byId: {}, ids: [], current: null }), subscribe: () => (): void => {} },
        open: (): void => {},
      },
      layout: { openDetails: (): void => {} },
      effect: (factory: () => unknown): void => {
        factory();
      },
    });
    const bareCss = styles.map((one) => one.textContent ?? "").join("\n");
    expect(bareCss).not.toContain("data-side");
    expect(bareCss).not.toContain("_sidebarCol");
    expect(bareCss).not.toContain("_detailsCol");
    expect(bareCss).not.toContain("_frame");
    expect(bareCss).not.toContain("--pw-");
  });

  // 契约自检清单里得有这两条：一条是侧栏缝那个未公开的 data 属性，一条是画布搬到
  // shell.overlay 之后用来量中列矩形的锚点。吃了宿主什么形状，就该有一根探针盯着。
  it("契约自检的 DOM 清单里有侧栏把手与中列锚点两条", () => {
    const seen: string[] = [];
    const registered = loadBundle("?pane=contract", true, {}, {
      querySelectorAll: (selector: string): unknown[] => {
        seen.push(selector);
        return [];
      },
    });
    const exports = registered?.factory(fakeHostRequire) ?? {};
    (exports["apply"] as (ctx: unknown) => void)({
      slots: {
        inject: (_name: string, factory: () => unknown): void => {
          factory();
        },
        register: (): (() => void) => (): void => {},
      },
      inject: (): void => {},
      sessions: {
        list: { getSnapshot: () => ({ byId: {}, ids: [], current: null }), subscribe: () => (): void => {} },
        open: (): void => {},
        openSubagent: (): void => {},
      },
      layout: { openDetails: (): void => {} },
      effect: (factory: () => unknown): void => {
        factory();
      },
    });
    expect(seen).toContain('[data-side="sidebar"]');
    expect(seen).toContain('[data-slot="conversation"]');
  });

  // 副标题以前挤在标签栏右端一处、整格几个标签共用一份——那句话说的其实只是当前选中那
  // 一格的会话。现在每个标签各取各的。
  it("标签自己带副标题；没有就整个 span 不渲染，不白占一段 gap", () => {
    const { PaneTab } = loadInternals(recordingHostRequire);
    const withSub = PaneTab({
      icon: "💬",
      label: "对话",
      subtitle: "对话 · 改工作台的皮",
      active: true,
      onMouseDown: (): void => {},
      onClose: (): void => {},
    });
    expect(withSub.props["className"]).toBe("pw-tab is-active");
    const subs = withSub.children.filter(
      (one) => (one as { props?: Record<string, unknown> })?.props?.["className"] === "pw-tab-sub",
    );
    expect(subs.length).toBe(1);
    expect((subs[0] as { children: unknown[] }).children).toEqual(["对话 · 改工作台的皮"]);

    // 叉是矢量、不是文本「×」——那个字符放大之后发虚、基线也对不齐
    const close = withSub.children.find(
      (one) => (one as { props?: Record<string, unknown> })?.props?.["className"] === "pw-tab-close",
    ) as { children: unknown[] } | undefined;
    expect(close?.children).not.toContain("×");
    const glyph = close?.children?.[0] as { type: unknown; props: Record<string, unknown> };
    expect(glyph.type).toBe("svg");

    const without = PaneTab({
      icon: "💬",
      label: "对话",
      subtitle: "",
      active: false,
      onMouseDown: (): void => {},
      onClose: (): void => {},
    });
    expect(without.props["className"]).toBe("pw-tab");
    expect(
      without.children.filter(
        (one) => (one as { props?: Record<string, unknown> })?.props?.["className"] === "pw-tab-sub",
      ),
    ).toEqual([]);
  });
});

describe("两种形态合并：同 id 组件形态赢", () => {
  const srcKinds = [
    { id: "chat", label: "对话", icon: "💬", src: "/?pane=chat", group: "native" },
    { id: "star", label: "星轨(页面)", icon: "🪐", src: "/pane-star", description: "静态页那份" },
    { id: "files", label: "文件", icon: "📁", src: "/pane-files" },
  ];
  const StarPane = (): null => null;

  it("组件盖掉同 id 那份的渲染方式，位置留在原处", () => {
    const { mergeKinds } = loadInternals();
    const merged = mergeKinds(srcKinds, [
      { id: "star", label: "星轨", icon: "🪐", component: StarPane, group: "third" },
    ]);
    // 位置不动：菜单顺序不该因为一个插件晚注册就跳动
    expect(merged.map((one) => one.id)).toEqual(["chat", "star", "files"]);
    const star = merged.find((one) => one.id === "star");
    expect(star?.component).toBe(StarPane);
    expect(star?.label).toBe("星轨");
    // src 留着不删：它此刻用不上，但「这个窗格也有独立页面」这件事记着没坏处
    expect(star?.src).toBe("/pane-star");
    // 只有 src 的那两个照旧没有组件
    expect(merged.find((one) => one.id === "files")?.component).toBeNull();
  });

  it("只有组件形态的窗格也进清单，追加在末尾", () => {
    const { mergeKinds } = loadInternals();
    const merged = mergeKinds(srcKinds, [
      { id: "dialogram", label: "图", icon: "🕸", component: StarPane },
    ]);
    expect(merged.map((one) => one.id)).toEqual(["chat", "star", "files", "dialogram"]);
    expect(merged.at(-1)?.group).toBe("third"); // 缺省第三方
  });

  // ── 实测事故：图标一路走到标签上全变成了兜底问号 ──────────────────────────
  // 两头都是好的——Node 侧 /panes/kinds 发出去的 JSON 里 {"host":"IconQueueOutline14"}
  // 好端端在，resolveIcon 单独调也解得出宿主组件。坏在**中间那段搬运**：mergeKinds 写的是
  // `typeof kind.icon === "string" ? kind.icon : ""`，对象当场被扔成空串。当时的门禁一头
  // 一尾各验了一遍，没有一条穿过中间。**契约字段换形状时，沿途每一段搬运都要跟着换。**
  describe("icon 是原样搬运的，不在合并这一步被扔掉", () => {
    const IconQueueOutline14 = (): null => null;
    const IconQuestionOutline14 = (): null => null;
    /** 一份带图标集的假 primitives——只有它在场，{ host } 才解得出宿主组件 */
    const withIcons = (name: string): unknown => {
      if (name === "react") return recordingHostRequire("react");
      if (name !== "@deepseek-ai/dsh-client-ui-primitives") {
        throw new Error(`bundle 问宿主要了没桩过的模块：${name}`);
      }
      return { IconQueueOutline14, IconQuestionOutline14 };
    };

    /** 把一枚合并后的 icon 一路画到标签上，返回那个 svg 元素 */
    const paint = (
      internals: WorkbenchInternals,
      icon: unknown,
    ): { type: unknown } => {
      const tab = internals.PaneTab({
        icon: internals.resolveIcon(icon, 14),
        label: "对话",
        subtitle: "",
        active: true,
        onMouseDown: (): void => {},
        onClose: (): void => {},
      });
      const slot = tab.children.find(
        (one) => (one as { props?: Record<string, unknown> })?.props?.["className"] === "pw-tab-icon",
      ) as { children: unknown[] } | undefined;
      return slot?.children?.[0] as { type: unknown };
    };

    it("Node 侧的 { host } 一路活到标签上，画出来不是兜底问号", () => {
      const internals = loadInternals(withIcons);
      const merged = internals.mergeKinds(
        [{ id: "chat", label: "对话", icon: { host: "IconQueueOutline14" }, src: "/?pane=chat" }],
        [],
      );
      expect(merged[0]?.icon).toEqual({ host: "IconQueueOutline14" });
      const painted = paint(internals, merged[0]?.icon);
      expect(painted.type).toBe(IconQueueOutline14);
      // 跟兜底那枚**当场比一次**：事故的表现正是「四枚标签的 svg 签名一模一样」
      const fallback = internals.resolveIcon({ host: "IconQuestionOutline14" }, 14) as { type: unknown };
      expect(painted.type).not.toBe(fallback.type);
    });

    it("组件形态给的 React 元素 / 组件也原样透传", () => {
      const internals = loadInternals(withIcons);
      const element = { $$typeof: Symbol.for("react.element"), type: "svg" };
      const Glyph = (): null => null;
      const merged = internals.mergeKinds(
        [],
        [
          { id: "star", label: "星轨", icon: element, component: Glyph },
          { id: "map", label: "图", icon: Glyph, component: Glyph },
        ],
      );
      expect(merged[0]?.icon).toBe(element);
      expect(merged[1]?.icon).toBe(Glyph);
    });

    it("字符串那一档照旧（老第三方零改动），认不出的形状收成 null 交给兜底", () => {
      const internals = loadInternals(withIcons);
      const merged = internals.mergeKinds(
        [
          { id: "a", label: "甲", icon: "🪐", src: "/a" },
          { id: "b", label: "乙", icon: 42, src: "/b" },
          { id: "c", label: "丙", icon: "   ", src: "/c" },
          { id: "d", label: "丁", src: "/d" },
        ],
        [],
      );
      expect(merged.map((one) => one.icon)).toEqual(["🪐", null, null, null]);
      // null 那几个画出来才是问号——兜底发生在 resolveIcon，不在搬运这一步
      expect(paint(internals, merged[1]?.icon).type).toBe(IconQuestionOutline14);
    });

    it("组件那份「有效才覆盖」：没给图标就留着 Node 侧那条的", () => {
      const internals = loadInternals(withIcons);
      const src = [{ id: "star", label: "星轨", icon: { host: "IconQueueOutline14" }, src: "/pane-star" }];
      const Glyph = (): null => null;
      // 组件那份没给 icon
      expect(internals.mergeKinds(src, [{ id: "star", label: "星轨", component: Glyph }])[0]?.icon).toEqual({
        host: "IconQueueOutline14",
      });
      // 给了坏形状也一样不覆盖
      expect(internals.mergeKinds(src, [{ id: "star", icon: 42, component: Glyph }])[0]?.icon).toEqual({
        host: "IconQueueOutline14",
      });
      // 给了有效的才盖
      expect(internals.mergeKinds(src, [{ id: "star", icon: "🪐", component: Glyph }])[0]?.icon).toBe("🪐");
    });
  });

  it("形状不对的一律跳过，不抛——一条坏数据不该让整个工作台空白", () => {
    const { mergeKinds } = loadInternals();
    expect(
      mergeKinds(
        [null, 42, { id: "无 src" }, { src: "/无 id" }, ...srcKinds],
        [null, { id: "没组件" }, { component: StarPane }],
      ).map((one) => one.id),
    ).toEqual(["chat", "star", "files"]);
    // 清单整个拉不到时也别炸
    expect(mergeKinds(null, [])).toEqual([]);
  });
});

describe("cwd 变了：先登记白名单再广播", () => {
  it("换会话 → POST 一次 + 每格发一条 panes:set-workspace", () => {
    const { createWorkspaceSync } = loadInternals();
    const admitted: string[] = [];
    const a = fakeFrameWindow();
    const b = fakeFrameWindow();
    const sync = createWorkspaceSync({
      admit: (cwd) => admitted.push(cwd),
      targets: () => [a.win, b.win],
    });

    expect(sync.set({ sessionId: "s1", cwd: "D:\\work", title: "甲" })).toBe(true);
    // 登记在广播之前：静态页拿 cwd 去请求自己的服务端路由，那边要查白名单
    expect(admitted).toEqual(["D:\\work"]);
    expect(a.got).toEqual([{ type: "panes:set-workspace", sessionId: "s1", cwd: "D:\\work", title: "甲" }]);
    expect(b.got.length).toBe(1);
  });

  it("值没变就一条都不发——会话列表一动就重渲染，不挡一下十几秒能 POST 二十几次", () => {
    const { createWorkspaceSync } = loadInternals();
    const admitted: string[] = [];
    const a = fakeFrameWindow();
    const sync = createWorkspaceSync({ admit: (cwd) => admitted.push(cwd), targets: () => [a.win] });
    const workspace = { sessionId: "s1", cwd: "D:\\work", title: "甲" };
    sync.set(workspace);
    for (let i = 0; i < 10; i += 1) sync.set({ ...workspace, title: `标题变了${i}` });
    expect(admitted).toEqual(["D:\\work"]);
    expect(a.got.length).toBe(1);

    // 真换了会话才再来一轮
    expect(sync.set({ sessionId: "s2", cwd: "D:\\other", title: "乙" })).toBe(true);
    expect(admitted).toEqual(["D:\\work", "D:\\other"]);
    expect(a.got.length).toBe(2);
  });

  it("格子建在信号之后：load 完补发一次", () => {
    const { createWorkspaceSync } = loadInternals();
    const early = fakeFrameWindow();
    const late = fakeFrameWindow();
    const sync = createWorkspaceSync({ admit: (): void => {}, targets: () => [early.win] });
    sync.set({ sessionId: "s1", cwd: "D:\\work", title: "甲" });
    expect(late.got).toEqual([]);
    expect(sync.refill(late.win)).toBe(true);
    expect(late.got).toEqual([{ type: "panes:set-workspace", sessionId: "s1", cwd: "D:\\work", title: "甲" }]);
  });

  // 实测的首屏空副标题：外壳在 iframe 的 load 事件里登记 contentWindow（529ms），而那一格
  // 的插件一装好就自报一次标题（531ms）——两件事都是任务队列里的任务，谁先谁后看运气。
  // 消息先到就被静默丢弃，而标题此后不再变化，那一格永远空着。招呼补的就是这一条。
  it("登记完那一格之后打个招呼，让它把该报的再报一遍", () => {
    const { createWorkspaceSync, greetFrame } = loadInternals();
    const late = fakeFrameWindow();
    const sync = createWorkspaceSync({ admit: (): void => {}, targets: () => [] });
    sync.set({ sessionId: "s1", cwd: "D:\\work", title: "甲" });

    // onWindow 上挂的就是这一前一后：先把 cwd 给足，再让它开口重报
    sync.refill(late.win);
    greetFrame(late.win);
    expect(late.got).toEqual([
      { type: "panes:set-workspace", sessionId: "s1", cwd: "D:\\work", title: "甲" },
      { type: "panes:hello" },
    ]);
  });

  it("窗口没了也不炸——那一格可能已经关掉", () => {
    const { greetFrame } = loadInternals();
    expect(() => greetFrame(null)).not.toThrow();
    expect(() => greetFrame(undefined)).not.toThrow();
  });

  it("还没有当前工作区时 refill 什么都不发", () => {
    const { createWorkspaceSync } = loadInternals();
    const win = fakeFrameWindow();
    const sync = createWorkspaceSync({ admit: (): void => {}, targets: () => [] });
    expect(sync.refill(win.win)).toBe(false);
    expect(win.got).toEqual([]);
  });

  it("cwd 从会话快照里挑：子代理会话取父会话的 id 与 cwd", () => {
    const { pickWorkspace } = loadInternals();
    expect(
      pickWorkspace({
        current: "c1",
        byId: {
          p1: { cwd: "D:\\work", displayTitle: "父" },
          c1: { origin: "subagent", parentId: "p1", cwd: "D:\\work", displayTitle: "子" },
        },
      }),
    ).toEqual({ sessionId: "p1", cwd: "D:\\work", title: "子" });
    // 没有 cwd 的会话不配当信号——宁可让第三方窗格停在默认根
    expect(pickWorkspace({ current: "s1", byId: { s1: {} } })).toBeNull();
    expect(pickWorkspace({ current: null, byId: {} })).toBeNull();
  });
});

describe("格子标题栏：两条来源汇到同一块板", () => {
  it("组件调 onTitle 之后，那一格标题栏就显示它报的那句话", () => {
    const { createTitleBoard } = loadInternals();
    let changes = 0;
    const board = createTitleBoard(() => {
      changes += 1;
    });
    // 没报过就空着，跟原生格没发 panes:session-title 是同一个待遇
    expect(board.get("t1")).toBe("");

    board.sink("t1")("架构图 · 主循环");
    expect(board.get("t1")).toBe("架构图 · 主循环");
    expect(changes).toBe(1);

    // 报 null 就是「我没有标题」——清空，不是留着上一句
    board.sink("t1")(null);
    expect(board.get("t1")).toBe("");
    expect(changes).toBe(2);
  });

  it("同一个 tabId 恒返回同一个投递口——组件会把它写进 useEffect 的依赖表", () => {
    const { createTitleBoard } = loadInternals();
    const board = createTitleBoard(() => {});
    expect(board.sink("t1")).toBe(board.sink("t1"));
    expect(board.sink("t1")).not.toBe(board.sink("t2"));
  });

  it("值没变不惊动整棵树——组件在自己每次渲染里重报同一句是常态", () => {
    const { createTitleBoard } = loadInternals();
    let changes = 0;
    const board = createTitleBoard(() => {
      changes += 1;
    });
    board.sink("t1")("架构图");
    board.sink("t1")("架构图");
    board.set("t1", "架构图");
    expect(changes).toBe(1);
  });

  it("原生格那条链（panes:session-title）落的是同一块板", () => {
    const { createTitleBoard } = loadInternals();
    const board = createTitleBoard(() => {});
    board.set("t1", "对话 · Hi");
    expect(board.get("t1")).toBe("对话 · Hi");
    board.drop("t1");
    expect(board.get("t1")).toBe("");
  });

  // 副标题两格全空那次事故的落点就在这条链上：外壳被整个重挂之后 framesRef 换了一份，
  // 旧 iframe 报上来的 panes:session-title 一个都认不出来，板上永远是空串。搬到
  // shell.overlay（root 作用域、不重挂）之后这条链才成立，这里把它钉住。
  it("原生格报一句 panes:session-title，那一枚标签就带上副标题", () => {
    const { routeSessionTitle, createTitleBoard, PaneTab } = loadInternals(recordingHostRequire);
    const board = createTitleBoard(() => {});
    const winA = { name: "第一格" };
    const winB = { name: "第二格" };
    const frames = new Map<string, unknown>([
      ["t1", winA],
      ["t2", winB],
    ]);
    const message = (source: unknown, title: string, origin = "http://127.0.0.1:0"): unknown => ({
      origin,
      source,
      data: { type: "panes:session-title", title },
    });

    expect(routeSessionTitle(message(winB, "对话 · 甲"), frames, board, "http://127.0.0.1:0")).toBe("t2");
    expect(board.get("t2")).toBe("对话 · 甲");
    expect(board.get("t1")).toBe("");

    // 画出来就是那枚标签里的灰色副标题
    const tab = PaneTab({
      icon: "💬",
      label: "对话",
      subtitle: board.get("t2"),
      active: true,
      onMouseDown: (): void => {},
      onClose: (): void => {},
    });
    const sub = tab.children.find(
      (one) => (one as { props?: Record<string, unknown> })?.props?.["className"] === "pw-tab-sub",
    ) as { children: unknown[] } | undefined;
    expect(sub?.children).toEqual(["对话 · 甲"]);

    // 认不出发方（上一茬外壳留下的 iframe）、跨源、别的消息——一律静默丢掉
    expect(routeSessionTitle(message({ name: "野窗口" }, "野的"), frames, board, "http://127.0.0.1:0")).toBeNull();
    expect(routeSessionTitle(message(winA, "跨源", "http://别处"), frames, board, "http://127.0.0.1:0")).toBeNull();
    expect(
      routeSessionTitle(
        { origin: "http://127.0.0.1:0", source: winA, data: { type: "别的消息" } },
        frames,
        board,
        "http://127.0.0.1:0",
      ),
    ).toBeNull();
    expect(board.get("t1")).toBe("");
  });

  it("组件形态格拿到的 props 就是契约那五样，onTitle 在里面", () => {
    const { PaneContent, createTitleBoard } = loadInternals(recordingHostRequire);
    const board = createTitleBoard(() => {});
    const StarPane = (): null => null;
    const rendered = PaneContent({
      entry: { id: "star", label: "星轨", icon: "🪐", src: null, component: StarPane, group: "third", description: "" },
      kindId: "star",
      active: true,
      workspace: { sessionId: "s1", cwd: "D:\\work", title: "甲" },
      instanceKey: "",
      onWindow: (): void => {},
      onTitle: board.sink("t1"),
    });
    // 组件形态零 iframe：外面只包一层挂载点 div，里面直接就是第三方那个组件
    const kids = (rendered as unknown as { children: unknown[] }).children;
    const element = kids[0] as { type: unknown; props: Record<string, unknown> };
    expect(element.type).toBe(StarPane);
    expect(Object.keys(element.props).sort()).toEqual(
      ["active", "cwd", "onTitle", "sessionId", "title"].sort(),
    );
    expect(element.props["cwd"]).toBe("D:\\work");
    expect(element.props["sessionId"]).toBe("s1");
    expect(element.props["active"]).toBe(true);

    // 组件报一句，标题栏那块板当场就有
    (element.props["onTitle"] as (text: string) => void)("架构图 · 主循环");
    expect(board.get("t1")).toBe("架构图 · 主循环");
  });
});

describe("拖拽幽灵的坐标：视口坐标要减掉 stage 的左上角", () => {
  // 实测事故：幽灵写成 position: fixed + 直接塞 clientX，在沙箱里量到 x=992、该在 712,
  // 偏了整整一个侧栏宽（280）。外壳根上有 contain: layout paint，而 contain: layout 会
  // 把自己变成 fixed 后代的**包含块**——「相对视口」当场变成「相对这块画布」。
  it("减掉 stage 左上角，再让开鼠标几像素", () => {
    const { ghostStyle } = loadInternals();
    expect(ghostStyle({ x: 992, y: 300 }, { left: 280, top: 0 }, 12)).toEqual({
      left: 992 - 280 + 12,
      top: 300 + 12,
    });
    // 放置模式那枚让 14
    expect(ghostStyle({ x: 400, y: 200 }, { left: 280, top: 40 }, 14)).toEqual({
      left: 400 - 280 + 14,
      top: 200 - 40 + 14,
    });
  });

  it("stage 还没量出来、坐标还没有时都不炸——按原点算", () => {
    const { ghostStyle } = loadInternals();
    expect(ghostStyle({ x: 100, y: 100 }, null, 12)).toEqual({ left: 112, top: 112 });
    // 「＋」选完那一刻还没动过鼠标，placing 的 x/y 是 0
    expect(ghostStyle(null, { left: 280, top: 0 }, 14)).toEqual({ left: -266, top: 14 });
  });
});

describe("icon 三种形状：宿主图标名 / React 元素 / 字符串", () => {
  /** 一份带图标集的假 primitives——只有它在场，{ host } 那一档才画得出来 */
  const IconSparkle16 = (): null => null;
  const IconQuestionOutline14 = (): null => null;
  const withIcons = (name: string): unknown => {
    if (name === "react") return recordingHostRequire("react");
    if (name !== "@deepseek-ai/dsh-client-ui-primitives") {
      throw new Error(`bundle 问宿主要了没桩过的模块：${name}`);
    }
    return { IconSparkle16, IconQuestionOutline14 };
  };

  it("{ host } 拿宿主图标集里那一枚，size 递进去", () => {
    const { resolveIcon } = loadInternals(withIcons);
    const rendered = resolveIcon({ host: "IconSparkle16" }, 14) as {
      type: unknown;
      props: Record<string, unknown>;
    };
    expect(rendered.type).toBe(IconSparkle16);
    expect(rendered.props["size"]).toBe(14);
  });

  // 只有组件形态能给这一档：静态页形态那份描述符要过 HTTP，序列化不过去
  it("React 组件当场实例化，React 元素原样交出去", () => {
    const { resolveIcon } = loadInternals(withIcons);
    const Custom = (): null => null;
    const asComponent = resolveIcon(Custom, 16) as { type: unknown; props: Record<string, unknown> };
    expect(asComponent.type).toBe(Custom);
    expect(asComponent.props["size"]).toBe(16);

    const element = { $$typeof: Symbol.for("react.element"), type: "svg" };
    expect(resolveIcon(element, 14)).toBe(element);
  });

  // 保留这一档是为了**老描述符零改动照样能用**：第三方仓不该因为我们换了图标风格就必须
  // 同步发版
  it("普通字符串原样当文本画出来", () => {
    const { resolveIcon } = loadInternals(withIcons);
    expect(resolveIcon("🪐", 14)).toBe("🪐");
    expect(resolveIcon("Ｎ", 14)).toBe("Ｎ");
  });

  it("host 名字认不出来 → 回退成问号图标，且只 warn 一次", () => {
    const { resolveIcon } = loadInternals(withIcons);
    const warned: unknown[] = [];
    const real = console.warn;
    console.warn = (...args: unknown[]): void => {
      warned.push(args[0]);
    };
    try {
      const first = resolveIcon({ host: "IconNoSuchThing" }, 14) as { type: unknown };
      expect(first.type).toBe(IconQuestionOutline14);
      // 渲染是每帧都跑的，同一个名字刷屏毫无价值
      resolveIcon({ host: "IconNoSuchThing" }, 14);
      resolveIcon({ host: "IconNoSuchThing" }, 14);
      expect(warned.length).toBe(1);
      expect(String(warned[0])).toContain("IconNoSuchThing");
    } finally {
      console.warn = real;
    }
  });

  it("空的 / 认不出的形状一律回退成问号，不让那一格空着", () => {
    const { resolveIcon } = loadInternals(withIcons);
    for (const bad of [null, undefined, "", "   ", 42, {}, { host: "" }]) {
      const rendered = resolveIcon(bad, 14) as { type: unknown };
      expect(rendered.type).toBe(IconQuestionOutline14);
    }
  });

  it("连 primitives 都拿不到也不炸——问号自己画一枚", () => {
    const { resolveIcon } = loadInternals(recordingHostRequire);
    const rendered = resolveIcon({ host: "IconSparkle16" }, 14) as { type: unknown };
    expect(rendered.type).toBe("svg");
  });
});

// 用户当场看出来的那一处：工作台页左下角那枚钮仍写着「窗格工作台」，可它在这一页干的事
// 是切回 `/`——一枚指着自己已经在的地方的钮。名字得跟着模式走。
describe("模式切换钮的名字跟着模式走", () => {
  interface El {
    type: unknown;
    props: Record<string, unknown>;
    children: unknown[];
  }
  /**
   * 把 `sidebar.footer.action` 里那枚 panes-mode **按真实链路**渲染出来：走一遍 apply、
   * 拿到注册的 spec 与组件，再把组件当纯函数调（展开态，带文字）。
   *
   * 走链路而不是直接调 `PanesModeToggle`，为的是连「注册那一刻塞进去的 `inWorkbench`」
   * 一起验上——名字判错的那一半正是在这里定的。
   */
  const modeButton = (search: string): { spec: Record<string, unknown>; el: El } => {
    const registered = loadBundle(search, false, {}, { head: { appendChild: (): void => {} } });
    const exports = registered?.factory(recordingHostRequire) ?? {};
    const box: {
      spec: Record<string, unknown> | null;
      comp: ((props: unknown) => unknown) | null;
    } = { spec: null, comp: null };
    const ctx = {
      slots: {
        inject: (_name: string, factory: () => unknown): void => {
          factory();
        },
        register: (
          spec: Record<string, unknown>,
          comp: (props: unknown) => unknown,
        ): (() => void) => {
          if (spec["id"] === "panes-mode") {
            box.spec = spec;
            box.comp = comp;
          }
          return (): void => {};
        },
      },
      inject: (): void => {},
      sessions: {
        list: {
          getSnapshot: (): unknown => ({ byId: {}, ids: [], current: null }),
          subscribe: (): (() => void) => (): void => {},
        },
        open: (): void => {},
        openSubagent: (): void => {},
      },
      layout: { openDetails: (): void => {} },
      effect: (factory: () => unknown): void => {
        factory();
      },
    };
    (exports["apply"] as (c: unknown) => void)(ctx);
    const spec = box.spec;
    const comp = box.comp;
    if (spec === null || comp === null) throw new Error(`${search} 这一页没注册 panes-mode`);
    // 注册进去的是一层绑好 inWorkbench 的包装，再调一次才是按钮本体
    const outer = comp({ wide: true }) as El;
    const inner = (outer.type as (props: unknown) => unknown)(outer.props) as El;
    return { spec, el: inner };
  };
  /** 按钮里那行文字（收起成轨时不渲染它，所以只在展开态取） */
  const labelOf = (el: El): string => {
    const kids = (el.children[0] ?? []) as unknown[];
    const span = kids.find(
      (one) => (one as El)?.props?.["className"] === "panes-mode-label",
    ) as El | undefined;
    return String(span?.children.join("") ?? "");
  };
  const iconOf = (el: El): unknown => ((el.children[0] ?? []) as unknown[])[0];

  it("工作台页：写「标准界面」，title 说切回哪儿", () => {
    const { spec, el } = modeButton("?pane=workbench");
    expect(labelOf(el)).toBe("标准界面");
    expect(String(el.props["title"])).toContain("标准");
    // label 是无障碍名、也是侧栏收成轨时的名字，跟按钮上那行字必须是同一句
    expect((spec["label"] as () => string)()).toBe("标准界面");
  });

  it("裸页面：照旧写「窗格工作台」", () => {
    const { spec, el } = modeButton("");
    expect(labelOf(el)).toBe("窗格工作台");
    expect(String(el.props["title"])).toContain("窗格工作台");
    expect((spec["label"] as () => string)()).toBe("窗格工作台");
  });

  // 收成 56px 轨之后只剩图标，两页要还是同一枚就等于没改——那时文字一个字都不在了。
  it("两种模式的图标不是同一枚", () => {
    const workbench = iconOf(modeButton("?pane=workbench").el);
    const bare = iconOf(modeButton("").el);
    expect(workbench).toBeDefined();
    expect(bare).toBeDefined();
    expect(workbench).not.toEqual(bare);
  });
});

describe("「打开其他服务」弹窗", () => {
  /** 一份合并后清单的形状（mergeKinds 交出来的就是这个） */
  const kind = (patch: Record<string, unknown>): Record<string, unknown> => ({
    id: "x",
    label: "某个窗格",
    icon: "🪐",
    description: "",
    group: "third",
    src: "/x",
    component: null,
    ...patch,
  });
  const sample = [
    kind({ id: "chat", label: "对话", description: "当前会话的对话流", group: "native" }),
    kind({ id: "trajectory", label: "轨迹", description: "探索轨迹视图", group: "native" }),
    kind({ id: "star", label: "星轨", description: "当前仓的探索轨迹", component: (): null => null }),
    kind({ id: "files", label: "文件", description: "按文件夹浏览" }),
  ];

  // ── 过滤 ────────────────────────────────────────────────────────
  it("三个字段都搜：label / description / id，子串、不分大小写", () => {
    const { filterKinds } = loadInternals();
    // 名字
    expect(filterKinds(sample, "轨").map((one) => one.id)).toEqual(["trajectory", "star"]);
    // 描述——记不住名字的时候记得住那句说明
    expect(filterKinds(sample, "文件夹").map((one) => one.id)).toEqual(["files"]);
    // id：第三方插件的作者多半按 id 想。顺带验不分大小写
    expect(filterKinds(sample, "STAR").map((one) => one.id)).toEqual(["star"]);
  });

  it("空串（含全空白）全返，顺序不动", () => {
    const { filterKinds } = loadInternals();
    expect(filterKinds(sample, "").map((one) => one.id)).toEqual(["chat", "trajectory", "star", "files"]);
    expect(filterKinds(sample, "   ")).toHaveLength(4);
  });

  it("一条都不匹配就是空清单；清单本身是坏的也不炸", () => {
    const { filterKinds } = loadInternals();
    expect(filterKinds(sample, "查无此窗格")).toEqual([]);
    expect(filterKinds(null, "对话")).toEqual([]);
    expect(filterKinds([null, 42, ...sample], "对话").map((one) => one.id)).toEqual(["chat"]);
  });

  // ── ↑↓ ──────────────────────────────────────────────────────────
  // 人看到的是一条竖着的列表，分组标题只是插在中间的字，不该挡住方向键——所以走的是
  // 拉平之后那条顺序，回绕也跨分组。
  it("↑↓ 越界回绕，跨分组", () => {
    const { stepCurrent } = loadInternals();
    expect(stepCurrent(0, 1, 4)).toBe(1);
    expect(stepCurrent(3, 1, 4)).toBe(0); // 最后一项往下 → 回到第一项
    expect(stepCurrent(0, -1, 4)).toBe(3); // 第一项往上 → 到最后一项
    expect(stepCurrent(2, -1, 4)).toBe(1);
  });

  it("当前项不在范围内时从边上起步；一项都没有是 -1", () => {
    const { stepCurrent } = loadInternals();
    // 清单刚被过滤短了：往下从第一项、往上从最后一项
    expect(stepCurrent(9, 1, 3)).toBe(0);
    expect(stepCurrent(9, -1, 3)).toBe(2);
    expect(stepCurrent(-1, 1, 3)).toBe(0);
    expect(stepCurrent(0, 1, 0)).toBe(-1);
  });

  // ── 行项 ────────────────────────────────────────────────────────
  /** 一棵假 React 树里的一个元素 */
  interface El {
    type: unknown;
    props: Record<string, unknown>;
    children: unknown[];
  }
  /** 把整棵树拍平成元素数组（section 会返回数组，所以要能穿过数组） */
  const walk = (node: unknown, out: El[] = []): El[] => {
    if (Array.isArray(node)) {
      for (const one of node) walk(one, out);
      return out;
    }
    if (node === null || typeof node !== "object") return out;
    const el = node as El;
    if (el.props !== undefined) out.push(el);
    if (Array.isArray(el.children)) for (const kid of el.children) walk(kid, out);
    return out;
  };
  /** 一次渲染的记事本：setState 收到了什么、onPick / onClose 有没有被叫 */
  interface Log {
    /** `[第几个 useState, 新值]`——0 是 query、1 是 current */
    sets: [number, unknown][];
    picked: string[];
    closed: number;
  }
  /**
   * 一只**可摆布**的 react 桩：`useState` 按调用顺序吐预设值（没预设就吐初值），setState
   * 记账。KindPickerBody 里的顺序是 query、current 两个——摆好它们就能验「搜了一句之后
   * 长什么样」「当前项落在第三行时是谁亮着」这些一次渲染看不到的状态。
   */
  const scriptedHost = (states: unknown[], log: Log): ((name: string) => unknown) => {
    let slot = 0;
    return (name: string): unknown => {
      if (name !== "react") throw new Error(`bundle 问宿主要了没桩过的模块：${name}`);
      return {
        createElement: (type: unknown, props: Record<string, unknown>, ...children: unknown[]) => ({
          type,
          props: props ?? {},
          children,
        }),
        useState: (initial: unknown) => {
          const at = slot;
          slot += 1;
          return [
            at < states.length ? states[at] : initial,
            (next: unknown): void => {
              log.sets.push([at, next]);
            },
          ];
        },
        useEffect: (): void => {},
        useRef: (initial: unknown) => ({ current: initial }),
        useMemo: (factory: () => unknown) => factory(),
        useCallback: (fn: unknown) => fn,
      };
    };
  };
  /** 摆好状态渲染一次，树与记事本一起交出来 */
  const renderWith = (kinds: unknown[], states: unknown[] = []): { els: El[]; log: Log } => {
    const log: Log = { sets: [], picked: [], closed: 0 };
    const { KindPickerBody } = loadInternals(scriptedHost(states, log));
    const tree = KindPickerBody({
      kinds,
      onPick: (id: unknown): void => {
        log.picked.push(String(id));
      },
      onClose: (): void => {
        log.closed += 1;
      },
    });
    return { els: walk(tree), log };
  };
  const render = (kinds: unknown[]): El[] => renderWith(kinds).els;
  const byClass = (els: El[], name: string): El[] =>
    els.filter((one) => String(one.props["className"] ?? "").split(" ").includes(name));
  /** 往弹窗根上丢一个键，回报它拦了没有 */
  const press = (els: El[], key: string): { prevented: number; stopped: number } => {
    const seen = { prevented: 0, stopped: 0 };
    const onKeyDown = byClass(els, "pw-pick")[0]?.props["onKeyDown"] as (event: unknown) => void;
    onKeyDown({
      key,
      preventDefault: (): void => {
        seen.prevented += 1;
      },
      stopPropagation: (): void => {
        seen.stopped += 1;
      },
    });
    return seen;
  };

  // 上一版每一行是一颗宿主 Button——它把子元素居中、按内容收缩，一列行项于是错位成阶梯。
  // 行项要的是「三列对齐的表格行」，不是「一颗按钮」。
  it("行项是原生 button，不是宿主 Button", () => {
    const rows = byClass(render(sample), "pw-pick-item");
    expect(rows).toHaveLength(4);
    for (const row of rows) {
      expect(row.type).toBe("button");
      expect(row.props["type"]).toBe("button");
    }
  });

  // 三列的列宽是**定死在 grid 上**的，不由内容撑——描述再长、徽标有无，图标与标题的起点
  // 都在同一条竖线上。这正是上一版拿 Button 当行容器时丢掉的东西。
  it("行项是三格：图标 / 两行文字 / 徽标，列宽写在 grid 上", () => {
    const rows = byClass(render(sample), "pw-pick-item");
    const cells = (row: El | undefined): string[] =>
      (row?.children ?? []).map((kid) =>
        kid === null || kid === undefined ? "空" : String((kid as El).props["className"]),
      );
    // 第三方那行三格齐
    expect(cells(rows[2])).toEqual(["pw-pick-icon", "pw-pick-text", "pw-pick-badge"]);
    // 原生那行第三格空着——**列还在**，所以两行的前两格照样对齐
    expect(cells(rows[0])).toEqual(["pw-pick-icon", "pw-pick-text", "空"]);
    const { css } = applyWorkbench();
    expect(css).toContain("grid-template-columns: 16px 1fr auto");
  });

  it("徽标只给第三方，原生那几种一个都不给", () => {
    const els = render(sample);
    const badges = byClass(els, "pw-pick-badge");
    // 原生六种全是一个来路，标了等于没标
    expect(badges.map((one) => one.children.join(""))).toEqual(["组件", "静态页"]);
    // 灰色小胶囊，不再是亮蓝文字——颜色在 CSS 里，这里钉住它不是拿 --pw-accent 画的
    expect(badges[0]?.props["style"]).toBeUndefined();
  });

  it("描述单行 ellipsis，完整那句放 title——换行会把下一行标题顶下去", () => {
    const els = render(sample);
    const descs = byClass(els, "pw-pick-desc");
    expect(descs).toHaveLength(4);
    expect(descs[0]?.props["title"]).toBe("当前会话的对话流");
    expect(descs[0]?.children.join("")).toBe("当前会话的对话流");
    // 没有描述就整个 span 不渲染
    expect(byClass(render([kind({ id: "bare", label: "光杆" })]), "pw-pick-desc")).toEqual([]);
  });

  it("搜索框在最上面、底部一行提示，两个分组标题各就各位", () => {
    const els = render(sample);
    expect(byClass(els, "pw-pick-search")[0]?.type).toBe("input");
    expect(byClass(els, "pw-pick-search")[0]?.props["placeholder"]).toBe("搜索窗格…");
    // 拿不到宿主 Input 才贴自己那套皮，判据是**多挂一个类名**——不靠 CSS 特异度去猜宿主
    // 把 className 落在了哪个节点上，猜错就是把人家输入框的皮扒了
    expect(String(byClass(els, "pw-pick-search")[0]?.props["className"])).toContain(
      "pw-pick-search-bare",
    );
    expect(byClass(els, "pw-pick-group").map((one) => one.children.join(""))).toEqual([
      "原生窗格",
      "第三方窗格",
    ]);
    // 那句话搬到了底部一行小字，不再是标题下跟标题同宽的大字副标题
    const foot = byClass(els, "pw-pick-foot")[0]?.children.join("") ?? "";
    expect(foot).toContain("↑↓ 选择");
    expect(foot).toContain("Enter 确认");
    expect(foot).toContain("Esc 取消");
  });

  it("过滤之后：分组标题只在组里还有项时出现", () => {
    // 「轨」两个组各中一条
    expect(
      byClass(renderWith(sample, ["轨"]).els, "pw-pick-group").map((one) => one.children.join("")),
    ).toEqual(["原生窗格", "第三方窗格"]);
    // 「文件」只中第三方——原生那个标题整个不画，不然是一句领着空气的话
    const only = renderWith(sample, ["文件"]).els;
    expect(byClass(only, "pw-pick-group").map((one) => one.children.join(""))).toEqual(["第三方窗格"]);
    expect(byClass(only, "pw-pick-item")).toHaveLength(1);
  });

  it("一个窗格都没有 / 一条都没匹配上，各给一句灰字", () => {
    expect(byClass(render([]), "pw-pick-empty")[0]?.children.join("")).toBe("还没有插件注册窗格");
    const none = renderWith(sample, ["查无此窗格"]).els;
    expect(byClass(none, "pw-pick-empty")[0]?.children.join("")).toBe("没有匹配的窗格");
    expect(byClass(none, "pw-pick-item")).toEqual([]);
    // 搜不着的时候搜索框跟底部提示还在——不然人连怎么改这个词都看不见
    expect(byClass(none, "pw-pick-search")).toHaveLength(1);
    expect(byClass(none, "pw-pick-foot")).toHaveLength(1);
  });

  // ── 当前项与键盘 ────────────────────────────────────────────────
  it("当前项同时只有一个；首次打开是第一项，鼠标划过也算", () => {
    const marked = (els: El[]): boolean[] =>
      byClass(els, "pw-pick-item").map((one) =>
        String(one.props["className"]).split(" ").includes("is-current"),
      );
    expect(marked(render(sample))).toEqual([true, false, false, false]);
    expect(marked(renderWith(sample, ["", 2]).els)).toEqual([false, false, true, false]);
    // 鼠标划到哪儿哪儿就是当前项：键盘与鼠标共用同一个「当前」
    const hover = renderWith(sample, ["", 0]);
    const onMouseEnter = byClass(hover.els, "pw-pick-item")[3]?.props["onMouseEnter"] as () => void;
    onMouseEnter();
    expect(hover.log.sets).toEqual([[1, 3]]);
  });

  // 键盘挂在**弹窗根上**，搜索框在它里面——所以在输入框里敲 ↑↓ / Enter 一样生效。
  it("↑↓ 回绕、Enter 选中当前项", () => {
    const down = renderWith(sample, ["", 3]);
    expect(press(down.els, "ArrowDown").prevented).toBe(1); // 不拦的话光标会跳到头/尾
    expect(down.log.sets).toEqual([[1, 0]]);

    const up = renderWith(sample, ["", 0]);
    press(up.els, "ArrowUp");
    expect(up.log.sets).toEqual([[1, 3]]);

    const enter = renderWith(sample, ["", 2]);
    press(enter.els, "Enter");
    expect(enter.log.picked).toEqual(["star"]);
  });

  it("左右键一个都不拦——那是输入框自己的事", () => {
    const one = renderWith(sample, ["文", 0]);
    expect(press(one.els, "ArrowLeft")).toEqual({ prevented: 0, stopped: 0 });
    expect(one.log.sets).toEqual([]);
    expect(one.log.picked).toEqual([]);
  });

  // 宿主 `Modal` 自己也听 Esc。我们**不拦**：两条路最后都落到同一个 onClose
  // （`setPicking(false)`），关两次跟关一次一个样；抢着 stopPropagation 反而会在「宿主
  // 先收到」的那种实现下把自己这条变成死代码。兜底那条路上没有 Modal，全靠这一条。
  it("Esc 只叫 onClose，不 preventDefault 也不 stopPropagation", () => {
    const one = renderWith(sample, ["", 0]);
    expect(press(one.els, "Escape")).toEqual({ prevented: 0, stopped: 0 });
    expect(one.log.closed).toBe(1);
    // 再来一次也只是同一句 setPicking(false)：幂等，所以两边各关一次是安全的
    press(one.els, "Escape");
    expect(one.log.closed).toBe(2);
  });

  it("一条都没匹配上时 Enter 什么都不选", () => {
    const none = renderWith(sample, ["查无此窗格", 0]);
    press(none.els, "Enter");
    expect(none.log.picked).toEqual([]);
  });
});

describe("拖标签要先走够一段距离", () => {
  // 老写法 mousedown 那一刻就进拖拽态、第一个 mousemove 就出幽灵——手一抖就在拖，而这排
  // 东西最常用的操作是「点一下切到这个标签」。
  it("5px 不算拖，6px 才算；按下没动过更不算", () => {
    const { passedThreshold, DRAG_THRESHOLD } = loadInternals();
    expect(DRAG_THRESHOLD).toBe(6);
    const origin = { x: 100, y: 100 };
    // 按下即松：一个像素都没走，onUp 里那条 `if (!lifted) return` 就是认这个
    expect(passedThreshold(origin, origin)).toBe(false);
    expect(passedThreshold(origin, { x: 105, y: 100 })).toBe(false);
    expect(passedThreshold(origin, { x: 106, y: 100 })).toBe(true);
    // 反方向、纵向一视同仁
    expect(passedThreshold(origin, { x: 100, y: 94 })).toBe(true);
    expect(passedThreshold(origin, { x: 95, y: 100 })).toBe(false);
  });

  it("判的是欧氏距离，不是「哪个轴走得多」", () => {
    const { passedThreshold } = loadInternals();
    const origin = { x: 0, y: 0 };
    // 两轴各走 4px：斜边 5.66，不够
    expect(passedThreshold(origin, { x: 4, y: 4 })).toBe(false);
    // 各走 5px：斜边 7.07，够了。按轴判的话 45° 方向要走出 8.5px 才起拖，手感是歪的
    expect(passedThreshold(origin, { x: 5, y: 5 })).toBe(true);
  });
});

describe("实例指纹拼进 iframe 地址", () => {
  // DSH 主页一个缓存头都不带。实例一重启，启动图里那批模块 rev 全换一遍，而 iframe 的
  // 地址一个字没变——浏览器给的是缓存里那张过期的模块清单，那一格永远停在 "Loading
  // plugins…"。指纹变了地址就变，绕开缓存；没重启则地址稳定、bundle 照旧走缓存。
  it("原生视图格与静态页形态一视同仁，问号有没有都拼得对", () => {
    const { paneSrc } = loadInternals();
    expect(paneSrc("/?pane=chat", "17564")).toBe("/?pane=chat&v=17564");
    expect(paneSrc("/pane-files", "17564")).toBe("/pane-files?v=17564");
  });

  it("指纹没拿到就原样用，不拼一个空的 v=", () => {
    const { paneSrc } = loadInternals();
    expect(paneSrc("/pane-files", "")).toBe("/pane-files");
  });
});

describe("布局存档加载", () => {
  /**
   * 加载一次存档。
   *
   * `layoutApi` 用一只**记事的替身**而不是真模块：这里要验的是「加载分支有没有把树交给
   * normalizeLoaded 收拾一遍」这条接线，而 normalizeLoaded 自己的行为（空叶子的幽灵
   * active 收成 null）归 `panes/tests/layout.test.ts` 管——两边各测各的那一段，
   * 别在这儿把对面的断言再抄一遍。
   *
   * @param raw localStorage 里躺着的那个串（null = 没存过）
   * @returns 加载结果与 normalizeLoaded 收到过的树
   */
  const load = (
    raw: string | null,
  ): {
    saved: ReturnType<WorkbenchInternals["readLayout"]>;
    normalized: unknown[];
  } => {
    const normalized: unknown[] = [];
    const { readLayout } = loadInternals(fakeHostRequire, {
      localStorage: { getItem: (): string | null => raw },
    });
    const saved = readLayout({
      normalizeLoaded: (node: unknown) => {
        normalized.push(node);
        return node;
      },
    });
    return { saved, normalized };
  };

  // 实测的白屏就是从这份存档刷新出来的。**空树是一个正当的状态、不是坏数据**：用户把
  // 标签全关光了，读回来该是一棵空树、外壳照着画空态；当成坏数据丢掉就成了「关光 =
  // 重置成默认布局」，用户明明是想清空。
  it("存档是空树 → 原样读回来（外壳照着走空态），不当坏数据丢掉", () => {
    const { saved } = load(
      JSON.stringify({ seed: 3, tree: { id: "n2", type: "leaf", tabs: [], active: "n1" } }),
    );
    expect(saved).not.toBeNull();
    expect(saved?.seed).toBe(3);
    expect(saved?.tree["tabs"]).toEqual([]);
  });

  // 只修产出侧不管存量，老档案里那个指向幽灵标签的 active 会一路传到将来每一次拖拽与存档
  it("读回来的树交给 normalizeLoaded 收拾一遍，且交出去的就是最终那棵", () => {
    const { saved, normalized } = load(
      JSON.stringify({ tree: { id: "n2", type: "leaf", tabs: [], active: "n1" } }),
    );
    expect(normalized.length).toBe(1);
    expect(normalized[0]).toBe(saved?.tree);
  });

  it("布局模块没有 normalizeLoaded 也不炸——版本错配时树原样交出去", () => {
    const { readLayout } = loadInternals(fakeHostRequire, {
      localStorage: {
        getItem: (): string =>
          JSON.stringify({ tree: { id: "n2", type: "leaf", tabs: [], active: null } }),
      },
    });
    expect(() => readLayout({})).not.toThrow();
    expect(readLayout({})?.tree["id"]).toBe("n2");
  });

  it("没存过 → null（外壳去建默认布局）", () => {
    expect(load(null).saved).toBeNull();
  });

  it.each([
    ["坏 JSON", "{ 这不是 JSON"],
    ["不是对象", JSON.stringify(42)],
    ["没有 tree", JSON.stringify({ seed: 3 })],
    ["tree 不是对象", JSON.stringify({ tree: "leaf" })],
    ["tree 的 type 认不出", JSON.stringify({ tree: { id: "n1", type: "什么玩意" } })],
  ])("%s → 整份丢掉重开默认布局，比猜用户原本想要什么诚实", (_name, raw) => {
    expect(load(raw).saved).toBeNull();
  });

  it("seed 缺席时回落成 1，不让发号器炸在一个 undefined 上", () => {
    const { saved } = load(
      JSON.stringify({ tree: { id: "n2", type: "leaf", tabs: [], active: null } }),
    );
    expect(saved?.seed).toBe(1);
  });
});

describe("窗格不在了：画占位，不是白格", () => {
  // 布局存档里躺的只是一个 kind id。提供它的插件下线之后（没装、没起来、刚被卸掉）那个
  // id 两份清单里都查不到——**不能悄悄回落成第一种**，那会让人保存好的布局无声变样、
  // 还以为是自己记错了。
  it("kind 两份清单里都没有 → 一句说明白的占位，插件回来刷新就复原", () => {
    const { PaneContent } = loadInternals(recordingHostRequire);
    const rendered = PaneContent({
      entry: null, // kindOf 查不到就是 null
      kindId: "star",
      active: true,
      workspace: null,
      instanceKey: "",
      onWindow: (): void => {},
      onTitle: (): void => {},
    });
    expect(rendered.type).toBe("div");
    expect(rendered.props["className"]).toBe("pw-missing");
    const text = (rendered as unknown as { children: unknown[] }).children.join("");
    expect(text).toContain("star");
    expect(text).toContain("不在了");
  });

  it("一个插件都没注册窗格时（kind 是空串）给的是另一句话，不是「窗格『』不在了」", () => {
    const { PaneContent } = loadInternals(recordingHostRequire);
    const rendered = PaneContent({
      entry: null,
      kindId: "",
      active: true,
      workspace: null,
      instanceKey: "",
      onWindow: (): void => {},
      onTitle: (): void => {},
    });
    const text = (rendered as unknown as { children: unknown[] }).children.join("");
    expect(text).toContain("还没有任何插件注册窗格");
  });
});

describe("卡片布局：两格之间留一道 GAP 宽的沟", () => {
  /** 一棵最小的 split 树 */
  const split = (dir: string, ratio: number): Record<string, unknown> => ({
    id: "n1",
    type: "split",
    dir,
    ratio,
    a: { id: "a", type: "leaf", tabs: [], active: null },
    b: { id: "b", type: "leaf", tabs: [], active: null },
  });

  type Rect = { x: number; y: number; w: number; h: number };
  const run = (
    tree: Record<string, unknown>,
    box: Rect,
  ): {
    panes: { node: { id: string }; rect: Rect }[];
    dividers: { dir: string; rect: Rect }[];
  } => {
    const { computeLayout } = loadInternals();
    const panes: { node: { id: string }; rect: Rect }[] = [];
    const dividers: { dir: string; rect: Rect }[] = [];
    computeLayout(tree, box, panes, dividers);
    return { panes, dividers };
  };

  // 用户照 VS Code 1.9x 的圆角布局拍的板：每个格子各是一张卡，卡与卡之间留一道沟露出井色。
  // 上一版是「两格贴紧、热区骑在交界上」——两种都成立，取的观感不同，见 GAP 那段注释。
  it("横向：两格之间正好空出 GAP，分割线整条落在沟里", () => {
    const { GAP } = loadInternals();
    expect(GAP).toBe(8);
    const { panes, dividers } = run(split("row", 0.5), { x: 0, y: 0, w: 1000, h: 600 });
    const [a, b] = panes;
    expect(a?.node.id).toBe("a");
    expect(b?.node.id).toBe("b");
    // 沟正好 GAP：不多不少，两边卡的边缘就是沟的边缘
    expect((b?.rect.x ?? 0) - ((a?.rect.x ?? 0) + (a?.rect.w ?? 0))).toBe(GAP);
    // 拖到 0.5 两格等宽，两格 + 一道沟加起来正好是整块地
    expect(a?.rect.w).toBe(496);
    expect(b?.rect.w).toBe(496);
    expect((a?.rect.w ?? 0) + GAP + (b?.rect.w ?? 0)).toBe(1000);

    // 分割线元素整条落在沟里：左沿贴着 a 的右沿，宽度就是 GAP
    const d = dividers[0];
    expect(d?.dir).toBe("row");
    expect(d?.rect.x).toBe((a?.rect.x ?? 0) + (a?.rect.w ?? 0));
    expect(d?.rect.w).toBe(GAP);
    expect((d?.rect.x ?? 0) + (d?.rect.w ?? 0)).toBe(b?.rect.x);
    expect(d?.rect.h).toBe(600);
  });

  it("纵向同理：上下两格之间也是一道 GAP", () => {
    const { GAP } = loadInternals();
    const { panes, dividers } = run(split("col", 0.25), { x: 0, y: 0, w: 800, h: 400 });
    const [a, b] = panes;
    expect((b?.rect.y ?? 0) - ((a?.rect.y ?? 0) + (a?.rect.h ?? 0))).toBe(GAP);
    expect(a?.rect.h).toBe(98);
    expect(b?.rect.h).toBe(294);
    const d = dividers[0];
    expect(d?.dir).toBe("col");
    expect(d?.rect.y).toBe((a?.rect.y ?? 0) + (a?.rect.h ?? 0));
    expect(d?.rect.h).toBe(GAP);
    expect(d?.rect.w).toBe(800);
  });

  it("带偏移的容器里也一样（嵌套 split 就是这么落进来的）", () => {
    const { GAP } = loadInternals();
    const { panes, dividers } = run(split("row", 0.4), { x: 120, y: 40, w: 500, h: 300 });
    const [a, b] = panes;
    expect(a?.rect.x).toBe(120);
    expect(a?.rect.w).toBe(196.8);
    expect(b?.rect.x).toBe(120 + 196.8 + GAP);
    expect((a?.rect.w ?? 0) + GAP + (b?.rect.w ?? 0)).toBe(500);
    expect(dividers[0]?.rect.x).toBe(120 + 196.8);
  });

  it("ratio 换算前后一致：拖到哪儿，沟就在哪儿", () => {
    const { GAP } = loadInternals();
    for (const ratio of [0.1, 0.3, 0.5, 0.7, 0.9]) {
      const { panes, dividers } = run(split("row", ratio), { x: 0, y: 0, w: 1000, h: 600 });
      const usable = 1000 - GAP;
      expect(Math.abs((panes[0]?.rect.w ?? 0) - usable * ratio)).toBeLessThanOrEqual(1);
      // 沟紧跟在 a 后面，b 紧跟在沟后面——三段拼起来永远是整块地
      expect(dividers[0]?.rect.x).toBe(panes[0]?.rect.w);
      expect((panes[0]?.rect.w ?? 0) + GAP + (panes[1]?.rect.w ?? 0)).toBe(1000);
    }
  });

  // 沟不只在格与格之间：舞台四周也留同样一圈，这样最外面几张卡离窗口边的距离跟卡与卡之间
  // 是同一个数。**左边不跟侧栏分半**——侧栏是宿主的、贴着边、自带 border-right，工作台一个
  // 字都不改，所以舞台自己让满才有一道完整的沟。右边看详情列开没开：开着时那张卡自己让了
  // 一半，中间那 8px 正好是详情那条拖拽把手。
  it("舞台四周缩进：上下左永远 GAP，右边看详情列开没开", () => {
    const withFrame = (sidebar: "open" | "closed", details: "open" | "closed"): Record<string, unknown> => {
      const collapsed = new Set<string>();
      if (sidebar === "closed") collapsed.add("data-sidebar-collapsed");
      if (details === "closed") collapsed.add("data-details-collapsed");
      const frame = { hasAttribute: (name: string): boolean => collapsed.has(name) };
      return { querySelector: (selector: string): unknown => (selector === 'div[class*="_frame"]' ? frame : null) };
    };
    const insetsWith = (documentExtra: Record<string, unknown>): Record<string, number> => {
      const windowOut: Record<string, unknown>[] = [];
      const registered = loadBundle("", false, {}, documentExtra, [], windowOut);
      registered?.factory(fakeHostRequire);
      const internals = windowOut[0]?.["__godPanesWorkbench"] as WorkbenchInternals;
      return internals.stageInsets() as unknown as Record<string, number>;
    };

    // 详情列开着：那张卡自己让了一半，舞台再让一半
    expect(insetsWith(withFrame("open", "open"))).toEqual({ top: 8, right: 4, bottom: 8, left: 8 });
    expect(insetsWith(withFrame("closed", "open"))).toEqual({ top: 8, right: 4, bottom: 8, left: 8 });
    // 详情列关着：那张卡不让边距、把手也不渲染，舞台自己让满
    expect(insetsWith(withFrame("closed", "closed"))).toEqual({ top: 8, right: 8, bottom: 8, left: 8 });
    expect(insetsWith(withFrame("open", "closed"))).toEqual({ top: 8, right: 8, bottom: 8, left: 8 });
    // **左边永远 8**：侧栏开合跟舞台左沿无关，工作台不改侧栏
  });
});

describe("内容层的孩子只增不动", () => {
  // 这是整个 stage 最容易被写坏的一条：React 按 key 复用节点，但 key 的顺序变了它会
  // insertBefore 把 DOM 节点搬位置——而搬动一个 iframe 的 DOM 位置等于让它整个重新加载。
  it("新标签追加在末尾，关掉的就地删除，活着的一个都不换位置", () => {
    const { orderTabs } = loadInternals();
    expect(orderTabs([], ["t1", "t2"])).toEqual(["t1", "t2"]);
    // 布局树里 t3 排到了最前面（往左边拆分），内容层里它仍然追加在末尾
    expect(orderTabs(["t1", "t2"], ["t3", "t1", "t2"])).toEqual(["t1", "t2", "t3"]);
    // 中间那个关掉：剩下两个相对次序不变，React 只做一次删除、不做移动
    expect(orderTabs(["t1", "t2", "t3"], ["t1", "t3"])).toEqual(["t1", "t3"]);
    // 全关光
    expect(orderTabs(["t1"], [])).toEqual([]);
  });
});

describe("组件形态窗格清单的镜子", () => {
  it("服务没到场时是空清单，谁读都不炸", () => {
    const { createViewHub } = loadInternals();
    const hub = createViewHub();
    expect(hub.list()).toEqual([]);
  });

  it("服务到场后转发它的变更，detach 之后退回空清单", () => {
    const { createViewHub } = loadInternals();
    const hub = createViewHub();
    const listeners: (() => void)[] = [];
    const views: unknown[] = [{ id: "star" }];
    let hits = 0;
    hub.subscribe(() => {
      hits += 1;
    });
    const detach = hub.attach({
      list: () => views,
      subscribe: (fn: () => void) => {
        listeners.push(fn);
        return (): void => {};
      },
    });
    expect(hits).toBe(1); // attach 本身就是一次变更
    expect(hub.list()).toEqual(views);
    listeners[0]?.();
    expect(hits).toBe(2);
    detach();
    expect(hub.list()).toEqual([]);
  });

  it("服务面漂移（list 抛错）当成空清单，不该把整个 stage 带崩", () => {
    const { createViewHub } = loadInternals();
    const hub = createViewHub();
    hub.attach({
      list: () => {
        throw new Error("跨包手抄的服务面漂移了");
      },
      subscribe: () => (): void => {},
    });
    expect(hub.list()).toEqual([]);
  });
});

describe("普通界面的第三方业务页签", () => {
  /** 一个 React 元素，`applyBare` 那套假 createElement 造出来的形状 */
  interface El {
    type: unknown;
    props: Record<string, unknown>;
  }

  /**
   * 跑一遍裸页面那条分支，把注册进 `conversation.view` 的那几项掏出来。
   *
   * @param views `paneViews` 此刻的清单
   * @param posted 收下这一趟里 `window.fetch` 发出去的每一条请求（白名单登记走它）
   * @returns 注册项、推一批新组件形态窗格的把手
   */
  function applyBare(
    views: unknown[],
    posted: { url: string; body: unknown }[] = [],
  ): {
    entries: { spec: Record<string, unknown>; render: (props: unknown) => El }[];
    pushViews: (next: unknown[]) => void;
  } {
    const registered = loadBundle("", false, {
      // 白名单登记走 window.fetch——那是门禁能看见「到底登记了没有」的唯一一条缝
      fetch: (url: string, init: { body?: string }): Promise<unknown> => {
        posted.push({ url, body: init?.body === undefined ? null : JSON.parse(init.body) });
        return Promise.resolve({ json: () => Promise.resolve([]) });
      },
    });
    const hostRequire = (name: string): unknown => {
      if (name !== "react") throw new Error(`bundle 问宿主要了没桩过的模块：${name}`);
      return {
        createElement: (type: unknown, props: unknown) => ({ type, props }),
        useState: (initial: unknown) => [initial, (): void => {}],
        // **要真的跑**：白名单登记挂在 useEffect 里，写成空壳就什么都测不到
        useEffect: (factory: () => unknown): void => {
          factory();
        },
        useRef: (initial: unknown) => ({ current: initial }),
        useMemo: (factory: () => unknown) => factory(),
        useCallback: (fn: unknown) => fn,
      };
    };
    const exports = registered?.factory(hostRequire) ?? {};
    const entries: { spec: Record<string, unknown>; render: (props: unknown) => El }[] = [];
    const listeners: (() => void)[] = [];
    const box = { views };
    const ctx = {
      slots: {
        inject: (_name: string, factory: () => unknown): void => {
          factory();
        },
        register: (
          spec: Record<string, unknown>,
          render: (props: unknown) => El,
        ): (() => void) => {
          entries.push({ spec, render });
          return (): void => {
            const at = entries.findIndex((one) => one.spec === spec);
            if (at >= 0) entries.splice(at, 1);
          };
        },
      },
      inject: (deps: string[], callback: (scoped: unknown) => void): void => {
        if (!deps.includes("paneViews")) return;
        callback({
          effect: (factory: () => unknown): void => {
            factory();
          },
          paneViews: {
            list: () => box.views,
            subscribe: (fn: () => void) => {
              listeners.push(fn);
              return (): void => {};
            },
          },
        });
      },
      sessions: {
        list: { getSnapshot: () => ({ byId: {}, ids: [], current: null }), subscribe: () => (): void => {} },
        open: (): void => {},
      },
      layout: { openDetails: (): void => {} },
      effect: (factory: () => unknown): void => {
        factory();
      },
    };
    (exports["apply"] as (c: unknown) => void)(ctx);
    return {
      entries,
      pushViews: (next: unknown[]): void => {
        box.views = next;
        for (const fn of listeners) fn();
      },
    };
  }

  const StarPane = (): null => null;

  /** 一份够 `useSessions(selector)` 用的会话列表快照 */
  const snapshot = (cwd: string): Record<string, unknown> => ({
    current: "s1",
    byId: { s1: { cwd, displayTitle: "甲" } },
    ids: ["s1"],
    phase: "ready",
  });

  /**
   * 把注册进去的那一项渲染到底：外层是本包的 ViewPane / ViewFrame，里面才是第三方组件。
   *
   * @param entry 注册项
   * @param standard 框架标准 props（`useSessions` 那个 selector hook 在这儿）
   * @returns 外层与内层两个元素
   */
  function renderTab(
    entry: { render: (props: unknown) => El },
    standard: Record<string, unknown>,
  ): { outer: El; inner: El } {
    const outer = entry.render(standard);
    const inner = (outer.type as (props: Record<string, unknown>) => El)(outer.props);
    return { outer, inner };
  }

  it("有组件就渲染组件，不套 iframe", () => {
    const bare = applyBare([{ id: "star", label: "星轨", icon: "🪐", component: StarPane }]);
    const star = bare.entries.find((one) => one.spec["id"] === "god-pane:star");
    expect(star).toBeDefined();
    if (star === undefined) return;
    const { inner } = renderTab(star, {
      sessionId: "s1",
      useSessions: (select: (s: unknown) => unknown) => select(snapshot("D:\\work")),
    });
    expect(inner.type).toBe(StarPane);
    expect(inner.props["title"]).toBe("星轨");
  });

  // 这一条是联调实测提出来的缺口：普通界面这一侧当年给组件传的 cwd 写死 null，星轨在
  // 普通界面就不跟会话。页签本来就在 session 座里，标准 props 有 useSessions，自己读就是了。
  it("组件形态页签跟随会话：cwd 走 useSessions，变了就 POST 登记白名单", () => {
    const posted: { url: string; body: unknown }[] = [];
    const bare = applyBare([{ id: "star", label: "星轨", icon: "🪐", component: StarPane }], posted);
    const star = bare.entries.find((one) => one.spec["id"] === "god-pane:star");
    expect(star).toBeDefined();
    if (star === undefined) return;

    const first = renderTab(star, {
      sessionId: "s1",
      useSessions: (select: (s: unknown) => unknown) => select(snapshot("D:\\work")),
    });
    expect(first.inner.props["cwd"]).toBe("D:\\work");
    expect(first.inner.props["sessionId"]).toBe("s1");
    // 组件的 Node 半照样吃 root 参数、照样查白名单——所以交出 cwd 之前先登记
    const admits = posted.filter((one) => one.url === "/panes/workspaces");
    expect(admits.length).toBe(1);
    expect(admits[0]?.body).toEqual({ root: "D:\\work" });

    // 会话列表一动就重渲染一次，值没变不该再 POST（那个列表标题变了、某个会话在跑都通知）
    renderTab(star, {
      sessionId: "s1",
      useSessions: (select: (s: unknown) => unknown) => select(snapshot("D:\\work")),
    });
    expect(posted.filter((one) => one.url === "/panes/workspaces").length).toBe(1);

    // 真换了会话才再登记一次，组件也拿到新 cwd
    const next = renderTab(star, {
      sessionId: "s1",
      useSessions: (select: (s: unknown) => unknown) => select(snapshot("D:\\other")),
    });
    expect(next.inner.props["cwd"]).toBe("D:\\other");
    const again = posted.filter((one) => one.url === "/panes/workspaces");
    expect(again.length).toBe(2);
    expect(again[1]?.body).toEqual({ root: "D:\\other" });
  });

  it("还没有当前会话时 cwd 是 null，不登记——没有文件夹的信号没有意义", () => {
    const posted: { url: string; body: unknown }[] = [];
    const bare = applyBare([{ id: "star", label: "星轨", icon: "🪐", component: StarPane }], posted);
    const star = bare.entries.find((one) => one.spec["id"] === "god-pane:star");
    if (star === undefined) throw new Error("星轨那一项没注册上");
    const { inner } = renderTab(star, {
      sessionId: null,
      useSessions: (select: (s: unknown) => unknown) => select({ current: null, byId: {}, ids: [] }),
    });
    expect(inner.props["cwd"]).toBeNull();
    expect(posted.filter((one) => one.url === "/panes/workspaces")).toEqual([]);
  });

  it("普通界面没有格子标题栏，但 onTitle 照给一个函数——消费方不必为这一处写分支", () => {
    const bare = applyBare([{ id: "star", label: "星轨", icon: "🪐", component: StarPane }]);
    const star = bare.entries.find((one) => one.spec["id"] === "god-pane:star");
    if (star === undefined) throw new Error("星轨那一项没注册上");
    const { inner } = renderTab(star, {
      sessionId: "s1",
      useSessions: (select: (s: unknown) => unknown) => select(snapshot("D:\\work")),
    });
    const onTitle = inner.props["onTitle"];
    expect(typeof onTitle).toBe("function");
    expect(() => (onTitle as (t: string) => void)("报了也没地方显示")).not.toThrow();
    // 恒是同一个函数引用：组件会把它写进 useEffect 的依赖表
    const again = renderTab(star, {
      sessionId: "s1",
      useSessions: (select: (s: unknown) => unknown) => select(snapshot("D:\\work")),
    });
    expect(again.inner.props["onTitle"]).toBe(onTitle);
  });

  it("组件形态零 iframe：外层是本包的挂载壳，里面直接就是第三方组件", () => {
    const bare = applyBare([{ id: "star", label: "星轨", icon: "🪐", component: StarPane }]);
    const star = bare.entries.find((one) => one.spec["id"] === "god-pane:star");
    if (star === undefined) throw new Error("星轨那一项没注册上");
    const { outer, inner } = renderTab(star, {
      sessionId: "s1",
      useSessions: (select: (s: unknown) => unknown) => select(snapshot("D:\\work")),
    });
    expect(outer.type).not.toBe("iframe");
    expect(inner.type).toBe(StarPane);
  });

  it("晚到的组件形态也要出现——不必刷新页面", () => {
    const bare = applyBare([]);
    expect(bare.entries.some((one) => one.spec["id"] === "god-pane:star")).toBe(false);
    bare.pushViews([{ id: "star", label: "星轨", icon: "🪐", component: StarPane }]);
    expect(bare.entries.some((one) => one.spec["id"] === "god-pane:star")).toBe(true);
  });

  it("重建时整批换掉，不会把同一个窗格挂成两个页签", () => {
    const bare = applyBare([{ id: "star", label: "星轨", icon: "🪐", component: StarPane }]);
    bare.pushViews([{ id: "star", label: "星轨改了名", icon: "🪐", component: StarPane }]);
    const stars = bare.entries.filter((one) => one.spec["id"] === "god-pane:star");
    expect(stars.length).toBe(1);
    const label = stars[0]?.spec["label"] as (() => string) | undefined;
    expect(label?.()).toBe("星轨改了名");
  });
});
