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
| `sidebar` | sidebar | 上报折叠状态、塞工作台按钮 |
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

### 3. 选视图页签只能靠点它，而且不能定次数轮询

视图环的选中状态住在 ui-conversation 那个包私有的 store 里，外面没有可调的接口，点它的
按钮是唯一的路。

**别用定次数的轮询。** 页签在 hero 相位下整块不渲染，而从 hero 走到对话页中间可能隔着
「用户发出第一条消息」这么长的时间——几秒钟的轮询窗口必然先超时，那一格就一直停在对话
视图上。这个坑在一个空会话起步的新沙箱里一次就撞上了：轨迹格显示的是对话内容。

改成 MutationObserver 盯 DOM，页签一出现就选，**选中一次即 disconnect**——之后用户手点
页签不会被抢回去。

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

## 门口：普通↔panes 模式切换 + 「＋」服务菜单

裸页面（没走 `?pane=`）侧栏底部塞两枚官方风格入口：一枚「普通 ↔ panes」模式切换胶囊
（点一下原地切到 `/panes`，对切靠工作台内部那枚「普通模式」），一枚「＋」圆形图标钮
（点开创开**居中模态大弹窗**，列出已登记的 panes 窗格）。收起成 56px 轨时两枚都收成
16×16 图标（`_collapsed` 判定见上节）。

走 `sidebar.footer.action`——list 座、加法语义，不替换任何东西。侧栏**上部没有可注册的
座位**（ui-sidebar 只声明 workspaces / settings / footer.action 三个，前两个还是 single、
占了就把工作区树或设置入口顶掉），所以入口只能落在底部、跟齿轮同一排。

**「＋」是窗格登记处的模态，不是 DSH 的座。** 打开那一刻现拉 `/panes/kinds`（此刻在册的
窗格全量替换），按 `group` 分成「原生窗格 / 第三方窗格」两段，每项 = 图标 + 名称 + 一句
`description`；`Esc` / 点遮罩关闭。点某项按上下文做动作：普通界面「对话 / 轨迹」切 DSH
页签、其它带去 `/panes?place=<id>` 进放置模式；工作台里点某项直接进放置模式。

**它不依赖 `window.__dshPanesServices` 那套浮层登记处——已退役。** 菜单内容就是 `panes`
服务的注册表（`/panes/kinds`），native-views 跟第三方插件一样走 `panes.register`。

普通界面没有外壳，所以「＋」的模态**在侧栏内页渲染**（React portal 到 `document.body`，
躲开侧栏 rail 的 transform）。工作台**内部**会话列表格里那三枚工具（＋ / VS Code / 重置）
则仍走 postMessage 交给外壳、由外壳在工作台顶层画同款模态——那是另一个座，见 pane-shell
篇「菜单一律画在外壳层」。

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
