# 外壳：一块能分屏排列的画布

`/panes` 那一页。它做三件事：按一棵布局树把格子摆到画布上、管每个格子里那个 iframe、
收各格 postMessage 报上来的东西。**它一种窗格都不提供**，也不认识任何具体窗格 id——
那是 `custom-pane` 篇的主题。

## iframe 永不换 DOM 父节点

这是外壳所有布局手法的出发点：**换父节点会让 iframe 整个重新加载**（HTML 规范如此，
`appendChild` 直接搬也一样）。所以

- 格子（`.pane`）与 iframe 的包装（`.tab-wrap`）是**平级**的，都挂在 `#stage` 下
- `frameEls` 按 **tabId** 全局登记，不按格子分组
- 布局变化只改 `style` 的坐标，不动 DOM 结构

把标签从一格拖到另一格，它的 wrap 从生到死都在 stage 下同一个位置，变的只是 `place()`
给的坐标——于是移动窗格不重载，跟拖分割线一个待遇。

**这条规矩会被一个不起眼的写法悄悄破坏：换掉标签的 id。** id 是 `frameEls` 的钥匙，
新 id 就意味着「找不到那个 wrap、造一个新的」，效果跟换父节点一样糟。下一节那条 bug
就是这么来的。

## 布局树与它的算法

树只有两种节点：

```text
leaf : { id, type: "leaf", tabs: [{ id, kind }], active: <tabId> }
split: { id, type: "split", dir: "row" | "col", ratio, a, b }
```

改动这棵树的算法**全部住 `panes/layout.js`**，一个 ES module，零 DOM 依赖，外壳
`import` 它（路由 `/panes/layout.js`，content-type 必须是 JS——浏览器对 `type="module"`
的 MIME 是严格的，给错了整个外壳脚本一行都不执行）。

抽出来的理由只有一个：**那是外壳里唯一一段「错了会静默把用户布局搞坏」的代码**。分割
与拖拽的 bug 不报错、不白屏，只是格子多了一个或少了一个，混在 shell.html 那一大坨里
一条测试都挂不上去。现在判据全落在「几个叶子、每个标签 id 出现几次、标签对象是不是
同一个」上，见 `panes/tests/layout.test.ts`。

因此 shell.html 那段脚本是 `type="module"`：模块作用域下 `const` / `function` 不再自动
变成 window 上的全局，**要跨 document 边界给别人用的必须显式挂**。现在只有一个
`window.panesSetSideCollapsed`（侧栏格同步调它换宽度，见下）。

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

## 菜单一律画在外壳层

侧栏那一格只有 280px 宽，任何弹层在里面都会被 iframe 边界裁掉。所以格子里的按钮**只发
信号**、不画界面：`panes:kinds-modal`（「＋」窗格登记处）、`panes:sidebar-tool`（旧版
客户端的工具排），外壳收到之后在 `/panes` 顶层画。消息全表见 `custom-pane` 篇。

**唯一的例外是 DSH 设置面板**——它不是我们画的，是宿主在那一格自己的 document 里渲染的
模态。那条走反方向：格子报 `panes:modal { open }`，外壳把左栏那个 iframe 临时铺满整个
窗口（`.side.is-modal`），让它的 `100vw` 变成真实视口，那张 800px 的卡片就画得开了。
来龙去脉见 `docs/native-views/pane-mode.md` 的「设置弹窗怎么弹」。

## 左栏归 DSH 自己管

折叠与展开一概不覆盖，外壳只跟着换宽度（56 / 280 两档定值，不给拖）。侧栏格盯着
SidebarRoot 上那个 `_collapsed` 类，状态一变就同步调 `window.panesSetSideCollapsed`
（同源直接调，宽度与内容同帧改完，不闪），postMessage 那条是兜底与自愈。

## iframe 串行加载

几格同时启动会把后端挤住（实测三格并发时会话历史直接报 `signal timed out`），所以
iframe 排队一个个来，靠 `load` 事件推进、8 秒兜底。这也是接入规范里「`load` 必须能触发」
那一条的来历。
