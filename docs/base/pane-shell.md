# 外壳：长在 DSH 中间列里的一块画布

工作台那一页。它做四件事：按一棵布局树把格子摆到画布上、管每格里装的东西（iframe 或
React 组件）、把当前会话的 cwd 转播给静态页形态的窗格、画分割线与「＋」弹窗。**它一种
窗格都不提供**，也不认识任何具体窗格 id——那是 `custom-pane` 与 `pane-views` 两篇的主题。

## v2：外壳搬进了 runtime

v1 的外壳是一张门外的静态页（`/panes` → `shell.html`），左栏塞一个装着原生侧栏的 iframe。
**v2 把它整个搬进了 DSH runtime**：

```text
/panes  →  302  →  /?pane=workbench           一个 DSH 页面
├─ 左列   DSH 原生侧栏本体（折叠、设置、会话列表全原生；不再镜像）
├─ 中列   我们接管 conversation 座（single、session-maybe、priority -1）：整列就是 stage
│         ├─ 布局树 / 分割线 / 标签栏 / 「＋」弹窗 / 幽灵 / toast —— React + primitives
│         ├─ 原生视图格：<iframe src="/?pane=chat|trajectory|composer|details|full|contract">
│         └─ 组件形态格：直接渲染第三方注册的 React 组件，零 iframe
└─ 右列   宿主详情列保持关闭
```

代码住 `native-views/node/client.js`（不是 panes 包）——它是本仓唯一吃宿主界面的地方，
外壳既然要吃宿主的 React、primitives、slot 座，就该跟那些依赖住在一起。

**为什么值得搬。** 门外的静态页永远拿不到宿主共享进模块表的那批平台模块（见
`pane-views.md`「为什么会有这第二种形态」），于是弹窗、按钮、配色只能自己再画一套，明暗
主题各对一遍；而左栏那个侧栏 iframe 要一整套传声筒才能装得像（折叠状态每 800ms 重报、
设置弹模态时把那一格临时铺满窗口、当前会话上报）。搬进 runtime 之后**这三样一起消失**
——左边就是原生侧栏本体。

## 为什么是 `conversation` 座，不是 `shell.overlay`

AppFrame 是一条**让步链求解器**：sidebar / center / details 在同一条水平轴上瓜分视口宽度。
接管 `conversation` 就是接管中间那一列——尺寸由求解器给，侧栏一折叠 stage 自动被推挤开，
**一个坐标都不用量**。走 `shell.overlay` 的话就得自己量 `_sidebarCol` 的宽度、自己跟随
折叠，那正是 v1 的老路。

代价是要守 slot-probe 记下的三条硬规则（正本在 god-slot-probe 仓的 README）：

1. **`priority` 必须更小**（我们给 `-1`）。同优先级重复注册直接抛
   `single slot "conversation" already has a registration at priority 0 — register at a
   different priority to shadow it (lowest renders)`，而这个抛错发生在 apply 期——整页
   只剩一句 "Failed to load plugins"
2. **撑满不撑破**：`width/height: 100%` + `box-sizing: border-box` +
   `min-width/min-height: 0` + **`contain: layout paint`**。最后一条是保命的：AppFrame 按
   占用者的尺寸解列宽，内容尺寸能反过来影响列宽时求解会震荡到**渲染进程卡死**——页面
   完全无响应，只能刷新。中间列的宽度本身就是让步求解的结果，非有它不可。
   **绝不 `position: absolute` / `fixed` 铺满**——那样就脱离了让步链，侧栏一折叠坐标就
   对不上
3. **父座连坐**：占掉 `conversation` 等于端掉 ui-conversation 声明的输入 / 会话体 / hero
   那几个子座。工作台一个都不需要，所以我们**也不重新声明**——声明了就得管

还要用 `ctx.slots.inject("conversation", () => ctx.slots.register(…))` 包一层：座位只在
声明它的那条 entry 挂载期间存在，往没声明的座位注册是当场抛错；`inject` 会等它活过来
再跑，owner 重挂载时还会重跑一遍。

## iframe 永不换 DOM 父节点

这是外壳所有布局手法的出发点：**换 DOM 位置会让 iframe 整个重新加载**（HTML 规范如此，
同一个父节点内 `insertBefore` 挪一下也算）。页面里的滚动位置、没提交的输入、展开的树
全没了。

v1 靠「iframe 的包装跟格子平级、都挂在 stage 下，布局变化只改 style 坐标」保证这件事。
v2 换成 React 之后多了一条**新的失手方式**：

> **React 按 key 复用节点，但 key 的顺序变了它会 `insertBefore` 把 DOM 节点搬位置。**

所以内容层（`.pw-layer`，全部 iframe 与组件容器的唯一父节点）的孩子按 **`orderTabs`** 排
——「第一次见到的先后」，跟布局树里的位置无关：

- 新标签**追加在末尾**（哪怕它在树里被拆到了最左边）
- 关掉的标签**就地删除**，活着的相对次序不变

两种改动都不会让还活着的节点换位置。格子的框、标签栏、分割线不受这条约束（里面没有
iframe），它们照着布局树的顺序画。

**这条规矩还会被一个不起眼的写法悄悄破坏：换掉标签的 `id`。** id 是 key，新 id 就意味着
「旧的卸掉、新的挂上」，效果跟搬家一样糟。下一节那条 bug 就是这么来的。

## 布局树与它的算法

树只有两种节点：

```text
leaf : { id, type: "leaf", tabs: [{ id, kind }], active: <tabId> | null }
split: { id, type: "split", dir: "row" | "col", ratio, a, b }
```

`active` **只在这一格空着的时候是 null**，别的时候必是 `tabs` 里某个标签的 id。空叶子只会
出现在根上（见下面「空态」一节）。

改动这棵树的算法**全部住 `panes/panes/layout.js`**，一个 ES module、零 DOM 依赖，由
`/panes/layout.js` 发出来。外壳（在 native-views 包里）**动态 `import()` 它**——两个包
之间只有 HTTP 相遇，跟 `/panes/kinds`、`/panes/workspaces` 是同一条边界。

抽出来、且不抄第二份的理由只有一个：**那是外壳里唯一一段「错了会静默把用户布局搞坏」的
代码**。分割与拖拽的 bug 不报错、不白屏，只是格子多了一个或少了一个。判据全落在「几个
叶子、每个标签 id 出现几次、标签对象是不是同一个」上，见 `panes/tests/layout.test.ts`。

`/panes/layout.js` 这条路由的 **content-type 必须是 JS**：浏览器对 ES module 的 MIME 是
严格的，给错了外壳拿不到布局算法、整个 stage 画不出来（那时 stage 会画一句「布局算法拉
不到」，别对着空白猜）。

两条贯穿全篇的约定：

- **树是原地改的**，不返回新树——外壳到处拿着 `tree` 这个引用。代价是根节点换不掉，
  `detachLeaf` 摘到只剩根时返回 `false`
- **标签对象搬家，绝不新建**（理由见上一节）

## 落定一次拖拽：先摘后插，最后收尾

`dropInto` 的顺序是有讲究的，这里记下它踩过的坑。

**老写法**是「在目标处新建一个 tab id → 再 `removeTab` 把源那个删掉」。两个毛病：

1. 新 id = iframe 白重载
2. **自己拆自己时源标签根本删不掉。** 把一格里的标签拖到**这一格自己**的边缘是最常见的
   拆分手法：`splitAt` 把源叶子**原地**改成了 split，随后 `removeTab(sourceLeafId, …)`
   拿到的已经是个 split 节点，`type !== "leaf"` 直接 return。表现就是**拆完之后原格子里
   还留着之前那个框**——同一个窗格出现两份，iframe 还多加载了一次

现在的顺序：

1. **先验目标**是不是叶子。这一步必须在摘标签之前，否则标签离开了源格子却没地方放，
   凭空消失
2. 把自己的标签拖回自己这一格中央 → 直接返回，不动（摘了再插回去只会把它挪到末尾）
3. **摘**：从源 `tabs` 数组里 `splice` 出那个标签对象，**此刻不摘叶子**——源可能就是
   目标，目标还要用
4. **插**：center 就 `push` 进目标的 `tabs`；四边就 `splitAt`，新格装这个对象
5. **收尾**：源那个数组空了才摘叶子。注意此刻源叶子可能已经被 `splitAt` 改成了 split、
   它那个数组转到了 `keep`（一个**新 id** 的叶子）名下，所以按**数组引用**找现在的持有者
   （`findLeafByTabs`），不能按 `sourceLeafId` 找

一格里只有一个标签、又把它拖到自己边缘时，这套流程的结果是「什么都没发生」——拆不出
两格来（另一半是空的，当场被收尾摘掉）。那正是想要的：不多一个空格子，也不多一份重复
窗格。

`removeTab` 只剩「点 ×」一个用户：关标签、关空了连格子一起摘。移动一律走 `dropInto`。

## 格子里装什么：三类内容

| 类别 | 判据 | 装法 |
|---|---|---|
| 组件形态 | 合并后的清单里有 `component` | 直接渲染，props 见 `pane-views.md` |
| 静态页形态 / 原生视图 | 只有 `src` | `<iframe>`，串行加载 |
| 不在了 | 两样都没有（插件下线了） | 一句「窗格『x』不在了」的占位 |

清单是**两份合并**出来的：`/panes/kinds`（静态页形态）+ `paneViews.list()`（组件形态）。
**同 `id` 时组件形态赢**，但位置留在原处——菜单顺序不该因为一个插件晚注册就跳动。

**不在了的那一格不能悄悄回落成别的窗格**：那会让人保存好的布局无声变样、还以为是自己
记错了。格子留在原地，插件回来刷新一下就复原。

### iframe 还有存在的必要吗

有，而且短期内换不掉：`conversation.view` 是一个**视图环**，一个 runtime 一次只渲染选中
的那一个 view（`renderSlot(…, { only: 当前 id })`）。想同屏并排看对话与轨迹，只能各给
一份 runtime——那就是一个 iframe。所以「对话 / 轨迹 / 输入框 / 工具详情 / 完整界面 /
契约自检」这六种仍是 iframe，第三方的星轨与图则已经可以是组件了。

### iframe 串行加载

几格同时启动会把后端挤住（实测三格并发时会话历史直接报 `signal timed out`），所以
iframe 排队一个个来，靠 `load` 事件推进、8 秒兜底。这也是接入规范里「`load` 必须能触发」
那一条的来历。

**`src` 只在挂载那一次落**，之后再怎么重渲染都不碰它——改 `src` 就是重新加载。所以
`src` 刻意不交给 React 当 prop，落它的是一段 `useEffect(…, [])`。

### 实例指纹：iframe 的缓存钥匙

DSH 主页**一个缓存头都不带**，浏览器于是按启发式缓存了它。实例一重启，启动图里那批模块
rev 全换一遍，而 iframe 的地址 `/?pane=chat` 一个字没变——浏览器直接给缓存里的旧 HTML，
前端拿着一张过期的模块清单去 import，永远停在 "Loading plugins…"，或者报
"failed to import loader entry <旧 rev>"。

拿实例自己的 `moduleLoadedAt`（`/panes/probe`）当钥匙拼进 `?v=`：重启了它就变、iframe 地址
跟着变、绕开缓存；没重启则地址稳定，bundle 照旧走缓存，不会每次刷新都重下几十 MB。

## 跟随会话：stage 自己就在 runtime 里

v1 的链路是「会话列表格 `postMessage` 报当前会话 → 外壳登记白名单 → 广播给所有 iframe」。
v2 的 stage 长在 runtime 里，**直接从 `useSessions` 读**同一份快照，中间那条上报消息整条
退役（`panes:current-session` 没有发方了）。

现在只剩两条：

| 收方 | 通道 | 载荷 |
|---|---|---|
| **原生视图格** | `localStorage['dsh.sessions.current']` + `storage` 事件 | 会话 id（或子代理地址） |
| **静态页形态的第三方窗格** | stage `postMessage` 转播 | cwd（文件夹） |

组件形态**两条都不走**——它的 `cwd` 是 props，stage 一 setState 就到位。

转播那条要**先 POST 登记白名单再广播**：静态页拿 cwd 去请求自己的服务端路由，那边要查
白名单。登记是异步的、不等回执，请求侧还有 realpath 与白名单两道兜底。

**去重按 `sessionId + cwd`**：会话列表任何一点动静都会让 stage 重渲染（标题变了、某个
会话在跑、子代理目录刷新…），不挡一下就是十几秒 POST 二十几次。

新格子 `load` 完**补发一次**——补的是「格子建在信号之后」的时序，不是碰运气：静态页的
脚本先于 `load` 事件注册好监听，此刻补发一定收得到。

## 每枚标签的灰色副标题

页头在原生格里被裁掉了（格子自己的标签已经写了类型），不报一句就看不出它连在哪个会话上。
两条来源汇到同一块标题板，板上按 **tabId** 存，画出来就是每枚标签里那行灰色副标题
（早先是标签栏右端一处、整格共用，见「样式」一节）：

- **原生格**：`postMessage({ type: "panes:session-title", title })`，stage 按 `contentWindow`
  的引用反查是哪一格发的
- **组件形态格**：调 props 里的可选 `onTitle(text)`

`sink(tabId)` **同一个 tabId 恒返回同一个函数**：组件把 `onTitle` 写进 `useEffect` 的
依赖表是天经地义的，每渲染一次换一个新函数会让人家反复重跑副作用。值没变不触发重渲染。

## 「＋」就在 stage 上

v1 的「＋」在侧栏那个 280px 宽的 iframe 里，弹窗会被边界裁住，所以按钮只发一条
`panes:kinds-modal`、弹窗归门外的外壳画。**v2 这一整套没有了**：stage 就在中间列里，
「＋」直接摆在每个格子标签栏的右端——离要放窗格的地方最近，也不必再绕一趟 postMessage。

弹窗用宿主的 `Modal`、列表项用 `Button`（`hostRequire` 拿不到时降级成自己画的一层遮罩，
契约自检格能看出是哪种情形）。点开那一刻**顺手重拉一次 `/panes/kinds`**——那正是人要看
「有哪些窗格」的时刻，实例跑着的时候 attach 进来的插件不刷新页面也看得见。

选完进**放置模式**：幽灵跟随鼠标、经过哪一格就高亮那半边，按一下落定，Esc 取消。落点用
按下那一刻的坐标现算，不吃移动时存下来的那份——直接点（没先划过去）时那份还是空的，
会白按一下没反应。

## 空态：关光所有标签之后

**树永远至少有一个节点**——根换不掉（`detachLeaf` 对根返回 `false`），所以把标签一个个
关光之后剩下的是一棵**空叶子**：`{ tabs: [], active: null }`。`layout.js` 的
`isEmptyTree` 就是认这个形状。

这不是残局，是一个**要照着画的状态**：stage 中央一句「还没有窗格，点右上「＋」添加」加
一颗 `Button`，右上角另有一枚「＋」。两条合起来保证**顶部永远有一枚「＋」**：平时它住在
每个格子标签栏的右端（那本来就是右上角），空态下一个格子都没有，由 stage 那枚接住。

> **这一段是一次实测事故换来的。** 早先关光所有标签之后 stage 一片空白——没有格子、没有
> 提示、连「＋」都不在（它当时只住在格子的标签栏里，而一个格子都没有了），用户唯一的
> 出路是去清 localStorage。**能把自己走进死路的界面，是最贵的那种 bug**：它不报错、不
> 崩溃，只是把人锁在外面。
>
> 所以空态这一块**不挂在 `panes` 上画**：它的判据只有「树是不是空的」，跟量出来的尺寸、
> 跟有几个格子都无关。任何一条让 `panes` 变成空数组的路径（尺寸没量出来、布局算完是空）
> 都不会再把人丢在白屏上。

空态下还有两条配套的规矩：

- **空格子只有一个落区。** 往它的边上分割，分出来的另一半仍然是空的——人得到的是「加了
  一个窗格，外加一个新的空框」。所以 `hitTest` 对空格子一律回 `center`（高亮也照这条画，
  不许一个兑现不了的落点），`dropInto` 那边还有同一条兜底
- **空档案不是坏档案。** 读存档时空树原样读回来、照着走空态；当成坏数据丢掉就成了
  「关光 = 重置成默认布局」，而用户明明是想清空

## 布局存档

键是 `god-dsh-panes:layout:v2`，整值 `{ seed, tree }`。

加载时先过一遍 `layout.js` 的 `normalizeLoaded`：把老档案里**指向幽灵标签的 `active`**
收成 null（`takeTab` 修好之前，摘空一格会留下 `{"tabs":[],"active":"n1"}` 这种自相矛盾的
形状）。**只修产出侧不管存量是不够的**——存档是会活很久的东西，那句谎话会一路传到将来
每一次拖拽与存档里。

形状认不出来（坏 JSON、没有 `tree`、`type` 不是 `leaf` / `split`）就整份丢掉、重开默认
布局——那比在加载分支里猜用户原本想要什么诚实。

**换成 v2 是刻意的**：树的形状跟 v1 一样，但 v1 的存档里可能躺着 `sidebar` 那种已经删掉
的窗格；沿用同一把钥匙的话，升级后第一眼看到的是一格「窗格不在了」的占位——不如干净地
从默认布局起步。旧存档留在 localStorage 里，不删也不读。

坏数据一律当没有——不该把工作台钉死在白屏上。

## 左栏归 DSH 自己管（这回是真的）

v1 那一节讲的是「外壳跟着换宽度、侧栏格报折叠状态」。v2 里这些**一行代码都没有了**：
左列就是 AppFrame 自己的 `sidebar` 座，折叠、设置弹窗、会话列表全是宿主在画。我们往
`sidebar.footer.action` 里塞的只有一枚模式切换钮。

## 门口：普通界面 ↔ 工作台

侧栏底部走 `sidebar.footer.action`——list 座、加法语义，不替换任何东西。侧栏**上部没有
可注册的座位**（ui-sidebar 只声明 workspaces / settings / footer.action 三个，前两个还是
single、占了就把工作区树或设置入口顶掉），所以入口只能落在底部、跟齿轮同一排。

两种页面挂的是**同一枚钮**，方向由 `toggleMode` 按 `?pane=` 现判：裸页面去
`/?pane=workbench`，工作台回 `/`。收起成 56px 轨时收成 16×16 图标。

**两边都不给「＋」。** 普通界面那里已经有更短的路：第三方业务窗格（星轨 / 图 / files…）
由 `registerNativeViews` 挂成了「对话 / 轨迹」旁边的原生视图页签，点页签直接切；工作台
的「＋」在 stage 上。

## 要碰宿主服务，必须在 inject 里声明

客户端 cordis 对未声明的服务是**抛错**、不是给 undefined：

```text
cannot get property "workspaces" without inject
```

本包整插件级 `inject` 三个：`slots` / `sessions` / `layout`。

**`paneViews` 刻意不在里面**：整插件级 `inject` 是**等待语义**，panes 的 client 半没起来
（没装、版本旧、attach 顺序在后）时整个 fiber 会静默 PENDING，连对话 / 轨迹那几格的裁切
都不生效——为一个「有更好，没有也能用」的服务赔上全部能力，不划算。局部
`ctx.inject(["paneViews"], …)` 的语义正好：服务缺席时那段回调根本不跑，组件形态窗格只是
不出现。

## 样式：`--pw-*` token 层与 VS Code 风格

工作台那一页**整个是我们自己的皮**——包括左侧原生侧栏与舞台之间那道缝。普通界面（`/`）
一根毛不动：样式只由 `injectWorkbenchStyle()` 注入，而它只有 `installWorkbench` 调，
只在 `?pane=workbench` 那条分支上跑。

### 中间为什么要隔一层自己的 token

值一律映射宿主的 `--dsw-alias-*`（同一棵树、同一份 token，明暗主题才切得一致），但外壳
自己的样式串里只出现 `--pw-*`：

| token | 映射 | 用在哪 |
|---|---|---|
| `--pw-bg` | `bg-base` | 舞台、格子、标签栏**同一个底** |
| `--pw-line` | `border-l1` | 分割线与侧栏那道缝的常显 1px |
| `--pw-accent` | `state-business-primary` | 分割线 hover / 拖动 |
| `--pw-text` / `--pw-text-dim` | `label-primary` / `label-tertiary` | 标签名 / 副标题、空态、说明 |
| `--pw-tab-hover` / `--pw-tab-active` | `interactive-bg-hover` / `interactive-bg-active` | 标签的两种底 |
| `--pw-drop` | `label-primary` 12% 半透明 | 落点提示 |
| `--pw-float-bg` / `--pw-float-line` | `bg-layer-2` / `border-l2` | 幽灵、toast、兜底弹窗 |

隔这一层是为了**改一处就改全部**：那种「整片同一个底、只用一根 1px 线分开」的观感靠的
是同一个颜色被反复用到二十几处，散成字面量就永远差一档。

> **`--dsw-alias-brand-primary` 一处都不许用。** 暗色主题下它是 `#f9fafb` **纯白**——
> 拿它画分割线与落点提示，一拖拽整条缝就白得刺眼，那正是这次返工的起点。宿主自己页签的
> 下划线用的是 `state-business-primary`（`#679efe` 那个蓝，`button-info-fill` 同值），
> 我们跟它同源。落点提示则连蓝都不该用：VS Code 的 `dropBackground` 是中性灰半透明，
> 强调色会让「往这儿放」看起来像「这一格被选中了」。
>
> 门禁钉了这一条：注入的样式文本里不许出现 `brand-primary`。

token 落在 `.pw-stage` 上，另外补了三个够不着它的地方——`.pw-ghost` 与
`.pw-fallback-modal` 是 stage 的**兄弟**，`.pw-pick` 会被宿主 `Modal` 传送到 body ——
外加下面那条侧栏把手。一个选择器列表一份声明，不抄第二遍。

### 缝：热区归交互，视觉归 `::before`

`DIVIDER = 6` 是**热区**宽度（布局计算与 CSS 共读这一个常量），元素本身透明；看得见的那
根线由 `::before` 画：常显 1px `--pw-line`，`:hover` 变 2px `--pw-accent`、拖动中常亮。
老写法是 hover 时把整个 6px 热区刷成实心强调色——那是一根粗棒子，不是一道缝。

hover 那一档挂 `transition-delay: 300ms`，**只加在 hover 这一侧**：鼠标从格子这头划到那
头会扫过好几条缝，不压一下就一路闪蓝；移开时立刻退回去，那是「我没在这儿」的即时反馈。
拖动中那一档（`.pw-divider.is-dragging`）显式写回 `transition-delay: 0ms`——手已经按下去
了，还等 300ms 就是迟钝。判据是 `drag.dividerId === spec.node.id`：`dividers` 每次渲染都
是新算出来的一批，对象引用对不上，只有 split 节点的 id 是稳的。

格子相应地**去掉了外框与圆角**：格与格之间只剩那根线。舞台底与格子底都是 `--pw-bg`，
6px 热区里露出来的也是它，缝本身看不出来。`bodyRect` 也跟着不再让边框那 1px——内容层的
孩子按 stage 坐标绝对定位、跟格子那个 div 各画各的，对不上就是看得见的缝。

### 侧栏那道缝：吃了宿主一条 `data-side` 属性

宿主 `AppFrame` 在侧栏边上本来就渲染着一条**没有任何视觉**的 8px 拖拽热区：
`<div data-side="sidebar" style="left: 侧栏宽px">`，`margin-left: -4px`，拖动中带
`data-dragging="true"`，`z-index: 2` 压在我们舞台之上。工作台把同一套分割线视觉画到它
身上，于是页面里所有的缝是同一种东西。

两条纪律：

- **只用 `[data-side="sidebar"]` 属性选择器，不碰哈希类名**——那个类名每次构建都变
- **对准宿主那根边线画，别出现双线**：侧栏自己有 `border-right: 1px border-l1`，热区左沿
  是「侧栏宽 - 4」而边线在「侧栏宽 - 1」，所以我们这根写死 `left: 3px`，正压在它上面；
  变 2px 时向舞台一侧长

吃了宿主一条没公开过的属性，就得有探针：`DOM_CONTRACT` 里加了「侧栏那道缝」一条，标
`stateful`（侧栏收起成轨时宿主不渲染这条把手，不在场不算断）。

### 标签栏照 VS Code 那排页签

`HEADER_H = 32`（标签本体 26px + 上下各 3px 呼吸）。标签栏跟内容**同一个底、没有底线**：
一条比内容亮一档的横条会把每个格子框成一张「卡片」，而并排的格子该像同一块画布上切开的
几片。

标签 = 图标 + 名字 + **灰色副标题**，标签之间没有竖线，选中是圆角浅块（`--pw-tab-active`）
而**不是下划线**。副标题就是「这一格连在哪个会话上」那句话——以前它挤在标签栏右端一处
（`.pw-session`，已撤），整格几个标签共用一份，说的其实只是**当前选中那一格**的会话；
现在每个标签各取各的 `board.get(tab.id)`，没有就整个 span 不渲染（渲染一个空的会白占一
段 gap）。这一小块抽成了 `PaneTab`，门禁可以当纯函数直接调。

拖标签的幽灵长得**就是那枚标签**（同样的图标 + 名字 + 副标题排版），`opacity: 0.6`、
浮层底色、**没有强调色边**——它是被举起来的那个东西，不是一个提示。放置模式（「＋」选完
带着走）那枚同款，只是还没有标签、也就没有副标题，换成那句「点一下放这儿，Esc 取消」。

### 视觉常量在哪

`HEADER_H`（32）与 `DIVIDER`（6）都是 `client.js` 里的模块级常量，**CSS 与布局计算共读
同一个**（样式串是模板字符串，直接 `${HEADER_H}` 插进去）。别在样式里再写一遍字面量：
布局算出来的矩形跟画出来的框对不上，表现是内容层错位一两像素，不报错、极难发觉。

## 座位学在哪

哪些座位能注册、什么相位下在场、single 座的遮蔽规则这些，正本在 god-slot-probe 仓的
README——那是它的产出。本包用到两个：`sidebar.footer.action`（加法）与 `conversation`
（接管）。
