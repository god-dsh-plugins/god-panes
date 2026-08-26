/**
 * 窗格布局树的纯算法：建树、找节点、分割、摘叶子、摘标签、落定。
 *
 * **零 DOM 依赖**——这个文件一行都不碰 document / iframe / 样式 / localStorage。
 * 抽出来的理由只有一个：它是外壳里唯一一段「错了会静默把用户的布局搞坏」的代码，而
 * 混在 shell.html 那一大坨里的时候一条测试都挂不上去。分割与拖拽这类操作的 bug 长得
 * 都很像——不报错、不白屏，只是格子多了一个、或者少了一个、或者 iframe 白重载一次。
 *
 * ## 两条贯穿全篇的约定
 *
 * **一、树是原地改的。** 所有函数都直接改传进来的那棵树，不返回新树。因为外壳到处
 * 拿着 `tree` 这个引用（渲染、持久化、命中测试），换成不可变风格得把那些全改一遍，
 * 收益为零。代价是根节点换不掉——`detachLeaf` 摘到只剩根时返回 false，调用方要认这个。
 *
 * **二、标签对象搬家，绝不新建。** 每个标签的 `id` 就是外壳那边 iframe 的钥匙
 * （`frameEls` 按 tabId 索引 wrap）。移动一个标签时如果新建 id、删旧 id，外壳会当成
 * 「关掉一个、新开一个」——iframe 整个重载，页面里的滚动位置、没提交的输入全没了，
 * 而外壳自己写着「标签移动只改坐标不搬家」。所以 `dropInto` 搬的是**同一个对象**。
 *
 * 树的形状：
 *
 * ```text
 * leaf : { id, type: "leaf", tabs: [{ id, kind }], active: <tabId> | null }
 * split: { id, type: "split", dir: "row" | "col", ratio, a, b }
 * ```
 *
 * `active` **只在这一格空着的时候是 null**，别的时候必是 `tabs` 里某个标签的 id。空叶子
 * 只会出现在根上（`removeTab` 摘空一个有父节点的叶子时当场把它摘掉了，只有根摘不掉），
 * 那就是工作台的**空态**——调用方照着它画一句「还没有窗格」加一个添加入口。
 *
 * @typedef {{ id: string, kind: string }} PaneTab
 * @typedef {{ id: string, type: "leaf", tabs: PaneTab[], active: string | null }} PaneLeaf
 * @typedef {{ id: string, type: "split", dir: "row" | "col", ratio: number,
 *             a: PaneNode, b: PaneNode }} PaneSplit
 * @typedef {PaneLeaf | PaneSplit} PaneNode
 */

/**
 * 新建一个只装一个标签的叶子。
 *
 * @param {() => string} nextId 发号器，外壳把它跟持久化的 seed 绑在一起
 * @param {string} kind 窗格类型 id
 * @returns {PaneLeaf} 叶子节点
 */
export function makeLeaf(nextId, kind) {
  const tab = { id: nextId(), kind };
  return { id: nextId(), type: "leaf", tabs: [tab], active: tab.id };
}

/**
 * @param {PaneNode} node 从哪儿开始找（通常是根）
 * @param {string} id 节点 id
 * @returns {PaneNode | null} 找到的节点
 */
export function findNode(node, id) {
  if (node.id === id) return node;
  if (node.type !== "split") return null;
  return findNode(node.a, id) ?? findNode(node.b, id);
}

/**
 * @param {PaneNode} node 从哪儿开始找（通常是根）
 * @param {string} id 孩子的 id
 * @returns {PaneSplit | null} 它的父 split
 */
export function findParent(node, id) {
  if (node.type !== "split") return null;
  if (node.a.id === id || node.b.id === id) return node;
  return findParent(node.a, id) ?? findParent(node.b, id);
}

/**
 * 找出「tabs 就是这个数组」的那个叶子。
 *
 * 为什么按数组的**引用**找而不是按 id：`splitAt` 会把原叶子原地改成 split，把它那个
 * tabs 数组交给一个**新 id** 的叶子（`keep`）。搬完标签之后要判断「源那一格是不是空
 * 了」，此刻源叶子的 id 已经指向一个 split 了，只有数组本身还认得。
 *
 * @param {PaneNode} node 从哪儿开始找（通常是根）
 * @param {PaneTab[]} tabs 要找的那个数组
 * @returns {PaneLeaf | null} 持有它的叶子
 */
export function findLeafByTabs(node, tabs) {
  if (node.type === "leaf") return node.tabs === tabs ? node : null;
  return findLeafByTabs(node.a, tabs) ?? findLeafByTabs(node.b, tabs);
}

/**
 * 在一个叶子处分割，新格落在 zone 指的那一侧，装上给定的那个标签。
 *
 * 手法是**把 target 原地改成 split**：这样它在父节点里的位置不用动。原来那份内容交给
 * 一个新 id 的叶子 `keep`（`tabs` 直接沿用同一个数组，不复制），新格是 `fresh`。
 *
 * @param {PaneNode} tree 根
 * @param {string} targetId 在哪个叶子处分割
 * @param {"left"|"right"|"top"|"bottom"} zone 新格落哪一侧
 * @param {PaneTab} tab 新格里装的那个标签对象（**调用方给现成的，这里不发号**）
 * @param {() => string} nextId 发号器
 * @returns {boolean} 目标不是叶子时什么都不做，返回 false
 */
export function splitAt(tree, targetId, zone, tab, nextId) {
  const target = findNode(tree, targetId);
  if (target === null || target.type !== "leaf") return false;
  const keep = { id: nextId(), type: "leaf", tabs: target.tabs, active: target.active };
  const fresh = { id: nextId(), type: "leaf", tabs: [tab], active: tab.id };
  const before = zone === "left" || zone === "top";
  target.type = "split";
  target.dir = zone === "left" || zone === "right" ? "row" : "col";
  target.ratio = 0.5;
  target.a = before ? fresh : keep;
  target.b = before ? keep : fresh;
  delete target.tabs;
  delete target.active;
  return true;
}

/**
 * 摘掉一个叶子：兄弟顶替父节点的位置。
 *
 * @param {PaneNode} tree 根
 * @param {string} id 要摘的叶子
 * @returns {boolean} 根节点是唯一叶子时不动，返回 false
 */
export function detachLeaf(tree, id) {
  const parent = findParent(tree, id);
  if (parent === null) return false;
  const sibling = parent.a.id === id ? parent.b : parent.a;
  // 原地把父节点变成兄弟：id 留着父的，免得父在**它**的父节点里的位置也要跟着改
  for (const key of Object.keys(parent)) if (key !== "id") delete parent[key];
  Object.assign(parent, { ...sibling, id: parent.id });
  return true;
}

/**
 * 把一个标签从它的格子里摘出来，**返回那个标签对象本身**（不销毁、不换 id）。
 *
 * 摘空了**不**顺手摘叶子：调用方可能正要把这个标签放回同一棵树的别处，那时候源叶子
 * 还得留着当落点。空不空由调用方最后收尾。
 *
 * **摘空之后 `active` 置 null，不留一个指向已不存在的标签的 id。** 老写法是「还有标签
 * 才改 active」，于是摘空时那个 id 原封不动留在树上——存档里就出现了
 * `{"tabs":[],"active":"n1"}` 这种自相矛盾的形状。它不会当场报错，只会让下游每一处
 * 「这个标签是激活的吗」都对着一个幽灵 id 比对；真正的坏处是**存档里的谎话会活很久**，
 * 下次加载、下次拖拽、下次存档一路传下去。空叶子的 active 就该是 null。
 *
 * @param {PaneNode} tree 根
 * @param {string} leafId 源格子
 * @param {string} tabId 源标签
 * @returns {{ tab: PaneTab, tabs: PaneTab[] } | null} 标签对象与它原来待的那个数组
 */
export function takeTab(tree, leafId, tabId) {
  const leaf = findNode(tree, leafId);
  if (leaf === null || leaf.type !== "leaf") return null;
  const index = leaf.tabs.findIndex((one) => one.id === tabId);
  if (index < 0) return null;
  const [tab] = leaf.tabs.splice(index, 1);
  if (leaf.active === tabId) {
    leaf.active = leaf.tabs.length > 0 ? leaf.tabs[Math.min(index, leaf.tabs.length - 1)].id : null;
  }
  return { tab, tabs: leaf.tabs };
}

/**
 * 关掉一个标签；关空了就把整格也摘掉。**这条只给「点 ×」用**，移动标签走 `dropInto`。
 *
 * ## 关光最后一个标签会剩下什么
 *
 * **一个 `tabs` 为空、`active` 为 null 的根叶子**——树永远至少有一个节点（根换不掉，
 * 见 `detachLeaf`）。这不是残局，是**空态**：调用方该照着它画一句「还没有窗格」加一个
 * 添加入口，而不是当成「没有格子可画」直接留白。
 *
 * 那次实测的白屏就是这么来的：树是空叶子、外壳照着「有几个叶子画几个框」的老路走，
 * 一个框都没画，于是整块 stage 一片空白——没有格子、没有提示、连「＋」都不在，用户
 * 没有任何出路，只能去清 localStorage。**能把自己走进死路的界面，是最贵的那种 bug。**
 *
 * @param {PaneNode} tree 根
 * @param {string} leafId 哪一格
 * @param {string} tabId 哪个标签
 * @returns {boolean} 找不到就 false
 */
export function removeTab(tree, leafId, tabId) {
  const taken = takeTab(tree, leafId, tabId);
  if (taken === null) return false;
  if (taken.tabs.length === 0) detachLeaf(tree, leafId);
  return true;
}

/**
 * 这棵树此刻是不是**空态**：根就是一个没有标签的叶子。
 *
 * 只认根——别处的空叶子不会出现：`removeTab` 摘空一个有父节点的叶子时当场把它摘掉了，
 * 只有根摘不掉（`detachLeaf` 对根返回 false）。真遇上一棵手改坏的存档在中间藏了空叶子，
 * 那一格会画成一个空框加一个「＋」，照样有出路，不必在这里兜。
 *
 * @param {PaneNode} node 根
 * @returns {boolean} 空态为 true
 */
export function isEmptyTree(node) {
  if (node === null || typeof node !== "object") return true;
  return node.type === "leaf" && Array.isArray(node.tabs) && node.tabs.length === 0;
}

/**
 * 把一棵**从存档里读回来的**树按当下的不变式收拾一遍，原地改。
 *
 * 现在只有一条：空叶子的 `active` 必须是 null。存档是会活很久的东西——`takeTab` 那条修好
 * 之前写下的档案里躺着 `{"tabs":[],"active":"n1"}`，光修产出侧不管存量，那些老档案会把
 * 幽灵 id 一路带到将来每一次拖拽与存档里。加载时收一次，存量自己就收敛了。
 *
 * **不做「修复损坏的树」这种事**：形状认不出来的存档由调用方整份丢掉、重开默认布局，
 * 那比在这里猜用户原本想要什么诚实。
 *
 * @param {PaneNode} node 根
 * @returns {PaneNode} 同一棵树（原地改过）
 */
export function normalizeLoaded(node) {
  if (node === null || typeof node !== "object") return node;
  if (node.type === "leaf") {
    if (Array.isArray(node.tabs) && node.tabs.length === 0) node.active = null;
    return node;
  }
  if (node.type === "split") {
    normalizeLoaded(node.a);
    normalizeLoaded(node.b);
  }
  return node;
}

/**
 * 落定一次拖拽 / 放置：中央区加为标签，四边分割出新格。
 *
 * `sourceLeafId` / `sourceTabId` 给了就是**移动**一个已有标签，不给就是**新建**一个
 * 该 kind 的标签（从「＋」菜单进放置模式走的就是这条）。
 *
 * ## 移动为什么必须搬对象、必须先摘后插
 *
 * 老写法是「在目标处新建一个 tab id，再 `removeTab` 把源那个删掉」，两个坑：
 *
 * - **iframe 白重载。** 新 id 意味着外壳按 tabId 找不到原来那个 wrap，只能重新造一个
 * - **自己拆自己时源标签根本删不掉。** 把一格里的标签拖到**这一格自己**的边缘（最常见
 *   的拆分手法），`splitAt` 会把源叶子原地改成 split，随后 `removeTab(sourceLeafId, …)`
 *   拿到的已经是个 split 节点，`type !== "leaf"` 直接 return——源标签留在原地，新格又
 *   建了一个新 id 的标签。表现就是「拆完之后原格子里还留着之前那个框」，同一个窗格
 *   出现两份、iframe 还多加载了一次
 *
 * 所以顺序反过来：**先把标签对象从源数组里摘出来（此刻不摘叶子——源可能就是目标，
 * 目标还要用），插进去，最后再看源那个数组空没空**。空了的话它此刻可能已经被
 * `splitAt` 交给了 `keep` 那个新 id 的叶子，所以按数组引用去找持有它的叶子
 * （`findLeafByTabs`），不能按 `sourceLeafId` 找。
 *
 * @param {PaneNode} tree 根
 * @param {{ targetId: string, zone: string, kind?: string,
 *           sourceLeafId?: string | null, sourceTabId?: string | null }} spec 这一落的参数
 * @param {() => string} nextId 发号器
 * @returns {boolean} 什么都没动时返回 false
 */
export function dropInto(tree, spec, nextId) {
  const { targetId } = spec;
  const sourceLeafId = spec.sourceLeafId ?? null;
  const sourceTabId = spec.sourceTabId ?? null;

  // 目标先验：不是叶子就什么都不做。**这一步必须在摘标签之前**，否则标签已经离开了
  // 源格子、却又没地方放，凭空消失
  const target = findNode(tree, targetId);
  if (target === null || target.type !== "leaf") return false;

  // 空格子只有一个落区：往它的边上分割，分出来的另一半仍然是空的——人得到的是「加了一个
  // 窗格，外加一个新的空框」，而他要的只是那个窗格。空态（关光所有标签之后那棵空树）
  // 下随手一点最容易撞上这条，所以在算法这一侧钉死，不指望每个调用点都记得。
  const zone = target.tabs.length === 0 ? "center" : spec.zone;

  // 把自己的标签拖回自己这一格的中央：不动。摘了再插回去只会把它挪到标签栏末尾
  if (zone === "center" && sourceLeafId !== null && targetId === sourceLeafId) return false;

  const moving = sourceLeafId !== null && sourceTabId !== null;
  const moved = moving ? takeTab(tree, sourceLeafId, sourceTabId) : null;
  const tab = moved === null ? { id: nextId(), kind: spec.kind ?? "" } : moved.tab;

  if (zone === "center") {
    target.tabs.push(tab);
    target.active = tab.id;
  } else {
    splitAt(tree, targetId, zone, tab, nextId);
  }

  // 收尾：源那一格空了就摘掉它。此刻源叶子可能已经被 splitAt 改成了 split、它那个
  // tabs 数组转到了 keep 名下，所以按数组引用找现在的持有者
  if (moved !== null && moved.tabs.length === 0) {
    const orphan = findLeafByTabs(tree, moved.tabs);
    if (orphan !== null) detachLeaf(tree, orphan.id);
  }
  return true;
}
