# CLAUDE.md — god-panes

窗格工作台 UI 仓：**panes 服务 + native-views**，从 `26082214eyj\god-plugin-base` 拆出。

**base 变成纯 god 插件底座**（pluginData + pluginSkill），UI 是**可选**模块——想要窗格工作台 /
原生业务页签才装本仓。本仓独立 tag、列车制发版（`26.08.x`），发 UI 不再打 base 仓的 tag。

这个目录是**唯一的 git 仓**，仓根同时就是**项目层**：文档、方案、决策住这一层，两个插件包各
住一个 npm 工作区成员目录。一个仓一条历史，写文档与改代码是同一批提交。

```
panes/          god-dsh-panes            窗格工作台的底座。两半：
                                         · Node 半——panes 服务（静态页形态窗格登记 +
                                           /panes/workspaces 白名单）、probe、theme.css、
                                           布局算法模块 /panes/layout.js、/panes 302
                                         · 浏览器半——paneViews 服务（组件形态窗格登记处）
native-views/   god-pane-native-views    两件事：
                                         · 把 DSH 界面裁成一块块的原生窗格（?pane=chat…）
                                           + 普通界面的第三方业务页签（吃宿主界面契约）
                                         · **工作台外壳本体**（?pane=workbench，接管
                                           conversation 座）——v1 那张门外静态页已退役
```

- 两成员对 base **零 npm 依赖**；panes 两半各自 provide，native-views 走 cordis 服务名
  `panes` / `paneViews` 与 HTTP（`/panes/layout.js` 等）相遇。
- 其它窗格插件（god-pane-files / god-pane-git / god-flow 的星轨图）是**独立仓**，运行期靠
  `panes`（静态页形态）或 `paneViews`（组件形态）服务名相遇——它们 attach 时本仓对应的
  那一半必须在场。
- 接入规范正本住本仓 `docs/base/`：静态页形态看 custom-pane 篇、组件形态看 pane-views 篇；
  窗格模式契约住 `docs/native-views/`。

- stable 线：`../stable/god-panes`（整仓 worktree，钉在 tag 上，**只许 git 动**）
- 沙箱实例：`god-dshw status` 查端口与状态

## 文档索引：什么时候必读哪一份

**本文件只是路由，不装结论。**

| 文档 | 什么时候必读 |
|---|---|
| `docs/base/custom-pane.md` | 给插件加**静态页形态**窗格、或改 `panes:*` 消息之前（接入规范正本） |
| `docs/base/pane-views.md` | 给插件加**组件形态**窗格、或改 `paneViews` 服务面 / 组件 props 之前 |
| `docs/base/pane-shell.md` | 改外壳内部（接管 conversation 座/布局树/拖拽落定/内容层 key 顺序/存档）之前 |
| `docs/native-views/` | 改 native-views 的**裁切**那半（窗格模式怎么裁、吃了 DSH 界面哪些形状）之前 |

## 门禁

仓根跑，任何一步红了修到绿，不带病提交：

```powershell
npm run check      # oxlint 一次扫全仓
npm run typecheck  # 逐成员 tsc --noEmit
npm test           # 仓根一次跑全量 vitest
```

## 常驻底线

- 新会话动手前先查 `.god-flow/plans/` 有没有未完成计划，有就先 Read 接续，不依赖对话记忆。
- commit 自动做：一件事做完就提交，不要问「要不要 commit」、也不要等用户发话。
- 一逻辑一提交，不要攒到最后一次性提交。
- 多会话并行是常态，提交一律用 `git commit --only <path>` 锁自己的路径。
- 项目的 md 文档一律住 `docs/`，不散落在项目根或其他目录（CLAUDE.md / README.md 例外）。
- 临时产物一律写 `out/`。
- 文件名一律用英文。

## 发版

本仓提交并打 tag（列车制 `26.08.x`）→ `../stable` 切到那个 tag → 目标实例数秒内热生效。
发 UI 与 base 完全独立。
