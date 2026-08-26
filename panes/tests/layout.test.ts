/**
 * 布局树算法的门禁。
 *
 * 这个文件是被一次实测 bug 逼出来的：把格子里的标签拖到**这一格自己**的边缘拆分之后，
 * 原格子里还留着之前那个框——同一个窗格出现两份、iframe 还多加载了一次。根子在
 * 「先插入、再 `removeTab` 删源」那个顺序：`splitAt` 已经把源叶子原地改成了 split，
 * 删源那一步 `type !== "leaf"` 直接 return，源标签根本没删掉。
 *
 * 这类 bug 的共同点是**不报错、不白屏**，只是格子多了一个或少了一个。所以判据全部落在
 * 「树里一共有几个叶子、每个标签 id 出现几次、标签对象是不是同一个」这三件事上。
 */

import { describe, expect, it } from "vitest";
import {
  dropInto,
  findNode,
  isEmptyTree,
  makeLeaf,
  normalizeLoaded,
  removeTab,
} from "../panes/layout.js";

/** 一个标签 */
interface Tab {
  id: string;
  kind: string;
}
/** 一格：装着若干标签。**空了的时候 `active` 是 null**，不留一个指向幽灵的 id */
interface Leaf {
  id: string;
  type: "leaf";
  tabs: Tab[];
  active: string | null;
}
/** 一次分割 */
interface Split {
  id: string;
  type: "split";
  dir: "row" | "col";
  ratio: number;
  a: Node;
  b: Node;
}
type Node = Leaf | Split;

/** 发号器：跟外壳一样是「n + 自增」，测试里从 1 起 */
function ids(): () => string {
  let seed = 1;
  return () => `n${seed++}`;
}

/** 树里所有叶子，按左到右 / 上到下 */
function leaves(node: Node): Leaf[] {
  return node.type === "leaf" ? [node] : [...leaves(node.a), ...leaves(node.b)];
}

/** 树里所有标签 id，按同样的顺序。**重复的 id 会原样出现两次**，那正是要抓的东西 */
function tabIds(node: Node): string[] {
  return leaves(node).flatMap((leaf) => leaf.tabs.map((tab) => tab.id));
}

/**
 * 造一格装 n 个标签的叶子。
 *
 * @param nextId 发号器
 * @param kinds 每个标签的 kind
 * @returns 那一格
 */
function leafWith(nextId: () => string, ...kinds: string[]): Leaf {
  const first = kinds[0] ?? "";
  const leaf = makeLeaf(nextId, first) as Leaf;
  for (const kind of kinds.slice(1)) leaf.tabs.push({ id: nextId(), kind });
  return leaf;
}

describe("布局树", () => {
  // 最常见的拆分手法：把标签拖到自己这一格的边缘。老写法在这里留下一个重复的窗格
  it("自己拆自己：标签只剩一份，原格子里不留残影", () => {
    const nextId = ids();
    const tree = leafWith(nextId, "chat", "trajectory") as Node;
    const leaf = tree as Leaf;
    const moved = leaf.tabs[1] as Tab;

    dropInto(tree, { targetId: leaf.id, zone: "right", sourceLeafId: leaf.id, sourceTabId: moved.id }, nextId);

    // 拆成两格，两个标签各在一格，**一共还是两个标签**（老写法这里是三个：源那个没删掉）
    expect(leaves(tree).length).toBe(2);
    expect(tabIds(tree).length).toBe(2);
    expect(new Set(tabIds(tree)).size).toBe(2);
  });

  // 标签 id 就是外壳那边 iframe 的钥匙（frameEls 按 tabId 索引）。换了 id 就等于
  // 「关掉一个、新开一个」，iframe 整个重载，滚动位置与没提交的输入全没
  it("移动搬的是标签对象本身，id 不变、对象不换", () => {
    const nextId = ids();
    const tree = leafWith(nextId, "chat", "trajectory") as Node;
    const leaf = tree as Leaf;
    const moved = leaf.tabs[1] as Tab;
    const movedId = moved.id;

    dropInto(tree, { targetId: leaf.id, zone: "bottom", sourceLeafId: leaf.id, sourceTabId: movedId }, nextId);

    const landed = leaves(tree).find((one) => one.tabs.some((tab) => tab.id === movedId));
    expect(landed).toBeDefined();
    // 引用比较：不是「长得一样的新对象」，就是原来那个
    expect(landed?.tabs[0]).toBe(moved);
  });

  it("跨格拆分：源格子留下剩下的标签，新格拿到同一个 tab id", () => {
    const nextId = ids();
    const left = leafWith(nextId, "chat") as Node;
    const right = leafWith(nextId, "files", "git") as Node;
    const tree: Node = { id: "root", type: "split", dir: "row", ratio: 0.5, a: left, b: right };
    const rightLeaf = right as Leaf;
    const movedId = (rightLeaf.tabs[1] as Tab).id;

    dropInto(
      tree,
      { targetId: (left as Leaf).id, zone: "bottom", sourceLeafId: rightLeaf.id, sourceTabId: movedId },
      nextId,
    );

    // 左边那格拆成上下两格 + 右边那格 = 三格
    expect(leaves(tree).length).toBe(3);
    expect(tabIds(tree).sort()).toEqual([...new Set(tabIds(tree))].sort()); // 没有重复 id
    expect(tabIds(tree).length).toBe(3);
    // 源格子还剩它自己那个
    expect(rightLeaf.tabs.length).toBe(1);
    expect(rightLeaf.tabs[0]?.kind).toBe("files");
  });

  it("center 落点：加为标签，搬的还是同一个对象", () => {
    const nextId = ids();
    const left = leafWith(nextId, "chat") as Node;
    const right = leafWith(nextId, "files", "git") as Node;
    const tree: Node = { id: "root", type: "split", dir: "row", ratio: 0.5, a: left, b: right };
    const leftLeaf = left as Leaf;
    const rightLeaf = right as Leaf;
    const moved = rightLeaf.tabs[1] as Tab;

    dropInto(
      tree,
      { targetId: leftLeaf.id, zone: "center", sourceLeafId: rightLeaf.id, sourceTabId: moved.id },
      nextId,
    );

    expect(leaves(tree).length).toBe(2);
    expect(leftLeaf.tabs.length).toBe(2);
    expect(leftLeaf.tabs[1]).toBe(moved); // 同一个对象
    expect(leftLeaf.active).toBe(moved.id); // 落进来的那个被选中
    expect(rightLeaf.tabs.length).toBe(1);
  });

  it("源格子搬空了就把整格摘掉", () => {
    const nextId = ids();
    const left = leafWith(nextId, "chat") as Node;
    const right = leafWith(nextId, "files") as Node;
    const tree: Node = { id: "root", type: "split", dir: "row", ratio: 0.5, a: left, b: right };
    const rightLeaf = right as Leaf;
    const moved = rightLeaf.tabs[0] as Tab;

    dropInto(
      tree,
      { targetId: (left as Leaf).id, zone: "center", sourceLeafId: rightLeaf.id, sourceTabId: moved.id },
      nextId,
    );

    // 右边空了 → 摘掉 → 根塌回一格，两个标签都在里面
    expect(tree.type).toBe("leaf");
    expect(leaves(tree).length).toBe(1);
    expect(tabIds(tree).length).toBe(2);
  });

  // 一格里只有一个标签、又把它拖到自己边缘：拆不出两格来（拆出来另一半是空的）。
  // 要的是「什么都没发生」，不是「多出一个空格子」或者「多出一份重复窗格」
  it("独苗标签拖到自己边缘：原地不动，不多不少", () => {
    const nextId = ids();
    const tree = leafWith(nextId, "chat") as Node;
    const leaf = tree as Leaf;
    const only = leaf.tabs[0] as Tab;

    dropInto(tree, { targetId: leaf.id, zone: "left", sourceLeafId: leaf.id, sourceTabId: only.id }, nextId);

    expect(leaves(tree).length).toBe(1);
    expect(tabIds(tree)).toEqual([only.id]);
    expect(leaves(tree)[0]?.tabs[0]).toBe(only);
  });

  it("把自己的标签拖回自己这一格中央：不动", () => {
    const nextId = ids();
    const tree = leafWith(nextId, "chat", "trajectory") as Node;
    const leaf = tree as Leaf;
    const before = tabIds(tree);

    const changed = dropInto(
      tree,
      { targetId: leaf.id, zone: "center", sourceLeafId: leaf.id, sourceTabId: (leaf.tabs[0] as Tab).id },
      nextId,
    );

    expect(changed).toBe(false);
    expect(tabIds(tree)).toEqual(before); // 顺序都没变，没被挪到末尾
  });

  // 从「＋」菜单进放置模式落下来的那条：没有源标签，新建一个
  it("没有源标签就是新建一个该 kind 的标签", () => {
    const nextId = ids();
    const tree = leafWith(nextId, "chat") as Node;
    const leaf = tree as Leaf;

    dropInto(tree, { targetId: leaf.id, zone: "right", kind: "star" }, nextId);

    expect(leaves(tree).length).toBe(2);
    const kinds = leaves(tree).flatMap((one) => one.tabs.map((tab) => tab.kind));
    expect(kinds.sort()).toEqual(["chat", "star"]);
  });

  it("目标不是叶子时什么都不做——源标签不能凭空消失", () => {
    const nextId = ids();
    const left = leafWith(nextId, "chat") as Node;
    const right = leafWith(nextId, "files") as Node;
    const tree: Node = { id: "root", type: "split", dir: "row", ratio: 0.5, a: left, b: right };
    const before = tabIds(tree);

    const changed = dropInto(
      tree,
      {
        targetId: "root",
        zone: "center",
        sourceLeafId: (right as Leaf).id,
        sourceTabId: ((right as Leaf).tabs[0] as Tab).id,
      },
      nextId,
    );

    expect(changed).toBe(false);
    expect(tabIds(tree)).toEqual(before);
  });

  // removeTab 只剩「点 ×」这一个用户：关标签、关空了连格子一起摘
  it("关掉一格里最后一个标签会把整格摘掉", () => {
    const nextId = ids();
    const left = leafWith(nextId, "chat") as Node;
    const right = leafWith(nextId, "files") as Node;
    const tree: Node = { id: "root", type: "split", dir: "row", ratio: 0.5, a: left, b: right };

    removeTab(tree, (right as Leaf).id, (right as Leaf).tabs[0]?.id ?? "");

    expect(tree.type).toBe("leaf");
    expect(tabIds(tree).length).toBe(1);
  });

  it("关掉的是选中那个时，选中态落到邻居身上", () => {
    const nextId = ids();
    const tree = leafWith(nextId, "chat", "trajectory", "files") as Node;
    const leaf = tree as Leaf;
    const second = leaf.tabs[1] as Tab;
    leaf.active = second.id;

    removeTab(tree, leaf.id, second.id);

    expect(leaf.tabs.length).toBe(2);
    expect(leaf.active).toBe(leaf.tabs[1]?.id); // 原位置那个补上来
    expect(findNode(tree, leaf.id)).toBe(leaf);
  });

  // 实测撞出来的那条：把标签关光之后存档成 {"tabs":[],"active":"n1"}——active 指着一个
  // 已经不存在的标签。它不当场报错，只是让存档里躺着一句谎话，下次加载、下次拖拽、
  // 下次存档一路传下去。
  it("关光最后一个标签：根叶子留着，tabs 为空、active 置 null", () => {
    const nextId = ids();
    const tree = leafWith(nextId, "chat") as Node;
    const leaf = tree as Leaf;
    const only = leaf.tabs[0] as Tab;

    expect(removeTab(tree, leaf.id, only.id)).toBe(true);

    // 根换不掉（detachLeaf 对根返回 false），所以树还在——这是**空态**，不是残局
    expect(tree.type).toBe("leaf");
    expect(leaf.tabs).toEqual([]);
    expect(leaf.active).toBeNull();
    expect(isEmptyTree(tree)).toBe(true);
  });

  it("非根的格子关空了照旧整格摘掉，不留空叶子", () => {
    const nextId = ids();
    const left = leafWith(nextId, "chat") as Node;
    const right = leafWith(nextId, "files") as Node;
    const tree: Node = { id: "root", type: "split", dir: "row", ratio: 0.5, a: left, b: right };

    removeTab(tree, (right as Leaf).id, (right as Leaf).tabs[0]?.id ?? "");

    expect(leaves(tree).length).toBe(1);
    expect(leaves(tree).every((one) => one.tabs.length > 0)).toBe(true);
    expect(isEmptyTree(tree)).toBe(false);
  });

  it("isEmptyTree 只认「根就是空叶子」，有标签的树与分割树都不算", () => {
    const nextId = ids();
    expect(isEmptyTree(leafWith(nextId, "chat") as Node)).toBe(false);
    const split: Node = {
      id: "root",
      type: "split",
      dir: "row",
      ratio: 0.5,
      a: leafWith(nextId, "chat") as Node,
      b: leafWith(nextId, "files") as Node,
    };
    expect(isEmptyTree(split)).toBe(false);
    // 认不出形状的一律当空态：调用方照着空态画，总比对着白屏强
    expect(isEmptyTree(null as unknown as Node)).toBe(true);
  });

  // 存档是会活很久的东西：修好产出侧不管存量，老档案里那个幽灵 id 会一路传下去
  it("normalizeLoaded 把老存档里空叶子的幽灵 active 收成 null", () => {
    const stale: Node = { id: "n2", type: "leaf", tabs: [], active: "n1" };
    const fixed = normalizeLoaded(stale) as Leaf;
    // 原地改、返回同一棵树（外壳到处拿着这个引用）
    expect(fixed).toBe(stale);
    expect(fixed.active).toBeNull();
  });

  // 空态下随手一点最容易撞上这条：往空格子的边上分割，分出来的另一半还是空的——
  // 人得到的是「加了一个窗格，外加一个新的空框」，而他要的只是那个窗格
  it.each(["left", "right", "top", "bottom", "center"])(
    "往空格子里放窗格：zone=%s 一律当中央区，不分割出一个新的空框",
    (zone) => {
      const nextId = ids();
      const tree = leafWith(nextId, "chat") as Node;
      const leaf = tree as Leaf;
      removeTab(tree, leaf.id, leaf.tabs[0]?.id ?? ""); // 关光，进空态

      expect(dropInto(tree, { targetId: leaf.id, zone, kind: "star" }, nextId)).toBe(true);

      expect(leaves(tree).length).toBe(1); // 没分割出第二格
      expect(tabIds(tree).length).toBe(1);
      expect(leaf.tabs[0]?.kind).toBe("star");
      expect(leaf.active).toBe(leaf.tabs[0]?.id); // 放进去的那个当场是选中的
    },
  );

  it("normalizeLoaded 递归进分割树，且不动有标签那些格子的 active", () => {
    const nextId = ids();
    const healthy = leafWith(nextId, "chat", "trajectory") as Leaf;
    healthy.active = healthy.tabs[1]?.id ?? null;
    const stale: Leaf = { id: "n9", type: "leaf", tabs: [], active: "查无此标签" };
    const tree: Node = { id: "root", type: "split", dir: "col", ratio: 0.4, a: healthy, b: stale };

    normalizeLoaded(tree);

    expect(stale.active).toBeNull();
    expect(healthy.active).toBe(healthy.tabs[1]?.id);
  });
});
