# 窗格模式：把一整个 DSH 界面裁成一块

外壳把 `/?pane=<kind>` 交给每个 iframe，client 半（`node/client.js`）读到之后动手裁。
**没有 `?pane=` 参数就什么都不做**——直接开 `/` 的人完全不受影响。

## 七种类型

| kind | 留哪一列 | 额外动作 |
|---|---|---|
| `chat` | center | 收页头、**收输入框**、选视图页签 0 |
| `trajectory` | center | 收页头、**收输入框**、选视图页签 1 |
| `composer` | center | 收页头，**只留输入框**、压成贴边形态（视图区收掉） |
| `details` | details | 喊 `layout.openDetails()` |
| `sidebar` | sidebar | 上报折叠状态、塞工作台按钮、上报当前会话 |
| `contract` | —— | **不裁**，在完整界面上逐条验宿主契约（见 host-contract 篇） |
| `full` | —— | 表里没有，一概不裁，就是完整界面 |

**输入框只在 `composer` 那一格里出现。** 每格都挂一个编辑器纯属重复——一个工作台开四五个
内容格就有四五个输入框，而它们发的是同一个会话。内容格收掉编辑器座（`[data-composer-seat]`，
它 sticky 贴在滚动容器底部），视图区自然铺满；输入统一走「输入框」格。`full` 是例外，它的
语义就是完整界面。

## 输入框那一格压成贴边形态

出厂的编辑器是「一张圆角卡片浮在留白里」——为「贴在长长的对话流底部」设计的。一整格
单给输入框时那套留白全是浪费：卡片限宽 780px、左右各留 16px、文本区最高只长到 336px，
把格子拉多高都没用。所以这一格把它整个压平、铺满。

**不自己重写一个输入框。** 那个东西不是一个 textarea，是三层叠出来的——透明 textarea
收键盘、隐藏 mirror 撑高度、backdrop 画 `@文件` 引用与斜杠命令的高亮——上面还挂着斜杠
命令菜单、@ 引用、图片粘贴、模型选择器、发送/停止态、草稿持久化、IME 组合。自己写要么
全丢，要么去摸那几个包私有的 store 一个个接回来。而「顶满没空隙」是纯视觉诉求，覆盖
CSS 就能完全满足。

选择器只认 data 属性——`[data-composer-card]` / `[data-input-scroll]` /
`[data-input-backdrop]`。CSS module 的类名带构建哈希（`uV2eYG_card` 这种），认不得。

卡片与滚动容器之间隔着几层一个 data 属性都没有的包装（hero 壳、编辑器座、stack、
InputBar 根），用 `:has([data-composer-card])` 认——**那正好就是整条祖先链**，一条规则
把高度逐层传到底。

### flex-basis 必须写 0，不能写 auto

链上每层的 `flex` 都是 `1 1 0`。写 `auto` 是「先按自己的内容量地方、再分剩下的」，于是
输入的字一多，这条链就去抢同层兄弟的位置——会话统计行（「3 轮 · 3 步 | LLM 46.4s」）
是卡片的兄弟、`flex: 0 1 auto` 可被压缩，实测输入 60 行后卡片从 270px 涨到 288px，把它
压掉 18px。`basis: 0` 把高度跟内容量彻底脱钩，剩余空间分多少就是多少。

唯一的例外是文本三层那个容器（`:has([data-input-backdrop])`），它要 `1 0 auto`：高度由
mirror 撑，内容短时拉满整格、内容长时照常顶出滚动条，不能让它被压缩。

### 三个出厂尺寸上限走 CSS 变量改

`--dsh-composer-side-clearance`（16px 侧边留白）、`--dsh-composer-card-max-width`
（748+32px 卡片限宽）、`--dsh-composer-text-max-height`（336px 文本天花板）。定义在
`[data-conversation-scroll]` 上，好让整棵子树都吃到——hero 壳在编辑器座**外面**，定义
在座上它拿不到。

卡片限宽写 `100%` 不写 `none`：hero 壳的宽度是
`min(calc(变量 + 2 * 侧边留白), 100%)`，塞 `none` 进 `calc` 是非法值、整条声明会失效。

### 文字与按钮的内边距要留着

文字层 `4px 12px 0 16px`、按钮排 `2px 8px 6px` 这两处不动。它们是必要的呼吸，一起砍掉
是文字直接贴着边框，反而难用。「顶满」指的是卡片顶满格子，不是字顶满卡片。

### 一个 iframe 边界的硬限制

斜杠命令与 `@` 引用的菜单是往输入框**上方**弹的，它被 iframe 边界硬裁——**这一格做得
太矮时菜单会看不全**。纵向顶满反而缓解了它：卡片变高、锚点跟着更高。

## 裁的手法：覆盖 AppFrame 的 grid

AppFrame 是一个 CSS Grid，三列（sidebar / center / details）。裁法是把 `grid-template-*`
覆盖成单格，留下的那一列 `grid-area: only`，其余两列 `display: none`。

三列没有 data 属性，只能认 CSS module 的语义类名——`div[class*="_centerCol"]` 这一类。

**选择器一律从 `client.js` 顶部那三张契约表取，不在各处写字面量。** 那些依赖是宿主随时
可能改的东西，散着写就会漏改一处、静默失效；依赖面本身与升级后怎么自检见
host-contract 篇。

## 三件必须做对的事

### 1. 会话页头得收掉，选择器要认准 `<header>`

那套页头在格子里是双重标题（格子自己的标题栏已经写了类型），而且那排视图页签点一下会让
这一格显示成别的东西、跟它的身份冲突——视图切换归窗格类型管。

选择器是 **`header[class*="_header"]`**：那是 `<header>` 标签不是 div，写成
`div[class*="_header"]` 一个都匹配不上。

页头收掉之后就看不出在哪个会话里了，所以每格用 `postMessage` 把 `displayTitle` 报给外壳，
标题栏显示成「对话 · Hi」。

### 2. 得把这一格拽到有内容的会话上

每格的启动选择各连各的。宿主的启动选择只会连**空白**会话（`connectWorkspace` 复用或新建
blank），实测第二格连上了一个空白会话，而 hero 相位下页头整块不渲染、页签根本不存在，
切视图无从谈起。

`installSkipHero` 反过来：列表就绪后挑最近一个有内容的会话打开。已经落在对话页上就不抢，
一个有内容的会话都没有时什么也不做（只能停在 hero）。

**但持久化里有可用选择时这条整个让位**——见下一节。挑「最近一个非空会话」是没得选时的
兜底，一旦知道用户上次点的是哪个，再自作主张就是刷新一格跳到别的会话上、跟旁边几格散开。

### 3. 选视图页签只能靠点它，而且不能定次数轮询

视图环的选中状态住在 ui-conversation 那个包私有的 store 里，外面没有可调的接口，点它的
按钮是唯一的路。

**别用定次数的轮询。** 页签在 hero 相位下整块不渲染，而从 hero 走到对话页中间可能隔着
「用户发出第一条消息」这么长的时间——几秒钟的轮询窗口必然先超时，那一格就一直停在对话
视图上。这个坑在一个空会话起步的新沙箱里一次就撞上了：轨迹格显示的是对话内容。

改成 MutationObserver 盯 DOM，页签一出现就选，**选中一次即 disconnect**——之后用户手点
页签不会被抢回去。

### 视图格还要一个常驻盯守

**视图选择是按会话存的**——住在 ui-conversation 那个 session scope 的 chat store 里，
一个 `view` 字段。所以启动时选那一次只管住了当时连上的那个会话：跟随会话切到一个从没
选过轨迹的会话，它的 `view` 是缺省的对话，轨迹格就显示对话内容。实测从 A3 切到 A1 后
轨迹格是「Think / 好」那些对话消息，切回 A3 又正常——正是这个。

修法是给 `viewIndex` 那两种格挂一个**常驻的 MutationObserver**，判据只有一条：目标页签
不是 `tabActive` 就点一次。

**判据只看 DOM，不看会话列表。** 早先按 `sessions.list` 的 `current` 变化触发重选，栽在
时序上：`current` 是先变的、DOM 还是旧会话那份、目标页签此刻**正是选中态**，一看「已经
选中了」就收手，等新会话渲染出来回落成对话时已经没人在盯了。盯 DOM 就不必猜谁先变，
会话是怎么换的（本格 `installSkipHero` 开的、跟随 `storage` 事件切的、用户在别处点的）
也一概不用管。

**必须连 `attributes` / class 一起收**：换会话时页签按钮不增不减，变的只是谁挂着
`tabActive`，只盯 `childList` 那次回落根本通知不到。

常驻不会跟用户打架——`chat` / `trajectory` 都是 `hideHeader: true`，页签栏整个被收掉了，
那一格里根本没有可点的页签。所以不需要「盯一阵子就收手」那种窗口。

### `attributeFilter` 与 `attributes` 得一起写

```text
Failed to execute 'observe' on 'MutationObserver': The options object may only set
'attributeFilter' when 'attributes' is true or not present.
```

给了 `attributeFilter` 却把 `attributes` 写成 `false`，浏览器**当场抛**——而这发生在
apply 期，整个 client 插件不加载，那一格只剩一句 "Failed to load plugins"。踩过一次：
把 `attributes` 写成一个按参数算出来的布尔值，某条路径上算成了 `false`。

`node --check` 看不出来（语法完全合法），测试替身也曾看不出来（那是个什么都不管的空壳）。
现在 `client-bundle.test.ts` 里的假 `MutationObserver` 抄了这条校验，且 `fakeCtx.effect`
会真的跑工厂函数——挂在 `ctx.effect` 里的 observer 因此在门禁里就会被 observe 一遍。

## 跟随会话：两条链，别搞混

「左边点到哪个会话，右边几格跟着切」这件事有**两条完全不同的链**，收方不同、载荷不同、
连通道都不同。混着看会得出「外壳广播一下不就完了」这种错结论——外壳广播的是 cwd，
原生格要的是会话 id，而且外壳根本没有替某一格选会话的接口。

| | 收方 | 通道 | 载荷 |
|---|---|---|---|
| **原生格** | 对话 / 轨迹 / 输入框 / 工具详情…（本包裁出来的） | `localStorage` + `storage` 事件 | 会话 id（或子代理地址） |
| **第三方窗格** | files / git / 星轨 / 图（自制页面） | 外壳转播 postMessage | cwd（文件夹） |

### 原生格：盯 `localStorage['dsh.sessions.current']`

宿主把「当前会话选择」整值 JSON 持久化在这个键上，形如 `{"sessionId":"session-…"}`；
当前是子代理会话时多一个 `subagentAddress`（`{ parentSessionId, childSessionId, mode }`）。
工作台里每一格都是同源 iframe，**共享同一份 localStorage**——会话列表格里点一下会话，
宿主写这个键，别的格子的 window 就收到 `storage` 事件。

于是原生格这一侧只有一条规则：`storage` 事件的 `key` 是它，就照着新值切。带
`subagentAddress` 的走 `ctx.sessions.openSubagent(address)`——子代理会话只能靠「父 + 子」
这对地址打开，拿子会话 id 走 `open` 打不到那个视图；其余走 `ctx.sessions.open(sessionId)`。

三条**静默跳过**（都不是错，报出来只会刷屏）：解析不出来 / 没有 sessionId、id 不在自己
的 `snapshot.byId` 里、已经就是 `snapshot.current`。

两条 `storage` 事件自带的性质正好帮了忙，不必自己防：

- **只在别的 window 上触发**——写这个键的那一格自己收不到，不会自己跟自己打转。所以
  会话列表格也照挂这个监听，无害
- **写入同值不触发**——宿主重复写同一个选择不会激起一轮切换

监听走 `ctx.effect` 注册，插件卸载 / 热重载时跟着摘掉，否则新旧两份一起响应同一个事件。

**不裁的那两种不挂**：`contract` 自检要在一个稳定的 DOM 上逐条验形状，中途换会话只会把
它搅乱；`full` 本来就是完整界面、有自己的会话列表可点。

### 第三方窗格：外壳转播 cwd

会话列表格（`?pane=sidebar`）把 `{ sessionId, cwd, title }` 报给外壳
（`panes:current-session`），外壳登记服务端白名单后广播 `panes:set-workspace`。第三方
窗格不在 DSH runtime 里、没有 `ctx.sessions` 可用，这份转播是它们唯一能拿到「当前文件夹」
的通道。消费方那一侧的规范在 `docs/base/custom-pane.md`。

**这条上报必须去重。** 它挂的是 `sessions.list.subscribe`，而那个列表任何一点动静都会
通知（标题变了、某个会话在跑、子代理目录刷新…）——实测 17 秒抓到二十几条一模一样的
消息，外壳每条都要 POST 一次白名单再广播一轮。判据就是真正有意义的那两个字段：
`sessionId` + `cwd` 跟上次一样就不发。

## 侧栏不归工作台管

左栏就是 `?pane=sidebar` 的原生侧栏，**不覆盖它的折叠逻辑、不替它决定宽度**。这里只当
传声筒：MutationObserver 盯 SidebarRoot 根上那个 `_collapsed` 类，状态一变 postMessage 报
给外壳；外壳把这一列在 56 / 280 之间换，主区被推挤是 flex 天然的结果——原生那个手感就是
这么回来的。

判据只能看那个类名：

- **不能量宽度**——列宽被窗格模式的 CSS 覆盖过，量出来永远是满的
- **也不能数文字**——折叠轨的标签是「visually hidden」，DOM 里照样在，实测折叠态仍有
  7 个字符，差点就被骗过去

早先的版本把侧栏当成工作台的一列自己管宽度、自己 toggle，手感完全不对。

### 设置弹窗怎么弹：让这一格临时铺满窗口

DSH 设置面板（`ui-settings-general` 的 `SettingsRoot`）是一层
`.overlay { position: fixed; inset: 0; z-index: 1000 }` 遮罩加一张
`.panel { width: 800px; max-width: calc(100vw - 48px) }` 的居中卡片，标了
`role="dialog" aria-modal="true"`，**渲染在会话列表格自己那个 document 里**。

坑在 `fixed` 与 `100vw` 都是**相对 iframe 的视口**算的：那一格只有 280px 宽，于是
`100vw - 48px` = 232px，800px 的卡片被压成 232px，整张设置面板挤成一条。早先的做法是
干脆拦掉设置按钮、提示「回主页面用」——那是绕开，不是修。

现在的修法**一个字都不动 DSH**：让那个 iframe 临时铺满整个窗口，它的视口就是真实视口，
卡片按 800px 画。链路两段：

1. 侧栏格 `watchModalDialog` 盯 DOM 里有没有 `[role="dialog"][aria-modal="true"]`，
   状态一翻转就 `postMessage({ type: "panes:modal", open })` 给外壳（只在翻转时发，
   DOM 变动通知太密）
2. 外壳收到 `open: true` 就给左栏加 `.is-modal`（`position: fixed; inset: 0; z-index: 70`，
   高于「＋」弹窗那层 60），`false` 移除、宽度回到那两档

判据用无障碍语义而不是 CSS module 类名：`role` / `aria-modal` 是宿主源码里手写的，
`aria-modal="true"` 更是「这是个模态」的定义本身，比 `_overlay` 那种带构建哈希的类名
稳得多。代价是它认的是**任何**模态对话框——将来 DSH 在侧栏里弹别的模态也会一并铺满,
那正是想要的效果。

**铺满期间要把侧栏那一列钉住。** 那一列是 `grid-area: only` + `width: auto`，跟着铺满
就变成一条一千多像素宽的侧栏摊在遮罩后面。所以 `paneModeCss` 的 sidebar 分支加了两条
`body:has([role="dialog"][aria-modal="true"])` 前缀的规则，把列宽钉回它自己那两档
（展开 280 / 收起成轨 56）；没有模态时这两条完全不生效。

## 门口：普通↔panes 模式切换 +（只在工作台里的）「＋」

侧栏底部走 `sidebar.footer.action`——list 座、加法语义，不替换任何东西。侧栏**上部没有
可注册的座位**（ui-sidebar 只声明 workspaces / settings / footer.action 三个，前两个还是
single、占了就把工作区树或设置入口顶掉），所以入口只能落在底部、跟齿轮同一排。

**两种宿主塞的不是同一套：**

| | 模式切换胶囊 | 「＋」打开其他服务 |
|---|---|---|
| 普通界面（无 `?pane=`） | 有 | **没有** |
| 工作台侧栏格（`?pane=sidebar`） | 有 | 有 |

模式切换点一下原地切到 `/panes`（对切靠工作台里同一枚按钮，`toggleMode` 认上下文：
裸页面去 `/panes`、工作台侧栏顶层回 `/`）。收起成 56px 轨时收成 16×16 图标
（`_collapsed` 判定见上节）。

**普通界面为什么不给「＋」。** 那里已经有更短的路：第三方业务窗格（星轨 / 图 / files…）
由 `registerNativeViews` 挂成了「对话 / 轨迹」旁边的原生视图页签，点页签直接切，比先开
一个弹窗再选一次少一步；而 DSH 界面裁切出来的那几种（输入框 / 工具详情 / 会话列表 /
完整界面 / 契约自检）本来就只在工作台里才有意义，在普通界面列出来点了也只能跳去
`/panes`。所以那一枚在普通界面是纯多余。

**「＋」这一侧不画任何界面。** 它就是一颗按钮，点击 = 发一条 `panes:kinds-modal` 给外壳，
弹窗（现拉 `/panes/kinds`、按 `group` 分组、点某项进放置模式）全在外壳顶层画。窄 iframe
里画的弹窗会被边界裁住——这是修过一次的坑，见 pane-shell 篇「菜单一律画在外壳层」。
因此 `PanesAddButton` 没有任何本地状态，页内菜单、模态、`react-dom` portal 那一整套
（连同 `.panes-modal-*` 样式）都已删除。

**它不依赖 `window.__dshPanesServices` 那套浮层登记处——已退役。** 弹窗内容就是 `panes`
服务的注册表（`/panes/kinds`），native-views 跟第三方插件一样走 `panes.register`。

## 一个会崩整格的坑

`ctx.layout.openDetails()` **不能在 apply 期直接调**。LayoutController 的面板动作要等
AppFrame 挂载后才接线，早调会抛：

```text
layout: panel actions not wired (root entry not mounted)
```

而这个抛错发生在 apply 期——整个 client 插件不加载，那一格只剩一句
"Failed to load plugins"。要挂载后重试（现在是 40 次 × 150ms）。

## 要碰宿主服务，必须在 inject 里声明

客户端 cordis 对未声明的服务是**抛错**、不是给 undefined：

```text
cannot get property "workspaces" without inject
```

本包碰三个：`slots` / `sessions` / `layout`。加代码碰到新服务，记得同步加进
`exports.inject`。

## 座位学在哪

哪些座位能注册、什么相位下在场、single 座的遮蔽规则这些，正本在 god-slot-probe 仓的
README——那是它的产出。本包只用到 `sidebar.footer.action` 一个座。
