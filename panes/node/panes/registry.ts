/**
 * 窗格注册表：别的插件往这里报一个自制窗格，外壳就能在菜单里列出它。
 *
 * 这一层不认识 cordis，也不认识 HTTP——`plugin/index.ts` 把它 `ctx.provide` 出去当服务，
 * 路由那边调 `list()` 出清单。所以整块逻辑能直接测。
 *
 * **收到的东西一律当 unknown 校验。** 消费方跟本包之间只有 cordis 的服务名相遇、没有 npm
 * 依赖，它那份 `PaneKind` 类型是手抄的——手抄就会漂移，而静态类型在跨包这条缝上拦不住
 * 任何东西。错了当场抛人话，比让一个字段缺失的窗格安静地进到菜单里强。
 */

/**
 * 标签栏与菜单上的小图标。**静态页形态只有这两种形状**：
 *
 * - `{ host: "IconPlusOutline16" }` —— 宿主图标集里的一枚（`ui-primitives` 再导出的那批
 *   `Icon*`）。线框 SVG、跟着 `currentColor` 走，跟整个界面一个气质。**推荐这种**
 * - 普通字符串 —— emoji 或单字，外壳渲染成文本。**保留是为了老描述符零改动照样能用**
 *
 * 为什么没有「给个 React 元素」那一档：这份描述符要经 `/panes/kinds` 走一趟 HTTP，
 * **必须可序列化**，函数和元素都过不去。要给元素得走组件形态（浏览器侧的
 * `paneViews.register`，见 `docs/base/pane-views.md`）。
 */
export type PaneIcon = string | { host: string };

/** 一个窗格的描述符。前四个必填，slot 可选 */
export interface PaneKind {
  /** 唯一标识。会进布局树、也会进 URL，所以只允许小写字母数字和连字符 */
  id: string;
  /** 菜单与标签栏上显示的名字 */
  label: string;
  /** 标签栏上的小图标，见 {@link PaneIcon} */
  icon: PaneIcon;
  /** 页面地址。**必须是本实例的绝对路径**，理由见 assertKind */
  src: string;
  /**
   * 可选一句描述：「＋ 打开其他服务」弹窗里显示在名称下的一行小字。缺省则不显示。
   */
  description?: string;
  /**
   * 菜单分组：`"native"`（DSH 界面裁出来的原生窗格）还是 `"third"`（第三方自制窗格）。
   * 缺省 `"third"`——外壳只认这个字段分组、不认任何具体 id，第三方插件不写也能正确落组。
   */
  group?: "native" | "third";
  /**
   * 想占外壳的哪个固定位置。现在只有 `"side"`（左栏）一种；不填就是普通窗格，
   * 拖进格子里用。
   *
   * 有这个字段，外壳才能**不认识任何具体 id**——否则「左栏装会话列表」就得把
   * 某个插件的 id 写死在外壳里，那正是这次拆分要拆掉的东西。
   */
  slot?: "side";
}

export interface PaneRegistry {
  /**
   * 报一个窗格。
   *
   * @returns 注销函数。消费方该把它作为 `ctx.effect` 的返回值交出去，插件卸载时自动撤
   */
  register(kind: unknown): () => void;
  /** 当前在册的窗格，按注册顺序 */
  list(): PaneKind[];
}

// 这里曾有一张保留 id 表，占着 chat / trajectory / sidebar 那几个名字，因为当时
// 「内置那几种不走注册这条路」。现在它们走了——DSH 界面那几种归 god-pane-host，用的
// 是跟第三方一模一样的 register。**一张专门挡自己人的表，在自己人要走这条路之后就
// 没有存在理由了**，撞名交给下面那条「已经被注册过了」管，先到先得、后到报错。

const ID_PATTERN = /^[a-z0-9][a-z0-9-]*$/;

export function createPaneRegistry(): PaneRegistry {
  /** 用 Map 不用数组：注册与注销都按 id 走，而 list 要保序——Map 天然保插入序 */
  const kinds = new Map<string, PaneKind>();

  return {
    register(candidate: unknown): () => void {
      const kind = assertKind(candidate);
      if (kinds.has(kind.id)) {
        // 不静默覆盖：两个插件抢同一个 id 是开发期错误，安静地让后者赢会变成
        // 「装了 B 之后 A 的窗格莫名其妙变了内容」，查起来毫无线索
        throw new Error(`窗格 id "${kind.id}" 已经被注册过了`);
      }
      kinds.set(kind.id, kind);
      return () => {
        // 按值比对再删：同一个 id 被注销后又被别人注册上，这个迟到的 disposer
        // 不该把别人的那份删掉
        if (kinds.get(kind.id) === kind) kinds.delete(kind.id);
      };
    },
    list(): PaneKind[] {
      return [...kinds.values()];
    },
  };
}

/** 校验形状，顺便把 unknown 收窄成 PaneKind */
function assertKind(candidate: unknown): PaneKind {
  if (candidate === null || typeof candidate !== "object") {
    throw new Error("窗格描述符得是一个对象");
  }
  const raw = candidate as Record<string, unknown>;
  const id = text(raw.id, "id");
  const label = text(raw.label, "label");
  const icon = assertIcon(raw.icon);
  const src = text(raw.src, "src");

  if (!ID_PATTERN.test(id)) {
    throw new Error(`窗格 id "${id}" 不合法：只能用小写字母、数字和连字符，且以字母数字开头`);
  }

  // src 必须是本实例上的绝对路径。外壳把它直接塞进 iframe，而外壳收 postMessage 时
  // 校验同源——写成 https://别处 的话那个窗格加载得出来、却收不到也发不出任何消息，
  // 表现是「标题栏永远空着」这种难查的半死不活。当场拦掉。
  if (!src.startsWith("/") || src.startsWith("//")) {
    throw new Error(`窗格 src "${src}" 得是本实例上的绝对路径（以单个 / 开头）`);
  }

  // 不认识的取值当场拦——静默丢掉会让人对着「我标了 slot 怎么没进左栏」发呆
  if (raw.slot !== undefined && raw.slot !== "side") {
    // JSON.stringify 而不是 String()：传进来的是 unknown，一个对象会被 String() 打成
    // `[object Object]`，报错反而说不清收到的到底是什么
    throw new Error(`窗格 slot ${JSON.stringify(raw.slot)} 不认识：现在只有 "side" 一种`);
  }
  // group 只认 "native"，其余（含缺省）一律当 "third"——外壳只拿它分组，不认具体 id
  if (raw.group !== undefined && raw.group !== "native" && raw.group !== "third") {
    throw new Error(`窗格 group ${JSON.stringify(raw.group)} 不认识：现在是 "native" / "third" 两种`);
  }
  // description 有就给、没有就缺省；给了必须是非空字符串
  const description = raw.description === undefined ? undefined : text(raw.description, "description");

  // 分两条返回而不是给 slot 赋 undefined：exactOptionalPropertyTypes 下
  // 「有这个键但值是 undefined」跟「没这个键」是两回事，后者才是想要的
  const kind: PaneKind = { id, label, icon, src, group: raw.group === "native" ? "native" : "third" };
  if (raw.slot !== undefined) kind.slot = "side";
  if (description !== undefined) kind.description = description;
  return kind;
}

function text(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error(`窗格描述符的 ${field} 得是非空字符串`);
  }
  return value;
}

/**
 * 校验 icon，见 {@link PaneIcon}。
 *
 * **函数与 React 元素在这条路上一律拒收**：这份描述符要经 `/panes/kinds` 走 HTTP，
 * `JSON.stringify` 会把函数整个丢掉、把元素打成一坨没法渲染的对象——静默收下的表现是
 * 「我明明给了图标，标签上却是个问号」，查起来毫无线索。想给元素就走组件形态。
 */
function assertIcon(value: unknown): PaneIcon {
  if (typeof value === "string") return text(value, "icon");
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    const host = (value as Record<string, unknown>).host;
    if (typeof host === "string" && host.trim() !== "") return { host };
  }
  throw new Error(
    `窗格描述符的 icon 得是 { host: "宿主图标名" } 或一个字符串（emoji），收到 ${JSON.stringify(value) ?? typeof value}`,
  );
}
