/**
 * 窗格注册表的门禁。
 *
 * 这是 panes 对外那唯一一个服务面的契约。消费方跟本包之间只有 cordis 的服务名相遇、
 * 没有 npm 依赖，它那份描述符类型是手抄的——静态类型在跨包这条缝上拦不住任何东西，
 * 所有把关都落在运行期这一层。所以每条拒绝理由都钉一个用例。
 */

import { describe, expect, it } from "vitest";
import { createPaneRegistry } from "../node/panes/registry.ts";

// 描述符带 group 字段是当前契约（缺省 "third"）；断言里 good 补上它，注册后清单返回
// 恒带 group（registry.ts 的 assertKind 对缺省 group 补 "third"）
const good = { id: "notes", label: "笔记", icon: "📝", src: "/my-notes", group: "third" };

describe("注册与注销", () => {
  it("注册之后就能在清单里查到", () => {
    const registry = createPaneRegistry();
    registry.register(good);
    expect(registry.list()).toEqual([good]);
  });

  it("register 返回的注销函数一调就把它摘掉", () => {
    const registry = createPaneRegistry();
    const off = registry.register(good);
    off();
    expect(registry.list()).toEqual([]);
  });

  it("清单按注册顺序排，不是按 id 排", () => {
    const registry = createPaneRegistry();
    registry.register({ ...good, id: "zzz" });
    registry.register({ ...good, id: "aaa" });
    expect(registry.list().map((k) => k.id)).toEqual(["zzz", "aaa"]);
  });

  it("注销一个不影响另一个", () => {
    const registry = createPaneRegistry();
    const off = registry.register({ ...good, id: "one" });
    registry.register({ ...good, id: "two" });
    off();
    expect(registry.list().map((k) => k.id)).toEqual(["two"]);
  });

  it("迟到的注销函数不会误删同 id 的新注册——插件重载时就是这个顺序", () => {
    const registry = createPaneRegistry();
    const off = registry.register(good);
    off();
    registry.register(good); // 新的一份占了同一个 id
    off(); // 旧 disposer 又被调了一次
    expect(registry.list()).toHaveLength(1);
  });

  it("重复调注销是无害的", () => {
    const registry = createPaneRegistry();
    const off = registry.register(good);
    off();
    expect(() => {
      off();
    }).not.toThrow();
  });

  it("从前保留的那七个 id 现在能注册了——DSH 界面那几种自己也走这条路", () => {
    // 这里曾有一张保留 id 表挡着它们，前提是「内置那几种不走注册」。现在它们归
    // god-pane-host，用的是跟第三方一模一样的 register，那张表就没有存在理由了。
    const registry = createPaneRegistry();
    for (const id of ["chat", "trajectory", "composer", "details", "sidebar", "full", "contract"]) {
      expect(() => registry.register({ ...good, id })).not.toThrow();
    }
    expect(registry.list()).toHaveLength(7);
  });

  it("标了 slot 的窗格，那个字段留在清单里——外壳按它找左栏装什么，不认具体 id", () => {
    const registry = createPaneRegistry();
    registry.register({ ...good, slot: "side" });
    expect(registry.list()[0]?.slot).toBe("side");
  });

  it("没标 slot 时结果里根本没有这个键，不是一个值为 undefined 的键", () => {
    const registry = createPaneRegistry();
    registry.register(good);
    expect(Object.hasOwn(registry.list()[0] ?? {}, "slot")).toBe(false);
  });
});

describe("拒绝的理由", () => {
  it("id 撞上已注册的就抛错，不静默覆盖", () => {
    const registry = createPaneRegistry();
    registry.register(good);
    expect(() => registry.register({ ...good, label: "另一个" })).toThrow(/已经被注册过/);
  });

  it("不认识的 slot 取值当场拦——静默丢掉会让人对着「我标了怎么没进左栏」发呆", () => {
    const registry = createPaneRegistry();
    expect(() => registry.register({ ...good, slot: "bottom" })).toThrow(/slot/);
  });

  for (const field of ["id", "label", "icon", "src"]) {
    it(`缺 ${field} 就抛错，指名道姓说缺哪个`, () => {
      const registry = createPaneRegistry();
      const broken = Object.fromEntries(Object.entries(good).filter(([key]) => key !== field));
      expect(() => registry.register(broken)).toThrow(new RegExp(field));
    });
  }

  it("空字符串跟缺席一个待遇", () => {
    const registry = createPaneRegistry();
    expect(() => registry.register({ ...good, label: "   " })).toThrow(/label/);
  });

  // icon 两种形状：宿主图标名（推荐）与普通字符串（emoji，**保留是为了老描述符零改动
  // 照样能用**）。函数与 React 元素在这条路上一律拒收：这份描述符要经 /panes/kinds 走
  // HTTP，JSON.stringify 会把函数整个丢掉、把元素打成一坨没法渲染的对象。
  it("icon 收宿主图标名，原样进清单", () => {
    const registry = createPaneRegistry();
    registry.register({ ...good, icon: { host: "IconSparkle16" } });
    expect(registry.list()[0]?.icon).toEqual({ host: "IconSparkle16" });
  });

  it("icon 给函数 / React 元素一律拒收——那条路要过 HTTP，序列化不过去", () => {
    const registry = createPaneRegistry();
    expect(() => registry.register({ ...good, icon: (): null => null })).toThrow(/icon/);
    expect(() => registry.register({ ...good, icon: { $$typeof: Symbol.for("react.element") } })).toThrow(/icon/);
    expect(() => registry.register({ ...good, icon: { host: "" } })).toThrow(/icon/);
    expect(() => registry.register({ ...good, icon: ["IconSparkle16"] })).toThrow(/icon/);
  });

  it("不是对象就抛错", () => {
    const registry = createPaneRegistry();
    expect(() => registry.register("notes")).toThrow(/对象/);
    expect(() => registry.register(null)).toThrow(/对象/);
  });

  it("id 里有大写或空格就抛错——它要进 URL 和布局树", () => {
    const registry = createPaneRegistry();
    expect(() => registry.register({ ...good, id: "My Notes" })).toThrow(/不合法/);
  });

  it("src 指向站外就抛错——外壳校验同源，那个窗格会加载得出来却收发不了任何消息", () => {
    const registry = createPaneRegistry();
    expect(() => registry.register({ ...good, src: "https://example.com/x" })).toThrow(/绝对路径/);
  });

  it("协议相对地址（//host/x）同样拒绝——它也会跑到别的源上去", () => {
    const registry = createPaneRegistry();
    expect(() => registry.register({ ...good, src: "//evil.example/x" })).toThrow(/绝对路径/);
  });

  it("相对路径拒绝——外壳是拿它当 iframe 地址用的，相对谁不确定", () => {
    const registry = createPaneRegistry();
    expect(() => registry.register({ ...good, src: "my-notes" })).toThrow(/绝对路径/);
  });

  it("被拒的那一个不会留在清单里", () => {
    const registry = createPaneRegistry();
    expect(() => registry.register({ ...good, src: "https://example.com" })).toThrow();
    expect(registry.list()).toEqual([]);
  });
});
