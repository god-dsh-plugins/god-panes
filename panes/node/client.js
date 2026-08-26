/**
 * god-dsh-panes 的浏览器半：提供 `paneViews` 服务——**组件形态窗格的登记处**。
 *
 * ## 为什么会有第二种窗格形态
 *
 * Node 侧的 `panes.register`（`node/panes/registry.ts`）登记的是**静态页形态**：
 * `{ id, label, icon, src, … }`，外壳拿 `src` 塞进一个 iframe。那条路对第三方最友好
 * ——插件写自己的 HTML 页面，一行宿主代码都不吃。
 *
 * 但它有个天花板：门外的静态页**永远拿不到宿主的平台模块**（`react` /
 * `@deepseek-ai/dsh-client-ui-primitives` / `dsh-client-ui-slots` 那几个种子词只共享给
 * 模块表里的 client 半）。所以静态页里的按钮、弹窗、配色只能自己再画一套，跟宿主永远
 * 差一口气，明暗主题也要各自对齐。
 *
 * v2 的外壳搬进了 runtime（`god-pane-native-views` 的 `?pane=workbench`），于是格子里
 * 可以直接渲染一个 **React 组件**——零 iframe、跟宿主同一棵树、同一批 primitives。
 * 这个文件就是那条路的登记处。
 *
 * ## 两种形态怎么相遇
 *
 * ```text
 * 静态页形态   Node 半  panes.register({ id, src, … })   → 外壳用 iframe 装
 * 组件形态     浏览器半 paneViews.register({ id, component, … }) → 外壳直接渲染
 * ```
 *
 * **同一个 `id` 两边都有时，外壳优先组件形态**（判定归外壳，不归这里）。所以第三方可以
 * 两边都登记：装了 v2 外壳就走组件、老外壳或独立打开就走页面，一份 id 两条腿。
 *
 * ## 这个文件是手写的模块表条目
 *
 * 不经打包器，也没有 `import`——`window.__ModuleLoader__.load` 收下一个 factory，宿主
 * 传进来的那个参数是**宿主自己的模块表**，不是 Node 的 require，不能靠 npm 补依赖。
 * 本文件一个宿主模块都不要（服务面是纯 JS），所以 factory 干脆不收参数。
 */

window.__ModuleLoader__.load({
  id: "god-dsh-panes",
  factory: () => {
    /** @type {{ exports: Record<string, unknown> }} */
    const module = { exports: {} };
    const exports = module.exports;
    Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });

    /**
     * id 的取值范围跟 Node 侧那份注册表**一模一样**（`node/panes/registry.ts`）：
     * 两种形态共用一个命名空间——外壳要靠 id 把它们对上号，一边允许大写另一边不允许
     * 就会出现「明明登记了却对不上」的静默错位。
     */
    const ID_PATTERN = /^[a-z0-9][a-z0-9-]*$/;

    /**
     * 校验一份组件形态描述符，顺便把它规范化。
     *
     * **收到的东西一律当 unknown 校验**，理由跟 Node 侧那份一字不差：消费方跟本包之间
     * 只有 cordis 的服务名相遇、没有 npm 依赖，对面那份类型是手抄的，手抄就会漂移，而
     * 静态类型在跨包这条缝上拦不住任何东西。错了当场抛人话，比让一个字段缺失的窗格
     * 安静地进到工作台里强——那种错的表现是「点了那一格什么都不显示」。
     *
     * @param {unknown} candidate 消费方给的描述符
     * @returns {{ id: string, label: string, icon: any, component: Function,
     *             description?: string, group: "native" | "third" }} 规范化后的那份
     */
    function assertView(candidate) {
      if (candidate === null || typeof candidate !== "object") {
        throw new Error("组件形态窗格的描述符得是一个对象");
      }
      const raw = /** @type {Record<string, unknown>} */ (candidate);
      const id = text(raw.id, "id");
      const label = text(raw.label, "label");
      const icon = assertIcon(raw.icon, id);
      if (!ID_PATTERN.test(id)) {
        throw new Error(`组件形态窗格 id "${id}" 不合法：只能用小写字母、数字和连字符，且以字母数字开头`);
      }
      // component 是这条路的全部内容——它就是外壳要渲染的那个 React 组件。
      // React 的函数组件与 class 组件都是 function，`typeof` 一条就够
      if (typeof raw.component !== "function") {
        throw new Error(`组件形态窗格 "${id}" 的 component 得是一个 React 组件（函数）`);
      }
      if (raw.group !== undefined && raw.group !== "native" && raw.group !== "third") {
        throw new Error(`组件形态窗格 group ${JSON.stringify(raw.group)} 不认识：现在是 "native" / "third" 两种`);
      }
      // 静态页形态那边有的 src，这边**不认**：给了多半是把两种形态的描述符写混了，
      // 静默收下会让人以为「我明明写了 src 怎么没用上」
      if (raw.src !== undefined) {
        throw new Error(`组件形态窗格 "${id}" 不该带 src：静态页形态走 Node 侧的 panes.register`);
      }
      const view = {
        id,
        label,
        icon,
        component: raw.component,
        group: raw.group === "native" ? "native" : "third",
      };
      // 分条赋值而不是给 description 塞 undefined：「有这个键但值是 undefined」跟
      // 「没这个键」在下游是两回事（外壳按 `typeof === "string"` 判要不要画那行小字）
      if (raw.description !== undefined) view.description = text(raw.description, "description");
      return view;
    }

    /**
     * 校验组件形态的 `icon`。**三种形状都放行**：
     *
     * | 写法 | 渲染成 |
     * |---|---|
     * | `{ host: "IconChecklistOutline14" }` | 宿主图标集里那枚线框 SVG |
     * | React 元素 / 组件 | 原样渲染——**只有这条路能给**，静态页形态那边要过 HTTP |
     * | 字符串（emoji / 单字） | 一段文本。老描述符零改动照样能用 |
     *
     * 契约正本在 `docs/base/pane-views.md`；`{ host }` 那个名字认不认得出来是**外壳**的事
     * （认不出就回退成问号图标并 warn 一次），这里只管形状——登记处根本拿不到 primitives。
     *
     * @param {unknown} value 消费方给的 icon
     * @param {string} id 这个窗格的 id，进报错原话
     * @returns {any} 校验通过的那份，原样交出去
     */
    function assertIcon(value, id) {
      if (typeof value === "string") {
        if (value.trim() === "") {
          throw new Error(`组件形态窗格 "${id}" 的 icon 是空串：要么给字符，要么给 { host } / React 元素`);
        }
        return value;
      }
      // 组件（函数）与元素（带 $$typeof 的对象）都收
      if (typeof value === "function") return value;
      if (value !== null && typeof value === "object" && !Array.isArray(value)) {
        const host = /** @type {Record<string, unknown>} */ (value).host;
        if (typeof host === "string" && host.trim() !== "") return { host };
        if (/** @type {Record<string, unknown>} */ (value).$$typeof !== undefined) return value;
      }
      throw new Error(
        `组件形态窗格 "${id}" 的 icon 得是 { host: "宿主图标名" }、一个 React 元素 / 组件，或者一个字符串（emoji）`,
      );
    }

    /**
     * @param {unknown} value 待校验的值
     * @param {string} field 字段名，进报错原话
     * @returns {string} 校验通过的那个串
     */
    function text(value, field) {
      if (typeof value !== "string" || value.trim() === "") {
        throw new Error(`组件形态窗格描述符的 ${field} 得是非空字符串`);
      }
      return value;
    }

    /**
     * 组件形态窗格的登记处。
     *
     * 比 Node 侧那份多一个 `subscribe`：**工作台的窗格清单要跟着变**。第三方的 client 半
     * 是各自的 fiber 起来时才注册的，谁先谁后不定，外壳挂载那一刻很可能一个都还没到；
     * 没有订阅的话晚到的窗格要刷新页面才看得见——而这一整套的卖点就是不用刷新。
     *
     * @returns {{ register: (kind: unknown) => () => void, list: () => object[],
     *             subscribe: (fn: () => void) => () => void }} 服务面
     */
    function createPaneViews() {
      /** 用 Map：注册与注销都按 id 走，而 list 要保序——Map 天然保插入序 */
      const views = new Map();
      const listeners = new Set();
      // 回调里可能顺手注销一个窗格、也可能顺手退订自己（两者都在改集合），所以先拷一份
      // 再遍历——直接遍历 Set 的话，边遍历边增删的行为是规范里那套绕人的规则，不该赌
      const emit = () => {
        // oxlint-disable-next-line unicorn/no-useless-spread -- 这份拷贝就是快照本身，不是多余
        for (const fn of [...listeners]) fn();
      };

      return {
        register(candidate) {
          const view = assertView(candidate);
          if (views.has(view.id)) {
            // 不静默覆盖：两个插件抢同一个 id 是开发期错误，安静地让后者赢会变成
            // 「装了 B 之后 A 的窗格莫名其妙变了内容」，查起来毫无线索
            throw new Error(`组件形态窗格 id "${view.id}" 已经被注册过了`);
          }
          views.set(view.id, view);
          emit();
          return () => {
            // 按值比对再删：同一个 id 被注销后又被别人注册上，这个迟到的 disposer
            // 不该把别人的那份删掉
            if (views.get(view.id) !== view) return;
            views.delete(view.id);
            emit();
          };
        },
        list() {
          return [...views.values()];
        },
        subscribe(fn) {
          if (typeof fn !== "function") {
            throw new TypeError("paneViews.subscribe 要一个函数");
          }
          listeners.add(fn);
          return () => {
            listeners.delete(fn);
          };
        },
      };
    }

    exports.name = "god-dsh-panes";

    /**
     * 这一半**一个宿主服务都不碰**，所以 `inject` 是空的——客户端 cordis 对未声明的服务
     * 是抛错，但反过来「声明了却不用」只是白等一场。空着最省事，也最不容易在别人没装
     * 某个包时把整个 fiber 拖成 PENDING。
     */
    exports.inject = [];

    /**
     * @param {any} ctx 客户端根上下文
     */
    exports.apply = (ctx) => {
      // 协议名不带包前缀：cordis 客户端服务名就是消费方 `ctx.inject(["paneViews"])`
      // 里写的那个字符串，跨包相遇全靠它对上
      ctx.provide("paneViews", createPaneViews());
    };

    return module.exports;
  },
});
