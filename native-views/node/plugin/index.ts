/**
 * DSH 原生视图窗格：把 DSH 自己的界面裁成一块块。
 *
 * 这是 panes 的**头一个消费方，跟 god-pane-files / god-pane-git 完全平级**——走的是
 * 同一个 `panes.register`，一个字都不多。让自己人吃跟第三方一样的 API 是有代价的，
 * 也正是价值所在：拆出来这一趟当场照出两处洞——一张专门挡自己人的保留 id 表（那七个
 * id 全被它拒着），和一个没法表达「我想占左栏」的描述符（外壳只好把 id 写死）。两处
 * 都在对面补掉了。
 *
 * 干活的那半不在这个文件里，在 `node/client.js`：它由 package.json 的 `dsh.client`
 * 注进每个前端的浏览器 runtime，认 `?pane=<id>` 把整界面裁成一块。Node 这半只报清单，
 * 告诉工作台有这么几种、各自的地址长什么样。
 *
 * **跟 base 同仓，但刻意不同包。** 宿主界面的形状全吃在这里——那 24 条 DOM 与 CSS
 * 变量契约一条不落住在 client.js，DSH 前端改个类名它就断，而且多半是静默地断。分包
 * 换来三件事：
 *
 * 1. DSH 改类名只发本包的版，base 不动，装了基座的人不必跟着更新
 * 2. 真被打断时 `detach` 这一条就行，画布与别的窗格照常用
 * 3. 本包对 base **零 npm 依赖**，只在 cordis 服务名 `panes` 上相遇——「自己人吃第三方
 *    的 API」因此是结构保证的，不靠自觉：想开后门也没有后门可开
 *
 * 直接开 `/` 的人完全不受影响：`apply` 头一行读不到 `?pane=` 就返回，一个字节的 DOM
 * 都不碰。所以这个包跟画布一样是无形的，装了不用等于没装。
 */

/** 手抄的宿主形状。本包对 god-dsh-plugin-base 与 DSH 都没有 npm 依赖，类型只能自己抄一份 */
interface HostContext {
  effect(setup: () => (() => void) | void, label: string): void;
  /** 局部注入：服务不在场时回调根本不跑，没有「看得见却用不了」的暧昧态 */
  inject(deps: readonly string[], callback: (scoped: HostContext & PanesHost) => void): void;
}

/**
 * god-dsh-plugin-base 的服务面，手抄。抄就会漂移，兜底在对面：register 收到的一律当
 * unknown 逐字段校验，错了当场抛人话。
 */
interface PanesHost {
  panes: {
    register(kind: {
      id: string;
      label: string;
      icon: string;
      src: string;
      slot?: "side";
      description?: string;
      group?: "native" | "third";
    }): () => void;
  };
}

/**
 * 报给工作台的那几种。
 *
 * `src` 一律拼成 `/?pane=<id>`——那一格加载的是本实例的主页面，client.js 在那边认出
 * 这个 query 决定裁哪一块。**id 与 query 是同一个值**，所以只写 id、src 现拼，不给
 * 第二处走样的机会。
 *
 * `full` 与 `contract` 在 client.js 的模式表里没有条目，走它「表里没有就不裁」那条：
 * 前者就是完整界面，后者得在完整界面上跑自检才不误报。
 */
const KINDS = [
  { id: "chat", label: "对话", icon: "💬", group: "native" as const, description: "当前会话的对话流" },
  { id: "trajectory", label: "轨迹", icon: "📊", group: "native" as const, description: "探索轨迹视图" },
  { id: "composer", label: "输入框", icon: "✎", group: "native" as const, description: "只要输入框，专注起草" },
  { id: "details", label: "工具详情", icon: "🔧", group: "native" as const, description: "工具调用与详情面板" },
  // 左栏那一格。标了 slot 外壳才知道它能当左栏——外壳不认识 "sidebar" 这个 id
  { id: "sidebar", label: "会话列表", icon: "🗂", group: "native" as const, slot: "side" as const, description: "会话列表与切换" },
  { id: "full", label: "完整界面", icon: "🖥", group: "native" as const, description: "完整 DSH 界面" },
  // 升级 DSH 之后开一格看看：这一格吃了宿主界面哪些形状，逐条当场验一遍
  { id: "contract", label: "契约自检", icon: "🩺", group: "native" as const, description: "升级后自检宿主契约" },
];

export const name = "god-pane-native-views";

export function apply(ctx: HostContext): void {
  // panes 不在场（没装、或者还没起来）本包就没事可做：client.js 那半照样注进前端，
  // 但没人会去开 `/?pane=xxx`，等于不生效。局部 inject 要的正是这个语义——整插件级
  // inject 是等待语义，服务缺席会让整个 fiber 静默 PENDING。
  ctx.inject(["panes"], (scoped) => {
    scoped.effect(() => {
      const offs = KINDS.map((kind) => scoped.panes.register({ ...kind, src: `/?pane=${kind.id}` }));
      // 注销函数原样交给 effect：插件卸载或热重载时这几种自动从清单里消失，
      // 不留一批点了就是占位的死条目
      return () => {
        for (const off of offs) off();
      };
    }, "god-pane-native-views: 注册窗格");
  });
}
