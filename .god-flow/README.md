# god-panes

窗格工作台 UI 仓（从 `26082214eyj\god-plugin-base` 拆出）。

- `panes/`（`god-dsh-panes`）：panes 服务——画布/外壳(`shell.html`)/窗格登记/`/panes/workspaces` 白名单/`theme.css`。
  一个 `apply` 提供 `panes` 服务 + 自带 probe 路由。
- `native-views/`（`god-pane-native-views`）：原生窗格 + 原生业务页签（消费方，走 `panes` 服务名，
  吃 DSH 界面契约那 24 条）。

两成员对 base 零 npm 依赖。其它窗格插件（god-pane-files / god-pane-git / god-flow 的星轨图）
是独立仓，运行期靠 `panes` 服务名相遇。

**接入规范正本**：`docs/base/custom-pane.md`；**窗格模式契约**：`docs/native-views/`。
