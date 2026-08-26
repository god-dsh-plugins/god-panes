# 窗格模式：把一整个 DSH 界面裁成一块

工作台把 `/?pane=<kind>` 交给每个 iframe，client 半（`node/client.js`）读到之后动手裁。
**没有 `?pane=` 参数就什么都不做**——直接开 `/` 的人完全不受影响。

## 六种类型

| kind | 留哪一列 | 额外动作 |
|---|---|---|
| `chat` | center | 收页头、**收输入框**、选视图页签 0 |
| `trajectory` | center | 收页头、**收输入框**、选视图页签 1 |
| `composer` | center | 收页头，**只留输入框**、压成贴边形态（视图区收掉） |
| `details` | details | 喊 `layout.openDetails()` |
| `contract` | —— | **不裁**，在完整界面上逐条验宿主契约（见「契约自检格验四样」节） |
| `full` | —— | 表里没有，一概不裁，就是完整界面 |

表里「收输入框 / 只留输入框」说的都是**有对话流**的时候。空白会话（hero 相位）宿主画的是
另一套东西，三种格各有一套规则，见「hero 相位」一节。

## `workbench` 不是一种窗格

`?pane=workbench` 走的是 `apply` 里**单独那条分支**，不进 `PANE_MODES`、不进 Node 半的
`KINDS`、不 `panes.register`。它是**工作台本体**：画布注册进 `shell.overlay` 座、量着中间
列的矩形贴上去，`conversation` 座只放一个空占位把宿主原生对话页压掉。混进那张表的话
`paneModeCss` 会去裁列、`installPaneMode` 会去挂跟随会话——都是反的；进了 `KINDS` 更荒唐：
那意味着可以把工作台拖进工作台自己的一格里。

外壳这一侧的全部细节（为什么不能坐 `conversation`、矩形怎么量、内容层的 key 只增不动、
两种形态怎么合并、「＋」与放置模式、存档、那一套皮）住 `docs/base/pane-shell.md`。
这一篇只管「裁」。

## `sidebar` 那一种退役了

v1 的外壳是门外的静态页，左栏只能塞一个装着原生侧栏的 iframe——于是要一整套传声筒才能
装得像：

- `watchSidebarCollapse`：盯 `_collapsed` 类，每 800ms 无条件重报一次，外壳照着换那一列
  的宽度（56 / 280 两档）
- `watchModalDialog`：设置面板是 `position: fixed` + `100vw` 算的，280px 宽的 iframe 里
  那张 800px 的卡片被压成一条，所以盯着模态出没、喊外壳把这一格临时铺满整个窗口
- `reportCurrentSession`：会话列表格是「当前会话」的权威信号源，把 cwd 报给外壳转播

**v2 里这三样一起没有了。** stage 就长在 AppFrame 的中间列里，左边**就是**原生侧栏本体：
折叠、设置弹窗、会话列表全是宿主自己在画，宽度归让步链求解器；当前会话 stage 自己从
`useSessions` 读。所以 `PANE_MODES.sidebar`、Node 半 `KINDS` 里那一项、连同 `slot: "side"`
这个字段的唯一用户，一并退役。

留下的结论（那些坑跟代码在不在无关，谁要在 iframe 里装 DSH 界面都会撞上）见本篇末尾
「一个 iframe 边界的硬限制」与 pane-shell 篇。

**输入框只在 `composer` 那一格里出现。** 每格都挂一个编辑器纯属重复——一个工作台开四五个
内容格就有四五个输入框，而它们发的是同一个会话。内容格收掉编辑器座（`[data-composer-seat]`，
它 sticky 贴在滚动容器底部），视图区自然铺满；输入统一走「输入框」格。`full` 是例外，它的
语义就是完整界面。

**这条只在有对话流时成立。** 空白会话那一刻编辑器座里装的不是一条输入条，是整幅 hero
画面，照收就是一格纯黑——那时对话格反而要把输入卡留着，见「hero 相位」一节。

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

## hero 相位：空白会话画的是另一套东西

上面那些裁法**全是按「有对话流」的形状写的**。点一下「新会话」，宿主换成了另一幅画面：

> 不渲染页头、不渲染底部那条输入条，改把**光晕 + 「探索未至之境」标题壳 + 工作区选择器行
> \+ 输入卡**一起塞进 `[data-composer-seat]` 里，在中列**居中**。
> （`ui-conversation/src/client/skeleton/ConversationRoot.tsx:159-193`）

判据是宿主写在会话根上的 **`data-phase`**：`hero`（空白会话）/ `active`（有对话流）/
`settling`（会话正在回放、相位还没定）。这是源码里手写的属性，跟 `data-composer-seat`
同一档可靠，进了 `DOM_CONTRACT`。

**照旧裁的后果是两处实物事故**：对话格整格纯黑（座被收了，而对话流那边本来就一个字都
没有），输入框格只剩标题居中 + 选择器行沉底、输入卡不见了。

> **卡片高度为什么是 0。** `HeroShell` 的根写着 `height: 100%`，它跟卡片那条链（贴边形态
> 给整条祖先链的 `flex: 1 1 0`）**同住一个 flex 列**——一个人就把整列的高度吃光，卡片按
> `basis 0` 分到的剩余空间正好是零。实测量到 `card [0,187,854,10]`、InputBar 根高 0。
> 所以输入框格 hero 下**必须**把标题壳藏掉，这不是审美选择。

### 三种格各留什么

| 格 | 光晕 + 标题壳 | 工作区选择器行 | 输入卡 |
|---|---|---|---|
| `chat` | 留 | 留 | **留** |
| `trajectory` | 留（装饰） | 藏 | 藏 |
| `composer` | **藏** | **留** | 留（撑满剩余高度） |

- **`chat` 一样都不藏**，连座都不收——`hideComposer` 那条改成只在 `[data-phase="active"]`
  下生效。理由是硬的：空白会话没有对话流，hero 就是宿主**为它设计的那幅画面**；这样
  **不管布局里有没有输入框格，点开新会话在对话格里一定能打字**。发出第一句相位转
  `active`，座自己藏回去，不用任何收尾。
- **`trajectory` 留装饰、不给输入**：一格空白总比一格纯黑说得清「这是个新会话」；打字归
  对话格与输入框格，这一格再来一份就是同屏第三张输入卡。
- **`composer` 藏光晕与标题壳、留选择器行**：空白会话发第一句之前要先选工作区，**没选时
  输入卡是 inert 的**——藏了那一行等于把这一格锁死，人对着一个打不动的输入框找不到出路。

`settling` 一条规则都不写：宿主自己给座 `visibility: hidden`，免得先闪一版错的布局出来。

> **两格并存时 hero 期间会有两份输入卡**（对话格一份、输入框格一份），这是**接受的代价**。
> 换来的是「新会话永远能打字」这条不依赖布局的保证；而它只存在于发出第一句之前，相位一转
> `active` 对话格那份就没了。

### 选择器：标题壳只能反着选

光晕与选择器行都有认得出的语义类名（`_heroGlow` / `_heroWorkspaceRow`），**标题壳没有**
——在 `HeroShell` 自己的 CSS module 里它就叫 `.root`，运行时是 `xxxx_root`，跟一堆别的
`_root` 撞在一起。所以输入框格那条**反着选**：

```css
[data-phase="hero"] [data-composer-seat] [class*="_composerStack"]
  > :not([class*="_heroWorkspaceRow"]):not([data-slot]):not(:has([data-composer-card]))
```

读法是「编辑器栈的直接孩子里，**既不是**选择器行、**又不是**任何 slot 出口、里面**也没有**
输入卡的那些」——剩下的正好是光晕与标题壳两个。`:not([data-slot])` 那一条是特意留的：
输入卡与 `conversation.input.dock` 都住在 slot 出口里，把 slot 一并排除，等于**只动宿主
自己画的那两块装饰，第三方注册进来的东西一件不碰**。

轨迹格反过来，两个目标都点得出名字：

```css
[data-phase="hero"] [class*="_heroWorkspaceRow"],
[data-phase="hero"] [data-composer-seat] [class*="_composerStack"] > :has([data-composer-card])
```

后一条藏的是「装着输入卡的那个直接孩子」——它是个 `display: contents` 的 `[data-slot]`，
`display: none` 照样连子树一起收。

`_heroWorkspaceRow` 那条进 `DOM_CONTRACT` 时带 **`applies: "heroPhase"`**：hero 那套形状
只有空白会话才在场，不按状态问一句，自检里它要么永远红、要么永远绿——两种都等于没装探针
（同一个教训的原版见「有些条目要先问『此刻适不适用』」一节）。

**`.composerHero` 那几样不必另写一条压。** 它（`align-self: center`、
`width: min(…)`、`padding-bottom: 32px`）是输入卡的祖先，贴边形态里
`*:has([data-composer-card])` 那条给的 `align-self: stretch` / `width: 100%` / `padding: 0`
全带 `!important`，压得过宿主那条不带 important 的单类名规则，**跟先后顺序无关**。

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

页头收掉之后就看不出在哪个会话里了，所以每格用 `postMessage` 把 `displayTitle` 报给 stage
（`panes:session-title`），标题栏显示成「对话 · Hi」。组件形态窗格走的是 props 里那个可选的
`onTitle`，落点是同一块标题板——见 `docs/base/pane-views.md`。

### 2. 得把这一格拽到旁边几格所在的那个会话上

每格的启动选择各连各的。宿主的启动选择只会连**空白**会话（`connectWorkspace` 复用或新建
blank），实测第二格连上了一个跟谁都不相干的空会话。

`installSkipHero`（名字是历史的，见下）的第一判据是**跟住旁边几格**：
`localStorage['dsh.sessions.current']` 里那个 id **只要在自己的会话列表里就开它**，
空白与否不论——那把钥匙躺着的就是此刻整个工作台公认的「当前会话」，跟随会话那条链读写的
也是它。已经就是它了不重复 open（白重放一次视图）。

只有那份持久化**不可用**（没有 / 认不出 / id 不在自己的列表里）时才轮到兜底：当前已经是
个有内容的会话就认了，否则挑最近一个有内容的会话打开；一个都没有时什么也不做。

> **判据里原本还有一条「持久化指着空白会话就当不可用」，后来删了。** 那是 hero 相位还没法
> 用的年代定的规矩（原话「认它就等于没跳过 hero」）——那时空白会话在窗格里就是一格纯黑或
> 一格压坏的输入卡，宁可跳开。**现在三种格在 hero 相位各有自己的画法**（见「hero 相位」
> 一节），跳过 hero 不再值钱，而**跟随一致性值钱**：实测在工作台里已经进了空白「新会话」
> 的状态下按「＋」临时加一格轨迹，它照老判据自作主张去开了最近那个非空会话——人没做过
> 任何选择，界面却自己分了岔。

> **这一格得自己去开，不能让位给宿主。** 老写法见到持久化里有非空白会话就直接收手，注释
> 写的是「让位给宿主恢复」——可宿主的启动选择只连空白会话，**从不恢复持久化里的那一个**
> （上一段自己就是这么说的）。两边都以为对方会开，结果是刷新 `/?pane=workbench` 之后对话
> 那一格永远停在 hero：顶层页标题跟上了会话名，格子里的 iframe 标题还是「DeepSeek
> Harness」，等多久都不变，人只能去左栏点一下别的会话把它拽回来。**一条注释把两边的责任
> 都说给了对方，这种 bug 不报错、不白屏，只是什么都不发生。**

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
连通道都不同。混着看会得出「stage 广播一下不就完了」这种错结论——stage 广播的是 cwd，
原生格要的是会话 id，而且 stage 根本没有替某一格选会话的接口。

| | 收方 | 通道 | 载荷 |
|---|---|---|---|
| **原生格** | 对话 / 轨迹 / 输入框 / 工具详情…（本包裁出来的） | `localStorage` + `storage` 事件 | 会话 id（或子代理地址） |
| **静态页形态的第三方窗格** | files / git（自制页面） | stage 转播 postMessage | cwd（文件夹） |
| **组件形态窗格** | 星轨 / 图（React 组件） | **props**，不走消息 | cwd（文件夹） |

### 原生格：盯 `localStorage['dsh.sessions.current']`

宿主把「当前会话选择」整值 JSON 持久化在这个键上，形如 `{"sessionId":"session-…"}`；
当前是子代理会话时多一个 `subagentAddress`（`{ parentSessionId, childSessionId, mode }`）。
工作台里每一格都是同源 iframe，**共享同一份 localStorage**——左边原生侧栏里点一下会话，
宿主写这个键，各格的 window 就收到 `storage` 事件。

于是原生格这一侧只有一条规则：`storage` 事件的 `key` 是它，就照着新值切。带
`subagentAddress` 的走 `ctx.sessions.openSubagent(address)`——子代理会话只能靠「父 + 子」
这对地址打开，拿子会话 id 走 `open` 打不到那个视图；其余走 `ctx.sessions.open(sessionId)`。

三条**静默跳过**（都不是错，报出来只会刷屏）：解析不出来 / 没有 sessionId、id 不在自己
的 `snapshot.byId` 里、已经就是 `snapshot.current`。

两条 `storage` 事件自带的性质正好帮了忙，不必自己防：

- **只在别的 window 上触发**——写这个键的那一格自己收不到，不会自己跟自己打转
- **写入同值不触发**——宿主重复写同一个选择不会激起一轮切换

监听走 `ctx.effect` 注册，插件卸载 / 热重载时跟着摘掉，否则新旧两份一起响应同一个事件。

**不裁的那两种不挂**：`contract` 自检要在一个稳定的 DOM 上逐条验形状，中途换会话只会把
它搅乱；`full` 本来就是完整界面、有自己的会话列表可点。

### 第三方窗格：stage 转播 cwd

v1 里这份信号来自「会话列表格」（`?pane=sidebar`）——它是唯一在 runtime 里、又知道用户
点了哪个会话的地方，所以要 `postMessage` 一条 `panes:current-session` 出门给外壳。

**v2 的 stage 自己就在 runtime 里**，直接从 `useSessions` 读同一份快照，那条上报整条退役
（`panes:current-session` 没有发方了）。stage 登记服务端白名单后广播 `panes:set-workspace`
给静态页形态那些 iframe——它们不在 runtime 里、没有 `ctx.sessions` 可用，这份转播是它们
唯一能拿到「当前文件夹」的通道。消费方那一侧的规范在 `docs/base/custom-pane.md`。

组件形态两条都不走：`cwd` 是 props，见 `docs/base/pane-views.md`。

**去重的道理没变**（只是搬了地方）：会话列表任何一点动静都会让 stage 重渲染（标题变了、
某个会话在跑、子代理目录刷新…）——不挡一下就是十几秒 POST 二十几次。判据是真正有意义的
那两个字段：`sessionId` + `cwd` 跟上次一样就不发。

## 门口：普通界面 ↔ 工作台

侧栏底部走 `sidebar.footer.action`——list 座、加法语义，不替换任何东西。侧栏**上部没有
可注册的座位**（ui-sidebar 只声明 workspaces / settings / footer.action 三个，前两个还是
single、占了就把工作区树或设置入口顶掉），所以入口只能落在底部、跟齿轮同一排。

**两种页面挂的是同一枚钮**，方向由 `toggleMode` 按 `?pane=` 现判：裸页面去
`/?pane=workbench`，工作台回 `/`。v2 之后两侧都是顶层页面（工作台不再是一层外壳套
iframe），所以不必再区分 `window.top` 与 `window.location`。收起成 56px 轨时收成 16×16
图标（`_collapsed` 判定见 DOM 契约表）。

**但名字与图标跟着模式走**——同一枚钮，两页上说的不是同一句话：

| 这一页 | 图标 | 文字 / `label` | title |
|---|---|---|---|
| 普通界面 | `ICON_PANES`（四宫格） | 窗格工作台 | 切换到窗格工作台 |
| 工作台 | `ICON_STANDARD`（一整块） | **标准界面** | 切回标准界面 |

> 早先两页都写「窗格工作台」。在工作台页上那就是**一枚指着自己已经在的地方的钮**，而它
> 干的事偏偏是切回 `/`——用户一眼看出来的正是这一处。

两枚图标是**成对**的：四宫格合成一整块，同 viewBox、同圆角、同 1.2 描边。这一对是自画的，
不是宿主图标——那 62 枚 `Icon*` 里没有贴切的：`IconFullscreenOutline16` 的箭头朝外，说的是
「进全屏」，方向反了；`IconChevronLeftOutline14` 只是个光秃秃的「返回」，不说明回到哪儿。
**收成 56px 轨之后文字一个字都不在了，全靠这两枚能对读。**

判据是注册那一刻塞进 props 的 `inWorkbench`（`apply` 里那次 `paneKind` 判定的下游），
**组件自己不读 `location`**：一是「这一页是哪种模式」不该有第二个说法，二是这枚组件要能被
门禁当纯函数直接调，现读全局地址就得为它造一个假 window。注册的 `label`（无障碍名、也是
收成轨时的名字）跟按钮上那行字取同一个常量。

**两边都不给「＋」。** 普通界面那里已经有更短的路：第三方业务窗格（星轨 / 图 / files…）
由 `registerNativeViews` 挂成了「对话 / 轨迹」旁边的原生视图页签，点页签直接切，比先开
一个弹窗再选一次少一步；工作台的「＋」摆在 stage 每个格子标签栏的右端，离要放窗格的
地方最近。v1 那颗「只发 `panes:kinds-modal` 信号」的按钮连同那条消息一起退役。

### 普通界面的业务页签：优先组件形态

`registerNativeViews` 把两份清单合并（`/panes/kinds` + `paneViews.list()`），**同 id 时
渲染组件、不套 iframe**；只有 `src` 的才 iframe。`paneViews` 一有动静就整批重建注册，
所以**晚到的第三方也会出现**，不必刷新页面。

重建时目标座位可能正好不在场（`conversation.view` 由 ConversationRoot 声明，锁死相位下
不渲染），所以每一次 register 各自 `try`——一个不成不该带倒其余几个。

**这排页签也跟随会话。** `conversation.view` 是 session 座，框架给的标准 props 里就有
`useSessions`——**每个页签自己读 cwd**，这里没有一个「stage」在中间转发。所以：

- 组件形态（`ViewPane`）：`cwd` / `sessionId` 从 `useSessions` 取，当 props 交给组件；
  cwd 一变就 `POST /panes/workspaces` 登记白名单——组件的 Node 半照样吃 `root` 参数、
  照样查那份集合，**谁把 cwd 交出去谁就得先登记**
- 静态页形态（`ViewFrame`）：把自己的 `contentWindow` 报上来，收 `panes:set-workspace`

登记与广播走的是跟工作台**同一套** `createWorkspaceSync`（按 `sessionId + cwd` 去重——
会话列表标题变了、某个会话在跑都会让这里重渲染，不挡一下就是白 POST 一串）。

选择器一律返回**字符串**、不返回对象：这类 hook 底下是 `useSyncExternalStore`，每次返回
一个新对象会被判成「变了」，一路重渲染到死循环。

## 契约自检格验四样

开一格「契约自检」（`?pane=contract`），它在**完整的**界面上逐条跑一遍本包吃的宿主形状。
四节：

| 节 | 内容 | 断了会怎样 |
|---|---|---|
| **DOM 形状** | `DOM_CONTRACT` 那十几条选择器，各数一遍命中几个 | 三列那几条断了整格显示完整界面，一眼看得出；视图页签那条断了是**静默失效**——轨迹格显示对话内容 |
| **CSS 变量** | 三道出厂尺寸上限，各在各的落脚点上量（变量只往下继承，站在定义处的祖先上读不到） | 输入框那一格压不平 |
| **宿主服务方法** | `slots` / `sessions` / `layout` 那几个方法在不在 | 这类断了是**响亮的**，列出来只是为了摆全依赖面 |
| **模块表（平台种子词）** | 七个 `PLATFORM_MODULES` 逐个真 `hostRequire` 一遍，列出拿到什么导出 | 拿不到就退回自己画的朴素控件——工作台还能用，只是不跟宿主一套皮 |

### 有些条目要先问「此刻适不适用」

DOM 那一节里有五条不是「永远该在」的：

| 条目 | `applies` | 什么时候在场 |
|---|---|---|
| `[class*="_collapsed"]` | `sidebarClosed` | 侧栏**收起**成轨时 |
| `[data-side="sidebar"]` | `sidebarOpen` | 侧栏**展开**时（一收起宿主就整个不渲染那条拖拽把手） |
| `div[data-side]` | `anyColumnHandle` | 侧栏展开**或**详情列打开时——两条把手是**一起有无**的一族，两列都收着就一枚都没有 |
| `[class*="_heroWorkspaceRow"]` | `heroPhase` | **空白会话**（hero 相位）时——发出第一句相位转 active，hero 那套整块不渲染 |
| `div[class*="_tabs"] > button` | `activePhase` | **有对话流**（active 相位）时 |

前三条是一族，判据全是 AppFrame 往 `.frame` 上挂的那两个折叠标记
（`data-sidebar-collapsed` / `data-details-collapsed`，**收起时才有这个属性**）：头两条互为
镜像，第三条是它俩的并集。后两条是另一族，判据是会话根上的 `data-phase`（见「hero 相位」
一节），也互为镜像。全部集中在 `DOM_APPLIES` 那张表里。不适用的那条在报告里是**灰的
「不适用」，不计入红条**；适用却找不到才是红的「断了」。

> **页签那条的判据写的是 `=== "active"`，不是「非 hero」。** 宿主那句
> `hideChrome = blank && composerPhase === 'blank'`
> （`ui-conversation/src/client/skeleton/ConversationSession.tsx:77`）在 hero **与
> settling** 下都成立，整个 `<header>` 连页签一起隐掉；写成「非 hero」会把 settling 那一
> 小会儿算成该验，报一次转瞬即逝的红。
>
> 它是**放宽 `installSkipHero` 判据的连带**：那之前自检格总会被拽到一个有内容的会话上，
> 页签必然在场；现在空白会话下新开的自检格会老老实实停在 hero，不加这条 `applies` 就是
> 一条自己造的假警报——正是下面那段注脚警告过的坏法。

**「收起」不只是人点的**：视口窄于 `SIDEBAR_AUTO_COLLAPSE` 时宿主会自动收侧栏，而工作台
里每一格都是个不宽的 iframe——自检那一格默认就是两列全收着，三条里有两条本就不在场。

> **这套判据是一次假警报换来的。** 两条早先只标了个笼统的 `stateful`（「不在也别算断」），
> 于是自检格里「侧栏那道缝」**永远**显示「不在」——那一格是个不宽的 iframe，宿主按视口宽度
> **自动**把侧栏收成轨。更糟的是反过来：宿主哪天真把那条把手删了，这一条也永远红不起来,
> 探针等于没装。**一个自检工具，宁可少报也不能瞎报**——报错几次人就不看它了；而一条永远
> 不会红的探针，比没有探针更坏。

清单里必须有这两条，因为它们吃的都是宿主没公开过的东西：一个 CSS module 类名、一条 data
属性。工作台把自己那套分割线视觉画在后者身上，见 `docs/base/pane-shell.md`「样式」一节。

**想真验一遍那条缝，把侧栏展开再点「重新检查」。**

还有一条**没有 `applies`、断了就是真断**：`[data-slot="conversation"]`。窗格模式收列用的是
`display: none`，而被收掉的元素照样在 `querySelectorAll` 里——它没有「此刻不适用」这种状态。
工作台的画布住
`shell.overlay`、位置全靠量它的**父节点**（中列本体）——它自己 `display: contents`、rect
恒为 0，量它等于量了个寂寞。这条要是没了，画布就贴不到中列上。`data-slot` 是宿主公开稳定
的寻址契约（`ui-renderer/src/client/scoped-slots.tsx:669-679` 的注释写明锚点的存在不随注册
抖动），照理不会断，但它是画布定位的唯一支点，值得有一根探针。

**模块表那一节是 v2 加的，而且是有来历的**：slot-probe 当年查启动图的动态包表、判定
`@deepseek-ai/dsh-client-ui-primitives`「模块表 require 不到」，那份结论把 v1 推去了门外
静态页那条路。它查错了表——共享清单在 `packages/client/web/src/platform.ts`。这一节的
意义就是**别再让一份传闻替人做决定**：逐个真问一遍，拿到什么当场列出来。

每一条各自 `try`：模块表对认不出的名字是抛错，一个不在场不该把后面几个一起带没。

### 头一遍什么时候画：等页签出现，不等秒数

**判据是「视图页签出现了没有」（MutationObserver 盯 DOM），8 秒兜底照画。**

早先这里写的是 `setTimeout(draw, 1500)`，实测首帧稳定画出「1 条对不上」——那 1.5 秒早于
`installSkipHero` 跳过 hero，而 hero 相位下页签整块不渲染，于是「视图页签」那条当场报断；
点一下「重新检查」或刷新就全绿。**一个升级后用来发现界面变了的工具，自己先给了个假警报**
——那是最糟的一种坏法，人会开始不信这张表。

调大秒数解决不了：`installSkipHero` 要等会话列表就绪才跳得过去，中间可能隔着一次冷启动、
一次列表拉取，加秒数只是把假警报的概率往下压、压不到零。盯 DOM 才是判据本身。

兜底那 8 秒也不能省：页签永远不会出现的情形是有的（全新实例一个有内容的会话都没有、或者
这一格就停在 hero 相位），那时该让人看见报告并自己判断，而不是对着空白等下去。**那份报告
里「视图页签」是灰的「不适用」而不是红的「断了」**——判据见上面那张 `applies` 表。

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

本包整插件级碰三个：`slots` / `sessions` / `layout`。加代码碰到新服务，记得同步加进
`exports.inject`。

**`paneViews` 是例外，刻意不写进那张表。** 整插件级 `inject` 是**等待语义**：panes 的
client 半没起来（没装、版本旧、attach 顺序在后）时整个 fiber 会静默 PENDING，连对话 /
轨迹那几格的裁切都不生效——为一个「有更好，没有也能用」的服务赔上全部能力，不划算。
局部 `ctx.inject(["paneViews"], …)` 的语义正好：服务缺席时那段回调根本不跑，组件形态
窗格只是不出现。

## 座位学在哪

哪些座位能注册、什么相位下在场、single 座的遮蔽规则这些，正本在 god-slot-probe 仓的
README——那是它的产出。本包用到三个：`sidebar.footer.action`（加法）、
`conversation.view`（加法，第三方业务页签）、`conversation`（**接管**，工作台，
三条硬规则见 `docs/base/pane-shell.md`）。
