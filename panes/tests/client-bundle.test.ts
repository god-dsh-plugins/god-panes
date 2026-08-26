/**
 * `paneViews`（组件形态窗格登记处）的门禁，外加 client bundle 的可加载性。
 *
 * 两件事钉在这一个文件里：
 *
 * 1. **这份 bundle 丢进浏览器能不能把自己注册进模块表**——手写的模块表条目不经打包器，
 *    一个模板字符串被注释里的反引号截断就能让 `__ModuleLoader__.load` 根本不被调用，
 *    而 `node --check` 照样绿（那是 native-views 那边一次真事故的教训，写法照抄）
 * 2. **服务面的行为**：注册 / 注销 / 订阅 / 逐字段校验。这一套是跨仓契约——星轨、图那些
 *    组件形态窗格在别的仓里，靠服务名相遇，改坏了对面只会「那一格什么都不显示」
 *
 * 替身**按浏览器规则挑剔**：没桩到的 API 以 TypeError 失败，那正是「这段代码在浏览器里
 * 会炸」的信号，不该被一个万能 Proxy 吞掉。
 */

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const CLIENT_PATH = join(dirname(fileURLToPath(import.meta.url)), "..", "node", "client.js");

/** ModuleLoader 收到的那份注册。`factory` 是懒的——`load` 只登记，不执行 */
interface Registration {
  id: string;
  factory: (hostRequire: (name: string) => unknown) => Record<string, unknown>;
}

/** `paneViews` 的服务面，本仓这一侧手抄一份用来断言 */
interface PaneViews {
  register(kind: unknown): () => void;
  list(): {
    id: string;
    label: string;
    /** 三种形状：`{ host }` / React 元素或组件 / 普通字符串，见 assertIcon */
    icon: unknown;
    component: unknown;
    group: string;
    description?: string;
  }[];
  subscribe(fn: () => void): () => void;
}

/**
 * 把 client.js 当普通脚本吃一遍——**跟浏览器同一种吃法**。
 *
 * 不走 `import`：这份文件不是 ESM，浏览器就是当 classic script 执行的；用 import 测的
 * 不是同一件事，尤其「模板字符串被截断」那类错，import 那条路根本走不到。
 *
 * @returns 那份注册；bundle 没调 load 就是 null
 */
function loadBundle(): Registration | null {
  const code = readFileSync(CLIENT_PATH, "utf8");
  let registered: Registration | null = null;
  const fakeWindow = {
    __ModuleLoader__: {
      load(entry: Registration): void {
        registered = entry;
      },
    },
  };
  // oxlint-disable-next-line typescript/no-implied-eval -- 这正是本测试要复刻的浏览器加载方式
  const run = new Function("window", code) as (w: unknown) => void;
  run(fakeWindow);
  return registered;
}

/**
 * 跑一遍 factory + apply，把 `ctx.provide` 收到的那份服务掏出来。
 *
 * @returns 服务面与它被 provide 时用的名字
 */
function provideService(): { name: string | null; service: PaneViews } {
  const registered = loadBundle();
  // 本包这一半一个宿主模块都不要，factory 收到的 require 一次都不该被调用
  const exports = registered?.factory(() => {
    throw new Error("panes 的 client 半不该问宿主要任何模块");
  }) ?? {};
  const box: { name: string | null; service: PaneViews | null } = { name: null, service: null };
  const ctx = {
    provide: (name: string, value: PaneViews): void => {
      box.name = name;
      box.service = value;
    },
  };
  (exports["apply"] as (c: unknown) => void)(ctx);
  if (box.service === null) throw new Error("apply 没有 provide 出 paneViews");
  return { name: box.name, service: box.service };
}

/** 一份合法的组件形态描述符，各条用例在它基础上改一处 */
const okView = (patch: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: "star",
  label: "星轨",
  icon: "🪐",
  component: (): null => null,
  ...patch,
});

describe("panes client bundle", () => {
  it("顶层执行完必须把自己注册进模块表", () => {
    const registered = loadBundle();
    expect(registered).not.toBeNull();
    expect(registered?.id).toBe("god-dsh-panes");
  });

  it("factory 跑得通，inject 是空的（这一半一个宿主服务都不碰）", () => {
    const registered = loadBundle();
    const exports = registered?.factory(() => {
      throw new Error("不该要模块");
    }) ?? {};
    expect(exports["inject"]).toEqual([]);
    expect(typeof exports["apply"]).toBe("function");
  });

  it("apply 把服务 provide 成 paneViews——协议名不带包前缀，跨包相遇全靠它", () => {
    const { name, service } = provideService();
    expect(name).toBe("paneViews");
    expect(typeof service.register).toBe("function");
    expect(typeof service.list).toBe("function");
    expect(typeof service.subscribe).toBe("function");
  });
});

describe("paneViews.register", () => {
  it("登记一份 → list 里出现，注销函数一调就消失", () => {
    const { service } = provideService();
    const off = service.register(okView());
    expect(service.list().map((one) => one.id)).toEqual(["star"]);
    off();
    expect(service.list()).toEqual([]);
  });

  it("group 缺省是 third，description 不写就没有那个键", () => {
    const { service } = provideService();
    service.register(okView());
    const [view] = service.list();
    expect(view?.group).toBe("third");
    // 「有这个键但值是 undefined」跟「没这个键」在外壳那边是两回事
    expect(view !== undefined && "description" in view).toBe(false);
  });

  it("撞 id 当场抛，不静默覆盖", () => {
    const { service } = provideService();
    service.register(okView());
    expect(() => service.register(okView({ label: "另一个" }))).toThrow(/已经被注册过了/);
  });

  // icon 三种形状都放行。字符串那一档**保留是为了老描述符零改动照样能用**——第三方仓不该
  // 因为我们换了图标风格就必须同步发版；React 元素 / 组件那一档**只有这条路能给**，
  // 静态页形态那边要过一趟 HTTP，函数和元素都序列化不过去。
  it.each([
    ["宿主图标名", { host: "IconSparkle16" }],
    ["React 组件（函数）", (): null => null],
    ["React 元素（带 $$typeof）", { $$typeof: Symbol.for("react.element"), type: "svg" }],
    ["emoji 字符串", "🪐"],
  ])("icon 收 %s", (_name, icon) => {
    const { service } = provideService();
    service.register(okView({ icon }));
    expect(service.list()[0]?.icon).toEqual(icon);
  });

  it("迟到的注销函数不会误删同 id 的新登记", () => {
    const { service } = provideService();
    const off = service.register(okView());
    off();
    service.register(okView({ label: "新的那份" }));
    off(); // 迟到一步的旧 disposer
    expect(service.list().map((one) => one.label)).toEqual(["新的那份"]);
  });

  // 跨包只有服务名相遇、没有 npm 依赖，对面那份类型是手抄的——把关全在运行期
  it.each([
    ["描述符不是对象", 42, /得是一个对象/],
    ["缺 id", okView({ id: undefined }), /id 得是非空字符串/],
    ["缺 label", okView({ label: "" }), /label 得是非空字符串/],
    ["缺 icon", okView({ icon: undefined }), /icon 得是 \{ host/],
    // 空串是「给了但等于没给」——比 undefined 更该说清楚，不然人会盯着自己那行 icon: "" 发呆
    ["icon 是空串", okView({ icon: "" }), /icon 是空串/],
    ["icon 给了个空对象", okView({ icon: {} }), /icon 得是 \{ host/],
    ["icon 的 host 不是字符串", okView({ icon: { host: 42 } }), /icon 得是 \{ host/],
    ["id 带大写", okView({ id: "Star" }), /不合法/],
    ["component 不是函数", okView({ component: "<div/>" }), /component 得是一个 React 组件/],
    ["group 不认识", okView({ group: "别的" }), /group .* 不认识/],
    ["带了 src", okView({ src: "/pane-star" }), /不该带 src/],
    ["description 是空串", okView({ description: "" }), /description 得是非空字符串/],
  ])("%s → 抛人话", (_name, candidate, pattern) => {
    const { service } = provideService();
    expect(() => service.register(candidate)).toThrow(pattern as RegExp);
  });
});

describe("paneViews.subscribe", () => {
  // 第三方的 client 半各自是一个 fiber，谁先谁后不定——外壳挂载那一刻很可能一个窗格都
  // 还没到。没有订阅的话晚到的要刷新页面才看得见，而这一整套的卖点就是不用刷新。
  it("注册与注销都通知订阅者，退订之后不再收", () => {
    const { service } = provideService();
    let hits = 0;
    const off = service.subscribe(() => {
      hits += 1;
    });
    const offView = service.register(okView());
    expect(hits).toBe(1);
    offView();
    expect(hits).toBe(2);
    off();
    service.register(okView());
    expect(hits).toBe(2);
  });

  it("回调里顺手注销一个窗格不会把这一轮遍历搅坏", () => {
    const { service } = provideService();
    const offStar = service.register(okView());
    let hits = 0;
    service.subscribe(() => {
      hits += 1;
      if (hits === 1) offStar();
    });
    expect(() => service.register(okView({ id: "dialogram", label: "图" }))).not.toThrow();
    expect(service.list().map((one) => one.id)).toEqual(["dialogram"]);
  });

  it("subscribe 收到的不是函数 → 当场 TypeError", () => {
    const { service } = provideService();
    expect(() => service.subscribe(null as unknown as () => void)).toThrow(TypeError);
  });
});
