# 组件形态窗格：把一个 React 组件放进格子里

窗格有两种形态。这一篇是**组件形态**——插件交一个 React 组件，工作台直接把它渲染在格子
里，零 iframe。另一种是**静态页形态**（插件报一个页面地址，工作台用 iframe 装），正本在
`custom-pane.md`。

两种形态并存、互不取代。选哪一种看一件事：**你想不想用宿主的东西**。

| | 静态页形态 | 组件形态 |
|---|---|---|
| 登记 | Node 半 `panes.register({ id, src, … })` | 浏览器半 `paneViews.register({ id, component, … })` |
| 装法 | `<iframe src>` | 直接渲染进工作台那棵 React 树 |
| 拿得到宿主的 React / primitives / 主题 token | **拿不到**（门外的页面不在模块表里） | 拿得到 |
| 独立打开（不经工作台） | 能，那个地址就是一张页面 | 不能，它只是一个组件 |
| 跟随会话 | 收 `panes:set-workspace`（外壳转播 cwd） | `cwd` 是 props，直接就有 |
| 老外壳 / 别的宿主 | 照常 | 要 v2 工作台在场 |

**两边可以都登记，而且推荐都登记。** 同一个 `id` 两边都有时工作台**优先组件形态**；静态页
那份留着当兜底——独立打开、老版本外壳、或者哪天 `paneViews` 不在场，都还有一条路走。

## 为什么会有这第二种形态

宿主 shell 把一批模块共享进了浏览器的模块表（`packages/client/web/src/platform.ts` 的
`PLATFORM_MODULES`）：`react` / `react/jsx-runtime` / `react-dom` / `react-dom/client` /
`@deepseek-ai/cordis` / `@deepseek-ai/dsh-client-ui-slots` /
`@deepseek-ai/dsh-client-ui-primitives`。**只有模块表里的 client 半 `hostRequire` 得到**。

门外的静态页一个都拿不到。于是它的按钮、弹窗、下拉、toast 只能自己再画一套，明暗主题
要自己再对一遍，跟宿主永远差一口气。组件形态就是为了跨过这道门槛——进了 runtime，用的
就是宿主原装的那批零件。

> 想当场确认这七个种子词此刻拿不拿得到：开一格「契约自检」窗格，最后一节「模块表（平台
> 种子词）」逐个真问一遍宿主，拿到什么导出都列出来。**别照着一份传闻下判断**——v1 就是
> 因为一份「primitives 模块表 require 不到」的误判（查错了表）被推去了门外静态页那条路。

## 怎么接

组件形态登记在**浏览器半**，也就是你那个包 `package.json` 里 `dsh.client` 指的那份
client bundle。

```js
// 你的包的 node/client.js（手写的模块表条目，不经打包器）
window.__ModuleLoader__.load({
  id: "god-docs-panels",
  factory: (hostRequire) => {
    const module = { exports: {} };
    const exports = module.exports;
    const React = hostRequire("react");
    const h = React.createElement;

    function StarPane({ cwd, active, onTitle }) {
      // …画你的东西
      return h("div", null, cwd ?? "（还没有当前会话）");
    }

    // **局部注入，不要写进整插件级的 exports.inject**：后者是等待语义，paneViews 不在场
    // 时整个插件会静默 PENDING，连你自己那些别的能力都跟着没
    exports.apply = (ctx) => {
      ctx.inject(["paneViews"], (scoped) => {
        scoped.effect(
          () =>
            scoped.paneViews.register({
              id: "star",
              label: "星轨",
              icon: { host: "IconSparkle16" },
              description: "当前仓的探索轨迹",
              group: "third",
              component: StarPane,
            }),
          "god-docs-panels: 星轨组件窗格",
        );
      });
    };

    return module.exports;
  },
});
```

`register` 返回的注销函数**原样交给 `ctx.effect`**，插件卸载或热重载时自动撤下。本包这
一侧不替你包 `ctx.effect`——标签归你写，你才知道这条 effect 在自己的插件树里该叫什么。

## 服务面

服务名 **`paneViews`**（cordis 客户端服务名，协议名不带包前缀）。由 `god-dsh-panes` 的
浏览器半提供。

| 动作 | 签名 | 说明 |
|---|---|---|
| `register` | `(kind) => 注销函数` | 报一个组件形态窗格 |
| `list` | `() => kind[]` | 当前在册的，按注册顺序 |
| `subscribe` | `(fn) => 退订函数` | 清单一变就叫一声 |

`subscribe` 是这一侧比 Node 那边多出来的那一个，理由是**晚到的窗格也得出现**：第三方的
client 半各自是一个 fiber，谁先谁后不定，工作台挂载那一刻很可能一个窗格都还没到。有了
订阅，工作台与「对话 / 轨迹」旁那排页签都会跟着变，不必刷新页面。

## 描述符字段

| 字段 | 必填 | 说明 |
|---|---|---|
| `id` | 是 | 唯一标识。**跟静态页形态共用一个命名空间**，取值范围也一样：只允许小写字母、数字、连字符，且以字母数字开头 |
| `label` | 是 | 菜单与标签栏上的名字 |
| `icon` | 是 | 标签栏上的小图标。**三种写法**，见下节 |
| `component` | 是 | 你的 React 组件（函数）。props 见下 |
| `description` | 否 | 一句描述，「＋ 打开其他服务」弹窗里显示在名称下的一行小字 |
| `group` | 否 | 弹窗分组：`"native"` / `"third"`。**不写缺省 `"third"`**，第三方无需显式标 |

**没有 `src`。** 给了当场抛错——那多半是把两种形态的描述符写混了，静默收下会让人以为
「我明明写了 src 怎么没用上」。

### `icon`：这条路多一档，能直接给元素

```js
icon: { host: "IconAgentPresetOutline16" }   // 宿主图标集，推荐
icon: <MyGlyph />                            // React 元素，或者一个组件
icon: "🪐"                                   // 仍然收
```

| 写法 | 画成 |
|---|---|
| `{ host: "<导出名>" }` | 宿主图标集里那枚线框 SVG。那批 `Icon*` 由 `@deepseek-ai/dsh-client-ui-primitives` 再导出，全是 `fill="currentColor"`，明暗主题与选中深浅全跟着文字走 |
| React 元素 / 组件 | 原样渲染；是组件的话外壳当场实例化并把 `size` 递进去 |
| 普通字符串 | 一段文本。**保留是为了老描述符零改动照样能用**，不是过渡期 |

> **第二档是这条路独有的。** 静态页形态那份描述符要经 `/panes/kinds` 走一趟 HTTP，
> `JSON.stringify` 过不去函数与元素，所以那边只有第一、第三档（见 `custom-pane.md`）。
> 组件形态从注册到渲染全程在同一个浏览器 runtime 里，没有序列化这道坎——**这也是它跟静态
> 页形态在能力上真正的差别之一**，不是随手加的糖。

`{ host }` 的名字认不出来时外壳**回退成问号图标并 `console.warn` 一次**：那一格不会空着，
控制台里会有一行。名字对不对**登记处不管**——它拿不到 `primitives`，认名字是外壳的事。

**收到的东西一律当 `unknown` 逐字段校验，错了当场抛人话。** 消费方跟本包之间只有服务名
相遇、没有 npm 依赖，那份描述符类型是手抄的——手抄就会漂移，而静态类型在跨包这条缝上
拦不住任何东西。撞 `id` 也是抛错、**不静默覆盖**：安静地让后者赢会变成「装了 B 之后 A 的
窗格莫名其妙变了内容」，查起来毫无线索。

## 组件拿到的 props

```ts
{
  sessionId: string | null   // 当前会话（子代理会话给的是它父会话的 id）
  cwd: string | null         // 当前会话的工作目录
  title: string              // 这个窗格的 label
  active: boolean            // 这个标签此刻是不是激活的
  onTitle?: (text: string | null) => void  // 可选：报一句自己的标题
}
```

- **`cwd` 就是「跟随会话」**：左边原生侧栏点到哪个会话，这个值就换成那个会话的工作目录。
  换了要**重拉**——展开的树、选中的文件、开着的图都属于旧根，留着只会显示错的东西。
  没有当前会话时是 `null`，那时该显示一个「还没选会话」的空态，不是报错。
  **两处都跟**：工作台的格子里跟，普通界面「对话 / 轨迹」旁那排业务页签里也跟
- **白名单不用你管**：`cwd` 变化时由**渲染你的那一方**统一 `POST /panes/workspaces` 登记
  （工作台的 stage、或者普通界面那个页签壳，两处走的是同一套去重逻辑）；你的 Node 路由
  照旧按 `root` 参数 + `panes` 服务的 `isKnownRoot` 校验（跟静态页形态一模一样）
- **`active === false` 时组件仍然挂载着**，只是外层 `display: none`。跟 iframe 同待遇——
  切标签不重建，滚动位置与未提交的输入都还在。**别在 `active` 变 false 时销毁状态**；
  真有重活（轮询、动画、WebSocket）该在这时候歇一歇，那正是这个 prop 的用处
- **`onTitle` 是可选的**：调一下，那句话就出现在这一格标题栏的右侧——跟原生格那条
  `panes:session-title` 同一个位置、同一套处理。图窗格报当前打开的图名、星轨报当前仓名
  这类。传 `null` 是「我没有标题」，清空；不调就一直空着。
  **同一格的 `onTitle` 恒是同一个函数引用**，放心写进 `useEffect` 的依赖表；重复报同一句
  不会触发工作台重渲染。
  「可选」指的是**你可以不调**，不是「它可能不存在」——两处都会给你一个函数（普通界面
  那排页签没有格子标题栏，报了收下即丢），所以不必为哪一处写分支

## 四条要守的

### 一、别假设自己在工作台里

`paneViews` 不在场时你那次 `ctx.inject` 的回调根本不跑，组件不会被渲染——这是**正常状态**，
不是错。你的插件别的能力（HTTP 路由、Node 半的静态页窗格）该照常好使。所以：

- 用**局部 `ctx.inject(["paneViews"], …)`**，不要写进整插件级的 `exports.inject`
- 静态页形态那份照旧登记，它是兜底形态

### 二、铺满自己就行，别管布局

工作台给的挂载点已经是 `position: absolute; inset: 0`。组件根用 `width/height: 100%` 即可，
不需要知道自己多大、在第几格、什么时候被拖走了。**别用 `position: fixed`**——工作台自己
就长在 AppFrame 的中间列里，fixed 会跑到整个窗口上去。

### 三、用宿主的 token，不要写死颜色

配色一律走 `var(--dsw-alias-bg-base)` / `--dsw-alias-label-primary` /
`--dsw-alias-border-l2` 这一套。写死色值的话明暗主题一切换就露馅——而工作台跟你在同一
棵树上，露的是同一页的馅。

控件优先用 `hostRequire("@deepseek-ai/dsh-client-ui-primitives")` 里的
`Button` / `Input` / `Menu` / `Modal` / `Tooltip` / `Toast`。**要不到就降级**（那个包是
不是在模块表里，是宿主版本的函数，不是你能锁的）——包一层 `try/catch`，别让整个 client
插件炸在一句 `hostRequire` 上，那样整页只剩一句 "Failed to load plugins"。

### 四、改 client bundle 要重启实例

client bundle 的哈希在 boot 期就扫进了启动图，刷新页面拿到的仍是启动那份。**实测改完只
刷新页面，跑的还是旧代码且毫无报错**——这一条坑过所有人。Node 半那些是保存即热重载，
两边节奏不一样，别搞混。

## 静态页形态还在，一条没变

`custom-pane.md` 那一整套（描述符字段、`postMessage` 全表、同源要求、`load` 事件、
别开 SSE、路径越界检查）对静态页形态**完全有效**。组件形态是**加**出来的一条路，不是
替换——第三方老插件零改动照常工作。
