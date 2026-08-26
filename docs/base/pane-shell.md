# 外壳：贴在 DSH 中间列上的一块画布

工作台那一页。它做四件事：按一棵布局树把格子摆到画布上、管每格里装的东西（iframe 或
React 组件）、把当前会话的 cwd 转播给静态页形态的窗格、画分割线与「＋」弹窗。**它一种
窗格都不提供**，也不认识任何具体窗格 id——那是 `custom-pane` 与 `pane-views` 两篇的主题。

## v2：外壳搬进了 runtime

v1 的外壳是一张门外的静态页（`/panes` → `shell.html`），左栏塞一个装着原生侧栏的 iframe。
**v2 把它整个搬进了 DSH runtime**：

```text
/panes  →  302  →  /?pane=workbench           一个 DSH 页面
├─ 左列   DSH 原生侧栏本体（折叠、设置、会话列表全原生；不再镜像）
├─ 中列   conversation 座里坐一个**空占位**（single、session-maybe、priority -1）：
│         它一个字都不画，作用只是把宿主原生对话页压掉
├─ 右列   宿主详情列保持关闭
└─ 浮层   shell.overlay 座（list、**root**）里那块画布，量着中列的矩形贴上去
          ├─ 布局树 / 分割线 / 标签栏 / 「＋」弹窗 / 幽灵 / toast —— React + primitives
          ├─ 原生视图格：<iframe src="/?pane=chat|trajectory|composer|details|full|contract">
          └─ 组件形态格：直接渲染第三方注册的 React 组件，零 iframe
```

代码住 `native-views/node/client.js`（不是 panes 包）——它是本仓唯一吃宿主界面的地方，
外壳既然要吃宿主的 React、primitives、slot 座，就该跟那些依赖住在一起。

**为什么值得搬。** 门外的静态页永远拿不到宿主共享进模块表的那批平台模块（见
`pane-views.md`「为什么会有这第二种形态」），于是弹窗、按钮、配色只能自己再画一套，明暗
主题各对一遍；而左栏那个侧栏 iframe 要一整套传声筒才能装得像（折叠状态每 800ms 重报、
设置弹模态时把那一格临时铺满窗口、当前会话上报）。搬进 runtime 之后**这三样一起消失**
——左边就是原生侧栏本体。

## 画布住 `shell.overlay`，`conversation` 座只放空占位

外壳曾经**整个**坐在 `conversation` 座上（那是搬进 runtime 的第一版）。实测把它赶了出来。

### 赶出来的那件事：每切一次会话，每一格 iframe 都整页重载

`conversation` 是 **`session-maybe`** 作用域，而这个作用域的身份规则只有一条——**adoption，
且只有一次**：一个「生下来没有会话」的化身可以收养第一个到来的会话，身份跨过那一次
`undefined → 首个 id` 不变；**从此它就跟严格的 session 座一样，换到另一个会话必然重挂**。

宿主源码写得很直白（只读参考 `26081916mgj\deepseek-harness\packages\client\`）：

- `ui-renderer/src/client/scoped-slots.tsx:534-546` 的文档注释：
  *"switching to a DIFFERENT session remounts (component-local state must not leak between
  sessions)"*
- 重挂那一行在同文件 `562-591`：`SessionMaybeEntry` 见到 `info.sessionId !== adopted` 就
  `epoch += 1`，然后 `<SessionMaybeEntryBody key={epoch} …/>`——React 的 key 换了，整棵子树
  卸载重建
- **作用域是声明方定死的**：`ui-layout/src/client/index.ts:124` 把 `conversation` 声明成
  `{ kind: 'single', scope: 'session-maybe' }`，注册方没有任何选项能关掉重挂

**不是我们注册方式的问题**，这一条查过了：`inject()` 的回调不会重跑（`runtime` 那边只订阅
声明 epoch，`slots.ts:163-179`），entry 的 React key 是按 StoredEntry 身份的自增计数
（`scoped-slots.tsx:295-305`）——两样都稳。

后果比「组件状态丢了」重得多。实测标记 `.pw-stage` / `.pw-cell iframe` / `.pw-tab` 三个
节点，在侧栏点另一个会话之后三个全不在文档里了：

- **每一格 iframe 都整页重载**，而每个 iframe 都是一份完整的 DSH 前端。本机快，看不出来
- 标题板整个换了一份新的：旧 iframe 发上来的 `panes:session-title` 按 `contentWindow`
  引用反查发方，新外壳的 `framesRef` 里一个都认不出来——**表征就是标签上的副标题全空**

宿主自己的 `ConversationRoot` 也一样被重挂，它靠把状态全放进按 sessionId 索引的 store 活
下来（`ui-conversation/src/client/apply.ts:132,151,170`）。**这条路我们走不通**：iframe
重载是 DOM 级的事，store 里存什么都救不回来。

### `shell.overlay` 是 root 作用域，会话怎么切都不重挂

`ui-layout/src/client/index.ts:83,126` 把它声明成 `{ kind: 'list', scope: 'root' }`，走的是
`RootEntry` 那条路（`scoped-slots.tsx:603-616`），没有任何跟会话挂钩的 key。于是布局树、
标题板、`framesRef`、拖拽状态、每一格 iframe——**全都天然活着**，一样都不用搬进 store。

它还是个 **list 座、加法语义**：给一个自己的 `id`（我们用 `god-panes-workbench`）摆在宿主
那几项旁边，不顶掉任何人。层本身是 `.frame` 的直接子节点，
`position: absolute; inset: 0; z-index: 20; pointer-events: none`，子元素
`pointer-events: auto`（`AppFrame.module.css:110-119`）——**它盖的是整个三栏 frame，不只中
列**，而且 owner props 是空对象，不告诉你该画在哪儿。所以矩形得自己量。

### 矩形怎么量：锚点是 `display: contents`，要量它的父节点

`renderSlot('conversation')` 的渲染点外面永远包着一个
`<div data-slot="conversation" style="display:contents">`（`scoped-slots.tsx:676`）。
`data-slot` 是宿主**公开且稳定**的寻址契约——注释里写明「fallback、crash-face、
undeclared-empty 全在它里面渲染，锚点的存在不随注册抖动」。

> **但 `display: contents` 的元素自身没有盒子，`getBoundingClientRect()` 恒为 0。**
> 要量的是它的 `parentElement`——那就是 `.centerCol` 本体，AppFrame 里固定的那个 grid
> item，跨会话不重建。

换算成层内坐标：`中列.rect` 减掉自己 `offsetParent`（就是那层 `.overlayLayer`）的原点。
中间隔着的 `[data-slot]` 锚点是 `display: contents`，当不了包含块，`offsetParent` 正好跳过它。

跟随靠两条：

- **`ResizeObserver` 盯中列**。侧栏折叠是 `grid-template-columns` 的 transition，动画期间
  中列逐帧改宽、RO 逐帧回调；详情列开合、窗口缩放同理
- **一条 500ms 的巡逻**。RO 只报尺寸，**中列这个节点要是被整个换掉了它一声不吭**；巡逻
  负责重新接线，顺便兜住「第一次渲染时锚点还没出现」。量出来跟上次一样就不 setState，
  否则每秒白重渲染两次

矩形还没量出来时容器是 0×0、不挂 stage——iframe 一挂就开始加载，让它在一个 0×0 的框里
起步纯属白费；差的也就一帧。

### 空占位那一格仍然要守三条硬规则

`conversation` 座我们照旧以 `priority: -1` 占着，只是占用者换成了一个**什么都不画的空
div**——不占的话宿主原生对话页就在画布底下跑着。它仍然在让步链里，所以 slot-probe 记下的
三条一条不能少（正本在 god-slot-probe 仓的 README）：

1. **`priority` 必须更小**（我们给 `-1`）。同优先级重复注册直接抛
   `single slot "conversation" already has a registration at priority 0 — register at a
   different priority to shadow it (lowest renders)`，而这个抛错发生在 apply 期——整页
   只剩一句 "Failed to load plugins"
2. **撑满不撑破**：`width/height: 100%` + `box-sizing: border-box` +
   `min-width/min-height: 0` + **`contain: layout paint`**。最后一条是保命的：AppFrame 按
   占用者的尺寸解列宽，内容尺寸能反过来影响列宽时求解会震荡到**渲染进程卡死**——页面
   完全无响应，只能刷新。**这一格绝不 `position: absolute` / `fixed` 铺满**
3. **父座连坐**：占掉 `conversation` 等于端掉 ui-conversation 声明的输入 / 会话体 / hero
   那几个子座。工作台一个都不需要，所以我们**也不重新声明**——声明了就得管

overlay 那块画布本身是绝对定位的，但它住在 `.overlayLayer` 里、整层就 `absolute; inset: 0`，
**本来就不参与列宽求解**——第 2 条那句「绝不 absolute」管的是坐在座位上的那一份。画布上的
`contain: layout paint` 留着当保险（顺带把 `position: fixed` 的后代关在画布里，见「样式」
一节里幽灵那段）。

两处 `register` 都要用 `ctx.slots.inject(座名, () => ctx.slots.register(…))` 包一层：座位
只在声明它的那条 entry 挂载期间存在，往没声明的座位注册是当场抛错；`inject` 会等它活过来
再跑，owner 重挂载时还会重跑一遍。

### 代价：两条拖拽把手各被盖掉一半

画布从中列左沿铺到右沿，`z-index` 20；宿主两条列宽拖拽把手是 `.frame` 的子节点、
`z-index` 只有 2。于是：

- **侧栏那条**（`data-side="sidebar"`，8px 宽、跨在侧栏边线上）右半 4px 被盖住。**接受**
  ——剩下的左半 4px 跟 VS Code 的 sash 一样宽，够点。为此那根缝线加粗时改成**往左长**，
  别让 2px 里有一半钻到画布底下（见「样式」一节）
- **详情列那条**同理被盖掉左半，而它还有一枚 12×32 的可见药丸（`::after`，居中）会被切掉
  左半边。工作台默认不开详情列，影响面小；真要用的话从详情列那一侧还是拖得动

**不为此把画布往里缩。** 缩了就得为「详情列开没开」写两套矩形，而缩出来的那条缝露的是
`.frame` 的底色——跟画布同一个 `bg-base`，看不出来也修不好什么。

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

`useSessions` 在 **root 作用域里照样有**——它是全局那一对之一，跟会话作用域无关
（`scoped-slots.tsx:344-361`：`cache.root` 里就是 `useSessions` / `useWorkspaces`）。所以
画布从 `conversation` 搬到 `shell.overlay` 之后这一段一个字都不用改；要是当初 root 拿不到，
退路是订阅 `ctx.sessions.list`（`installSkipHero` 就是那么读快照的）。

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

原生格那条链的落点抽成了纯函数 `routeSessionTitle`（有门禁钉着）。认发方**只能**靠
`event.source` 与登记的 `contentWindow` 做引用比较——消息里没有、也不该有格子的 id，那一格
的 iframe 压根不知道自己在工作台里叫什么。

### 登记与首发是一场竞速，靠 `panes:hello` 拆开

外壳是在 iframe 的 `load` 事件里把 `contentWindow` 记进 `framesRef` 的（`onWindow`），而
那一格的插件一装好就会自报一次标题——**两件事都是任务队列里的任务，谁先谁后看运气**。
实测 `load` 在 529ms、标题消息 531ms 到达，就差这 2ms；反过来的那一次，消息先到、
`framesRef` 里还没有这个窗口，`routeSessionTitle` 静默丢弃，而标题此后不再变化，那一格的
副标题就**永远空着**，直到人手动切一次会话。表征正是「首屏两格副标题都是空的，切一次会话
才出来」。

修法是让 `onWindow` 在登记完之后向那一格发一条 `panes:hello`（`greetFrame`），收方
（`reportSessionTitle`）清掉去重记忆重报一次。两条路各留一条活口：

| 漏的方向 | 谁来补 |
|---|---|
| 招呼先于那一格挂上监听 → 招呼丢了 | 那一格自己启动时的**首发**（此刻外壳早已登记完） |
| 首发先于外壳登记 → 首发丢了 | **招呼** |

`greetFrame` 发在 `refill` **之后**：先把这一格该知道的（cwd）给足，再让它开口重报。两条
是同一种思路的反方向——`refill` 补的是外壳早已知道、而那一格还没听到的东西；`greetFrame`
讨的是那一格早已知道、而外壳当时还收不下的东西。

收方那一侧的规范（第三方窗格可以忽略这一条）在 `docs/base/custom-pane.md`。

> **副标题两格全空那次事故，坏的正是这条链的前提。** 画布还坐在 `conversation` 座上时，
> 每换一次会话整个外壳被卸了重挂：标题板换成新的一份、`framesRef` 也是新的，而旧 iframe
> 还在往上报 —— 一条都认不出来，板上永远是空串。修法不在这条链里，在上一节：把画布搬到
> 不重挂的 `shell.overlay`。

## 「＋」在侧栏底栏，全页只此一枚

它搬过两次家，两次都是被同一件事推的：**这枚按钮该在一个固定的地方，而不是跟着内容长。**

- v1 在侧栏那个 280px 宽的 iframe 里，弹窗会被 iframe 边界裁住，所以按钮只发一条
  `panes:kinds-modal`、弹窗归门外的外壳画
- v2 头一版摆在**每个格子标签栏的右端**（外加空态右上角一枚）。离要放窗格的地方最近，
  代价是格子一多，同一枚按钮就在屏幕上出现四五次——而它们做的是同一件事
- 现在收进**侧栏底栏**（`sidebar.footer.action`，`order: 4`，排在「窗格工作台」那枚之前）。
  位置固定、人不用找，格子的标签栏也干净了

**只在工作台页注册。** 普通界面那边没有画布来接这条信号，摆一枚点不动的钮是骗人；那一页
的入口本来就是「对话 / 轨迹」旁边那排第三方业务页签，点页签直接切。

### 钮跟画布怎么说上话：一条模块级信号线

两头是**两个座位上的两个组件**（钮在 `sidebar.footer.action`，画布在 `shell.overlay`），
没有共同的 React 祖先，props 传不过去。走 `workbenchBus`——一个模块级的极简 emitter，
按钮 `emit("open-picker")`、画布 `subscribe` 到就 `openPicker()`。

同一份 bundle 里的两段代码，**用不着 postMessage 绕出门再绕回来**：那条路要处理同源校验、
要认发方、还得防重放，而这里两头本来就在同一个 JS 作用域里。

没有订阅者时 `emit` 什么都不发生、也不报错——那正是「布局算法还没拉到、画布还没挂上」那种
半截状态：让人多点一下，比甩一句红字强。

空态那一格中央另有一颗「添加窗格」按钮，走的是同一个 `openPicker`。它不是第二个入口，是
**就近再给一条路**：一个格子都没有的时候，人的视线在画布中央，不该被赶去左下角。

弹窗外壳用宿主的 `Modal`（`hostRequire` 拿不到时降级成自己画的一层遮罩，标题栏与那枚 ×
自己补一遍，契约自检格能看出是哪种情形）。点开那一刻**顺手重拉一次 `/panes/kinds`**——
那正是人要看「有哪些窗格」的时刻，实例跑着的时候 attach 进来的插件不刷新页面也看得见。

选完进**放置模式**：幽灵跟随鼠标、经过哪一格就高亮那半边，按一下落定，Esc 取消。落点用
按下那一刻的坐标现算，不吃移动时存下来的那份——直接点（没先划过去）时那份还是空的，
会白按一下没反应。

### 弹窗长什么样：照 VS Code 的快速选择面板

宽 `min(520px, calc(100vw - 40px))`，从上到下三段：**搜索框 / 分组列表（最高
`min(70vh, 560px)`，超了自己滚）/ 底部一行提示**。两条路（`Modal` 与兜底遮罩）装的是
**同一份内容**，只有外面那层壳不一样。

- **搜索框**在最上面，打开就聚焦，占位「搜索窗格…」。按 `label` / `description` / `id`
  子串过滤、不分大小写——名字、那句说明、id 三条路各有各的用户（第三方插件的作者多半
  按 id 想）。过滤之后**空组的分组标题不画**（一句领着空气的话比没有还糟），一条都不中
  给一行灰字「没有匹配的窗格」，而搜索框与底部提示照旧在——不然人连怎么改这个词都看不见。
  用宿主 `Input`；拿不到才退回裸 `input` 贴自己那套 `--pw-*` 皮，**判据是多挂一个类名**
  （`.pw-pick-search-bare`），不靠 CSS 特异度去猜宿主把 `className` 落在了哪个节点上——
  猜错就是把人家输入框的皮扒了。
- **分组**「原生窗格」「第三方窗格」，11px 灰字，只是插在列表中间的小标题。
- **键盘**：↑↓ 移动当前项（**越界回绕、跨分组**——人看到的是一条竖着的列表，分组标题不该
  挡住方向键），Enter 选中，Esc 关闭。监听挂在**弹窗根上**而不是 window：搜索框在它里面，
  所以在输入框里敲 ↑↓ / Enter 一样生效，而左右键、退格一个都不拦。**当前项同时只有一个**，
  鼠标移入哪一行哪一行就是当前项——键盘与鼠标共用同一个「当前」，首次打开是第一项。
- **底部一行提示**（`PICKER_HINT`）跟列表之间一道 1px 分隔线。这句话以前是标题下的
  `description`——那是一行跟标题同宽的大字，比列表本身还占地方。

> **Esc 会不会跟宿主 `Modal` 自己的 Esc 打架？不会，两边各关一次是安全的。** 我们这条
> **既不 `preventDefault` 也不 `stopPropagation`**，让宿主照收；两条路最后都落到同一个
> `onClose`，而它就是 `setPicking(false)`——**幂等**，调两次跟调一次一个样（React 见到
> 同一个值直接不重渲染）。反过来抢着拦下来才有风险：在「宿主先收到」的那种实现里我们
> 这条会变成永远跑不到的死代码，而兜底那条路上根本没有 `Modal`，全靠自己这一条。

#### 为什么行项不能是宿主 `Button`

上一版每一行是一颗 `Button`，实物看下来不成：**它把子元素居中、按内容收缩**，于是每行的
图标起点跟着这一行文字的长短走，一列行项错位成阶梯；描述一长还会换行，把下一行的标题顶得
叠在一起。

行项要的是**一行三列对齐的表格行**，不是「一颗按钮」。所以用原生
`button.pw-pick-item`（`type="button"`，`background: transparent; border: 0; font: inherit`）
自己排 grid：

```text
grid-template-columns: 16px | 1fr | auto
                       图标 | 标题 + 描述 | 徽标
```

列宽**定死在 grid 上、不由内容撑**：描述再长、徽标有没有，图标与标题的起点都在同一条竖线
上。描述**单行 ellipsis**，完整那句进 `title`。徽标**只给第三方**（「组件」/「静态页」，
原生那几种全是一个来路，标了等于没标），而且是**灰色小胶囊**而不是亮蓝文字——它是个注脚，
不该比标题还抢眼。hover 用 `--pw-tab-hover`、当前项用 `--pw-tab-active`，跟标签那两种底
同一套。

这不是「宿主组件不好」，是**用错了零件**：`Button` 解决的是「一颗按钮该长什么样」，
而这里要解决的是「一列行怎么对齐」。同一个弹窗里的外壳、输入框、图标照旧全是宿主的。

## 拖标签要先走够 6px

`beginDrag` 的 mousedown 只做两件事：**把这一格切到这个标签**（点一下选中它，得立刻兑现），
记下起点。走够 `DRAG_THRESHOLD = 6` 个像素才真正进拖拽态——那一刻才 `setDrag`、才盖
`.pw-shield`、才出幽灵。

没越过阈值的 mouseup 就是一次**普通点击**：`drop` 一个字都不跑。这条不能省——跑了的话
「把标签拖回自己这一格中央」那条分支会把它挪到 `tabs` 数组末尾，表现是「我就点了一下，
标签顺序怎么变了」，没法解释。

判据是**欧氏距离**（`passedThreshold`），不是「哪个轴走得多」：按轴判会让 45° 方向要走出
8.5px 才起拖，斜着挪的手感明显比直着挪迟钝。

**分割线拖动不加阈值。** 那条缝的热区只有 6px 宽，人按下去就是冲着拖来的，没有「点一下
分割线」这种操作要保护；加了阈值反而是头 6px 纹丝不动的迟钝感。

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
`/?pane=workbench`，工作台回 `/`。收起成 56px 轨时收成 16×16 图标。**名字与图标跟着模式
走**——工作台页上它叫「标准界面」，不叫「窗格工作台」（一枚指着自己已经在的地方的钮）；
那张对照表与两枚图标为什么是自画的，正本在 `docs/native-views/pane-mode.md`「门口」一节。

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

## 样式：卡片布局与 `--pw-*` token 层

工作台那一页的**中间那一列整个是我们自己的皮**，外加宿主 `.frame` 的底色与详情列。
普通界面（`/`）**一根毛不动**：样式只由 `injectWorkbenchStyle()` 注入，而它只有
`installWorkbench` 调，只在 `?pane=workbench` 那条分支上跑（门禁正面钉了这一条：裸页面
注入的样式里不许出现 `_frame` / `_sidebarCol` / `data-side` / `--pw-`）。

形态照 **VS Code 1.9x 的圆角布局**：窗口底是更暗的一层「井」，上面浮着一张张卡——每个格子
各一张、详情列开着时也一张。每张卡 8px 圆角 + 1px 浅边，卡与卡之间留一道 8px 的沟露出井色，
四周也留同样的边距；那道沟同时就是拖拽热区。

**左侧栏不参与**：它保持宿主原样（贴边、自带 `border-right`），见下面「宿主那两列」。

> **这一节现在是反复迭代的对象。** 上一版是「两格边对边贴紧、热区骑在交界上」，取的是
> 「一整块画布切开几片」的观感；用户看了 VS Code 新版之后拍板换成卡片。两种都成立，只是
> 说的是不同的话：贴紧强调「同一个地方」，卡片强调「各是一件东西」。**改的时候动旋钮，
> 别在各处规则里散着调。**

### 旋钮：四个数，一处改

| 旋钮 | 现在的值 | 管什么 |
|---|---|---|
| `--pw-radius` | `8px` | 卡片圆角 |
| `--pw-gap` | `8px`（**= JS 的 `GAP`**） | 卡与卡之间的沟、舞台离窗口边的距离、分割线热区宽度 |
| `--pw-line` | `border-l1` | 卡边 |
| `--pw-well` | `bg-base` 混 8% 黑 | 窗口底 / 沟里露出来的那层井色 |

`--pw-gap` 的值是从 JS 的 `GAP` **插进模板串**的，跟 `HEADER_H` 一个做法。理由是硬的：
布局计算（格子矩形、分割线矩形、舞台缩进）和 CSS（画在哪儿）**只能有一个源**——两处各写
一个数，第一次调就会走样，而走样的表现是「差一两像素的错位」，不报错、极难发觉。

`--pw-well` 得自己调：**宿主没有比 `bg-base` 更暗的 token**。`color-mix(in srgb, bg-base
92%, black)` 在暗色主题下压出一档更黑的底，亮色主题下自动成浅灰沟——比写死两个十六进制值
省一次明暗对齐。

### 中间为什么要隔一层自己的 token

值一律映射宿主的 `--dsw-alias-*`（同一棵树、同一份 token，明暗主题才切得一致），但外壳
自己的样式串里只出现 `--pw-*`：

| token | 映射 | 用在哪 |
|---|---|---|
| `--pw-bg` | `bg-base` | 卡片的底（格子、标签栏） |
| `--pw-well` | `bg-base` 暗一档 | 舞台、`.frame`——卡与卡之间露出来的那层 |
| `--pw-line` | `border-l1` | 每张卡的 1px 边 |
| `--pw-accent` | `state-business-primary` | 沟 hover / 拖动时亮的那 2px |
| `--pw-text` / `--pw-text-dim` | `label-primary` / `label-tertiary` | 标签名 / 副标题、空态、说明 |
| `--pw-tab-hover` / `--pw-tab-active` | `interactive-bg-hover` / `interactive-bg-active` | 标签的两种底 |
| `--pw-drop` | `label-primary` 12% 半透明 | 落点提示 |
| `--pw-float-bg` / `--pw-float-line` | `bg-layer-2` / `border-l2` | 幽灵、toast、兜底弹窗 |

隔这一层是为了**改一处就改全部**：卡片布局的观感靠的是同一个颜色、同一个圆角、同一个沟宽
被反复用到二十几处，散成字面量就永远差一档。

> **`--dsw-alias-brand-primary` 一处都不许用。** 暗色主题下它是 `#f9fafb` **纯白**——
> 拿它画分割线与落点提示，一拖拽整条缝就白得刺眼，那正是这次返工的起点。宿主自己页签的
> 下划线用的是 `state-business-primary`（`#679efe` 那个蓝，`button-info-fill` 同值），
> 我们跟它同源。落点提示则连蓝都不该用：VS Code 的 `dropBackground` 是中性灰半透明，
> 强调色会让「往这儿放」看起来像「这一格被选中了」。
>
> 门禁钉了这一条：注入的样式文本里不许出现 `brand-primary`。

token 落在 `.pw-stage` 与宿主的 `.frame` 上（后者一挂，侧栏卡、详情卡、那两条拖拽把手就
全都继承得到），另外补两个够不着的地方——`.pw-fallback-modal` 是 stage 的**兄弟**，
`.pw-pick` 会被宿主 `Modal` 传送到 body。一个选择器列表一份声明，不抄第二遍。

### 沟：`GAP` 是实占的，分割线整条落在里面

`computeLayout` 把 `GAP` 当**实占宽度**从两格之间扣掉：`span = rect.w - GAP`，`a` 占
`span * ratio`，分割线元素从 `a` 的右沿起、宽度就是 `GAP`，`b` 从沟的另一侧起。三段拼起来
永远是整块地。

`beginResize` 里那份换算**必须跟着**（`span = own.w - GAP`）。两处但凡差一个 `GAP`，拖动
就跟不上鼠标、越拖越偏——**同一套几何只能有一个说法**。

`.pw-pane` 是一张卡：`border-radius: var(--pw-radius)` + `1px solid var(--pw-line)` +
`overflow: hidden`，外加**必须写的 `box-sizing: border-box`**——矩形是 JS 算好后 inline 塞
进来的，content-box 会让每张卡实际宽出 2px、把沟吃掉两像素。`bodyRect` 相应地把那 1px 边
让回去（内容层的孩子按 stage 坐标绝对定位、不是卡片的后代，不让就会盖住卡边）。

> **内容层的圆角要单独补一次。** `.pw-cell` 挂在 `.pw-layer` 下、**不是 `.pw-pane` 的
> 后代**（那是「iframe 永不换 DOM 父节点」那条规矩的直接后果），所以卡片那句
> `overflow: hidden` 裁不到它——不补的话 iframe 的方角会从卡的圆角里探出两个小尖。
> `.pw-cell` 自己带一份底部圆角，半径减 1px（内容层是从边框**内侧**起算的）。

分割线**平时一根线都不画**：沟本身就是分隔，再描一道就是把「留白分隔」和「画线分隔」两套
手法叠在一起。只有鼠标停在沟上或者正在拖，才在沟里居中亮 2px `--pw-accent`。

hover 那一档挂 `transition-delay: 300ms`，**只加在 hover 这一侧**：鼠标从格子这头划到那
头会扫过好几道沟，不压一下就一路闪蓝；移开时立刻退回去，那是「我没在这儿」的即时反馈。
拖动中那一档（`.pw-divider.is-dragging`）显式写回 `transition-delay: 0ms`——手已经按下去
了，还等 300ms 就是迟钝。判据是 `drag.dividerId === spec.node.id`：`dividers` 每次渲染都
是新算出来的一批，对象引用对不上，只有 split 节点的 id 是稳的。

### 舞台四周也留一圈，宽度跟沟一样

`WorkbenchOverlay` 量出中列矩形之后再让出 `stageInsets()`：

- **上下左永远 `GAP`**。左边不跟侧栏分半——侧栏保持宿主原样、贴着边，舞台自己让满才有一道
  完整的沟
- **右边看详情列开没开**：开着时那张卡自己让了 `GAP / 2`，中间那 8px 正好是宿主那条详情
  拖拽把手（8px 宽、`margin-left: -4px` 骑在列边界上），舞台再让 `GAP / 2`，合起来是一道
  `GAP` 而把手不多不少填满它；关着时那张卡不让边距、把手也不渲染，舞台自己让满

四种组合都有门禁钉着。

### 宿主那两列：`.frame` 换井色，详情列成卡，**侧栏一个字不碰**

工作台模式往宿主身上注入三条覆盖，**一律用 `[class*="…"]` 认 CSS module 的语义类名、
不碰哈希本体**（那半截每次构建都变）。特异度 `(0,1,1)` 压得过宿主自己那条 `(0,1,0)`，
不必写 `!important`。

| 选择器 | 干什么 |
|---|---|
| `.frame` | 底色换成 `--pw-well`——舞台与详情卡之间露出来的都是它 |
| `.frame > .detailsCol` | 成卡：`margin: 8px 8px 8px 4px`、`calc(100% - 16px)` 高、圆角 + 整圈卡边。左边只让 `GAP / 2`，另一半由舞台让，中间那 8px 正好是宿主那条详情拖拽把手 |
| `.frame[data-details-collapsed] > .detailsCol` | 关着时整个不画——列宽是 0 但**边框不会跟着变 0**，`border-box` 下宽度被钳到边框那两像素，屏幕右边会多出一条竖线 |

> **左侧栏不在这张表里，是刻意的。** 曾经把它也做成卡（外边距、圆角、整圈边、连宿主那条
> `border-right` 一起换掉），实物看下来用户拍板撤回：**「保持左侧栏不变」**——它是宿主自己
> 的东西，贴边、自带边线、收成 56px 轨那一套都归宿主管，我们只在中间那一列里画。
>
> 于是舞台左沿**让满 `GAP`**、不跟它分半（`stageInsets` 里左边是常数）。宿主那条侧栏把手
> 照旧骑在轨道边上，左半压在侧栏边线上、右半落在沟里——位置我们不管。

`height` 与 `margin` 两样都写：grid item 拉伸时 margin 已经够了，显式高度是防 `align-self`
被别处改掉；卡的圆角由宿主自己那句 `overflow: hidden` 裁出来。

### 侧栏那条把手：只给一个「能拖」的提示

宿主 `AppFrame` 在侧栏边上渲染着一条**没有任何视觉**的 8px 拖拽热区：
`<div data-side="sidebar" style="left: 侧栏宽px">`，`margin-left: -4px`，拖动中带
`data-dragging="true"`。**只用 `[data-side="sidebar"]` 属性选择器，不碰哈希类名**：那个
类名每次构建都变。

视觉跟格与格之间那道沟同一套：平时什么都不画，`:hover`（延迟 300ms）或
`[data-dragging="true"]` 时在把手正中（也就是侧栏那根边线的位置）亮 2px。

> 早先几版在这儿反复折腾过：贴紧那版要画一根常显 1px 对准宿主的 `border-right` 免得双线，
> 还得把加粗方向掰到左边（画布从中列左沿铺开、会盖住把手右半）；卡片那版一度让侧栏卡与
> 舞台各让一半、把手正好填满沟。**撤回侧栏之后这些将就全没了**：舞台从沟的右沿才开始，
> 把手整条露在外面，居中画一条就完了。
>
> 还考虑过「把线画在画布自己的左边缘」，否决理由留着：侧栏折叠动画期间把手挂着
> `transition: left`、画布靠 `ResizeObserver` 逐帧量，两个跟随节奏差一帧就是一条断成两截
> 的线。**这根线只能有一个画它的人。**

吃了宿主没公开过的东西就得有探针：`DOM_CONTRACT` 里「侧栏那道缝」`applies: sidebarOpen`，
「详情列」「AppFrame」两条的 `purpose` 也写明了工作台在它们身上覆盖了什么。「侧栏列」那条
的 `purpose` 反过来写明**工作台不碰它的样式**——那也是一条得守住的边界。

### 标签栏照 VS Code 那排页签

`HEADER_H = 32`（标签本体 26px + 上下各 3px 呼吸）。标签栏在卡**里面**，跟内容**同一个底、
没有底线**——圆角由卡片那句 `overflow: hidden` 裁出来。横条要是比内容亮一档，一张卡里就
又多了一道分界，那是双重框。

标签 = 图标 + 名字 + **灰色副标题**，标签之间没有竖线，选中是圆角浅块（`--pw-tab-active`）
而**不是下划线**。副标题就是「这一格连在哪个会话上」那句话——以前它挤在标签栏右端一处
（`.pw-session`，已撤），整格几个标签共用一份，说的其实只是**当前选中那一格**的会话；
现在每个标签各取各的 `board.get(tab.id)`，没有就整个 span 不渲染（渲染一个空的会白占一
段 gap）。这一小块抽成了 `PaneTab`，门禁可以当纯函数直接调。

**图标定宽 16、居中，颜色一个字不写**——`currentColor` 跟着标签的文字走，不激活时灰、
激活时亮。定宽是必须的：宿主那批线框字形是 12 / 14 / 16 / 20 各种边长，不框一下一排标签
的文字起点会参差。图标本身从哪儿来见下一节。

**关闭那枚叉只在悬停这枚标签时出现**（选中态不出——那一格正是人在看的，一枚常驻的叉杵在
旁边只会让人担心手滑），盒子 20×20、圆角 4、悬停有底。位置**一直占着**：切的是 `opacity`
不是 `display`，用 `display` 的话标签宽度会在鼠标进出时跳一下，一排标签跟着抖。

叉是**矢量**，不是文本 `×`：那个字符放大之后边缘发虚、基线也对不齐，而这枚叉要长到 20px
的按钮里去。优先用宿主图标集的 `IconCloseOutline16`，拿不到就退回一枚内联 SVG。

拖标签的幽灵长得**就是那枚标签**（同样的图标 + 名字 + 副标题排版），`opacity: 0.6`、
浮层底色、**没有强调色边**——它是被举起来的那个东西，不是一个提示。放置模式（「＋」选完
带着走）那枚同款，只是还没有标签、也就没有副标题，换成那句「点一下放这儿，Esc 取消」。

> **幽灵是 `position: absolute`、住在 stage 里，坐标要减掉 stage 的左上角**
> （`ghostStyle`，有门禁钉着）。写成 `position: fixed` + 直接塞 `clientX` 那版实测偏了整
> 整一个侧栏宽（沙箱里量到 x=992，该在 712）：画布上有 `contain: layout paint`，而
> **`contain: layout` 会把自己变成 fixed 后代的包含块**——「相对视口」当场变成「相对这块
> 画布」，可 `left` 里塞的还是视口坐标。改 `absolute` 之后跟 `hitTest` 说的是同一套坐标
> （那边本来就在减 stage 的 rect）。
>
> 同一条 `contain` 也会把 `.pw-fallback-modal`（`position: fixed; inset: 0`，只在拿不到
> 宿主 `primitives` 时才出场的兜底弹窗）关在中列里。宿主 `Modal` 在场时走的是它自己的
> 传送门，不受影响。

### 图标：`resolveIcon` 把三种写法收成一个节点

描述符里的 `icon` 有三种形状，外壳这一侧统一由 `resolveIcon(icon, size)` 解析：

| 写法 | 谁能给 | 画成 |
|---|---|---|
| `{ host: "IconQueueOutline14" }` | 两种形态都能 | 宿主图标集里那枚线框 SVG |
| React 元素 / 组件 | **只有组件形态** | 原样渲染（组件当场实例化，`size` 递进去） |
| 普通字符串（emoji / 单字） | 两种形态都能 | 一段文本 |

第三档**保留是为了老描述符零改动照样能用**：第三方仓不该因为我们换了图标风格就必须同步
发版。契约那一侧的正本在 `custom-pane.md` 与 `pane-views.md`（含「静态页形态为什么给不了
React 元素」）。

`{ host }` 的名字认不出来时**回退成问号图标，并且只 `console.warn` 一次**——一个图标画不
出来不该让那一格空着，可也不能一声不吭：名字打错是开发期错误，得让人看见。只 warn 一次是
因为渲染每帧都跑，同一个名字刷屏毫无价值。

拿图标的口子是 `hostIcon(name, size)`：`primitives` 里那批 `Icon*` 全是
`fill="currentColor"` 的线框 SVG、收 `{ size, className }`。**它不替人做主**——认不出就回
`null`，兜底由调用点自己决定（标签那边回退成问号，侧栏「＋」那边回退成自己的内联字形）。

> **搬运那一段也得认这三种形状。** `mergeKinds` 里曾经写着
> `typeof kind.icon === "string" ? kind.icon : ""` —— `icon` 只有字符串一种形状时它没错；
> 扩成三种之后，`{ host: … }` 被这一行当场扔成空串，**四枚原生窗格的标签图标全变成了兜底
> 问号**。而两头都是好的：Node 侧发出去的 JSON 里 `host` 好端端在，`resolveIcon` 单独调也
> 解得出宿主组件——门禁一头一尾各验了一遍，**没有一条穿过中间**。
>
> 所以现在合并那一步走 `normalizeIcon`：只判形状、原样搬运，认不出交 `null` 给 `resolveIcon`
> 去兜底。教训不在这一行代码上：**契约字段换形状时，沿途每一段搬运都要跟着换，光改两端
> 不算改完**；门禁也得有一条真的从一头走到另一头。

### 视觉常量在哪

`HEADER_H`（32）、`GAP`（8）、`DRAG_THRESHOLD`（6）都是 `client.js` 里的模块级常量，
**CSS 与布局计算共读同一个**（样式串是模板字符串，直接 `${HEADER_H}` / `${GAP}` 插进去）。
别在样式里再写一遍字面量：布局算出来的矩形跟画出来的框对不上，表现是内容层错位一两像素，
不报错、极难发觉。圆角 `--pw-radius` 只有 CSS 用得着，就直接写在旋钮那一块里。

## 座位学在哪

哪些座位能注册、什么相位下在场、single 座的遮蔽规则这些，正本在 god-slot-probe 仓的
README——那是它的产出。本包用到两个：`sidebar.footer.action`（加法）与 `conversation`
（接管）。
