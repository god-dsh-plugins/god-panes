/**
 * god-pane-native-views 的客户端半：把一个整界面的 DSH 实例裁成「只显示某一块」。
 *
 * **本包的全部宿主依赖都在这个文件里**，下面那三张契约表就是清单。工作台本体
 * （god-dsh-plugin-base）一条都不吃——这正是两者分家的理由：DSH 前端改个类名该只打断这里，
 * 不该惊动那块画布，更不该惊动装了画布的所有人。
 *
 * 外壳页面（`/panes`）把每一格做成一个 iframe，地址是 `/?pane=<类型>`。每一格因此是
 * **一份独立的浏览器端 runtime**——同一个 DSH 进程的另一个前端连接。单实例里那些限制
 * （视图环 `only:` 一次只渲染一个、store 按 scope 缓存）在这里通通不成立，两格各看各的、
 * 互不干扰。这也是为什么工作台走 iframe 而不是在一个 runtime 里排版。
 *
 * **跟随会话分两条链，别搞混**：
 *
 * - **原生格**（本文件裁出来的那几种，各自是一份完整 DSH 前端）靠 `storage` 事件跟随。
 *   宿主把「当前会话选择」整值 JSON 持久化在 `localStorage['dsh.sessions.current']`，
 *   同源 iframe 共享这把钥匙——会话列表格里点一下会话，宿主写这个键，**别的**格子的
 *   window 收到 `storage` 事件，照着 `ctx.sessions.open` / `openSubagent` 跟过去。
 *   这条链不经过外壳：外壳既碰不到别人的 localStorage，也没有「替某一格选会话」的接口
 * - **第三方窗格**（files / git / 星轨 / 图这类自制页面）不在 DSH runtime 里、没有
 *   `ctx.sessions` 可用，走外壳转播：会话列表格 `postMessage` 报 `panes:current-session`
 *   （里面带 cwd），外壳登记白名单后广播 `panes:set-workspace`，它们把读根切过去
 *
 * 直接开 `/` 的人只多一件事：侧栏底部多一个「窗格工作台」按钮。普通浏览器标签页里
 * 点了新开标签页去 `/panes`；Chrome --app 独立窗口（display-mode: standalone）没有
 * 标签栏可开，原地打开——没有这个入口的话工作台是个只有敲对了地址才找得到的地方。
 * 除此之外不受任何影响，没有 `?pane=` 参数就不裁任何东西。
 *
 * 这个文件是手写的模块表条目，不经打包器：`require` 由宿主传入，拿到的是宿主内建的模块
 * （React 就是这么来的），**不是 Node 的 require，也不能靠 npm 补依赖**。
 */

window.__ModuleLoader__.load({
  id: "god-pane-native-views",
  // 参数不叫 require：那个名字会被类型检查器当成 CommonJS 的 require 去解析模块，
  // 而这里拿到的是宿主自己的模块表，跟包解析没有关系
  factory: (hostRequire) => {
    /** @type {{ exports: Record<string, unknown> }} */
    const module = { exports: {} };
    const exports = module.exports;
    Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });

    const React = hostRequire("react");
    const h = React.createElement;
    // 侧栏折叠 rail 上有 transform，`position: fixed` 会被它收拢成相对 rail 定位、弹窗被裁。
    // 所以大弹窗要 portal 到 document.body 才真正铺满视口。react-dom 不在表里就退回页内渲染
    // （大概率被裁，但比整插件不加载强）。
    let ReactDOM = null;
    try {
      ReactDOM = hostRequire("react-dom");
    } catch {
      ReactDOM = null;
    }

    /** 往外壳发消息用的 targetOrigin。外壳与各格同源，这里就是自己的 origin。 */
    const shellOrigin = window.origin;

    /**
     * 这一格把 DSH 界面裁成一块，靠的全是宿主 DOM 的形状。**这份清单就是那些依赖。**
     *
     * 分两类，扛升级的能力差很远：
     *
     * - `data-*` 是宿主源码里手写的钩子，不是自动生成的，相对稳
     * - `_xxx` 是 CSS module 的语义类名，没有任何契约。注意匹配的是**后缀**——
     *   运行时类名形如 `uV2eYG_card`，前半截是每次构建都变的哈希，所以重新构建毫发
     *   无伤，真正会打断的是宿主改源码里的类名
     *
     * 真正危险的不是断了，是**断了看不出来**。三列选择器失效会让整格显示完整界面，
     * 一眼就知道；而视图页签那两条断了只是「轨迹格显示了对话内容」——不报错、不白屏，
     * 最容易被当成自己记错了。所以有了 `contract` 那个自检窗格：升级完开一格，
     * 这里每一条当场在真实 DOM 上跑一遍，断哪条写哪条。
     *
     * @type {{key: string, selector: string, purpose: string, stateful?: boolean}[]}
     */
    const DOM_CONTRACT = [
      { key: "AppFrame", selector: 'div[class*="_frame"]', purpose: "三列 grid 的容器，裁剪从覆盖它的 grid-template 开始" },
      { key: "中间列", selector: 'div[class*="_centerCol"]', purpose: "对话 / 轨迹 / 输入框三种窗格留的就是这一列" },
      { key: "详情列", selector: 'div[class*="_detailsCol"]', purpose: "「工具详情」窗格留这一列" },
      { key: "侧栏列", selector: 'div[class*="_sidebarCol"]', purpose: "「会话列表」窗格留这一列；也是读折叠状态的落点" },
      { key: "会话页头", selector: 'div[class*="_centerCol"] header[class*="_header"]', purpose: "内容格要收掉它（格子自己的标题栏已经写了类型）。注意是 header 标签不是 div" },
      { key: "视图页签", selector: 'div[class*="_tabs"] > button', purpose: "选对话 / 轨迹全靠点它——**断了是静默失效**，轨迹格会显示对话内容" },
      { key: "列宽拖拽把手", selector: "div[data-side]", purpose: "窗格里要夺掉它的交互，格子宽度归外壳的分割线管" },
      { key: "侧栏底部按钮排", selector: 'div[class*="_footerActions"]', purpose: "工作台按钮塞在这儿，且要把它从 row 覆盖成 column" },
      { key: "侧栏折叠标记", selector: '[class*="_collapsed"]', purpose: "侧栏宽度跟随的唯一判据（不能量宽度、也不能数文字）", stateful: true },
      { key: "编辑器座", selector: "[data-composer-seat]", purpose: "内容格收掉它；输入框格把它拉伸成满格" },
      { key: "编辑器卡片", selector: "[data-composer-card]", purpose: "圆角 / 描边 / 投影都挂在它身上，贴边形态要压平这几样" },
      { key: "对话滚动容器", selector: "[data-conversation-scroll]", purpose: "输入框格靠它区分「视图区」与「编辑器座」两个孩子" },
      { key: "文本滚动区", selector: "[data-input-scroll]", purpose: "出厂 336px 天花板挂在它身上，顶满要解除" },
      { key: "文本高亮层", selector: "[data-input-backdrop]", purpose: "认出三层叠那一层容器，给它 flex 让内容长得起来" },
      { key: "视图区插槽", selector: "[data-slot]", purpose: "输入框格收掉的就是它。display: contents，自身 rect 恒为 0" },
    ];

    /**
     * 清单按 key 索引。**下面的 CSS 与 JS 都从这里取选择器，不再各写各的字面量**——
     * 宿主改了某个类名时，只有这一处要跟着动。
     */
    const S = Object.fromEntries(DOM_CONTRACT.map((item) => [item.key, item.selector]));

    /** 三列各自的选择器。AppFrame 那三列没有 data 属性，只能认 CSS module 的语义类名 */
    const COLUMN_SELECTOR = {
      center: S["中间列"],
      details: S["详情列"],
      sidebar: S["侧栏列"],
    };

    /**
     * 出厂的三道尺寸上限，贴边形态靠覆盖它们解除。断了的表现是输入框压不平。
     *
     * `probe` 是量它的落脚点——**CSS 变量只往下继承**，站在定义处的祖先上是读不到的。
     * 这三个不在同一层：前两个在滚动容器那一层就能读到，文本天花板定义在编辑器座上，
     * 拿容器去量必然空手而归（自检第一次跑就是这么误报的）。
     */
    const VAR_CONTRACT = [
      { key: "--dsh-composer-side-clearance", probe: "对话滚动容器", purpose: "侧边留白 16px" },
      { key: "--dsh-composer-card-max-width", probe: "对话滚动容器", purpose: "卡片限宽 748+32px" },
      { key: "--dsh-composer-text-max-height", probe: "编辑器座", purpose: "文本区天花板 336px" },
    ];

    /**
     * 用到的宿主服务方法。这一类跟 DOM 那些不同——**它们断了是响亮的**：cordis 对未声明
     * 的服务直接抛错，方法没了也会在调用点当场炸，整个 client 插件不加载，那一格只剩
     * 一句 "Failed to load plugins"。所以自检列它们不是为了发现故障，是为了在报告里
     * 摆全这一格到底吃了宿主的哪些面。
     *
     * `sidebar.footer.action` 那个 slot 座检不了——slots 服务没有「问问有没有这个座」
     * 的接口，注册一个不存在的座是静默失败。它的实况只能看侧栏底部按钮出没出来。
     *
     * @type {{key: string, get: (ctx: any) => unknown}[]}
     */
    const API_CONTRACT = [
      { key: "slots.register", get: (ctx) => ctx.slots?.register },
      { key: "slots.inject", get: (ctx) => ctx.slots?.inject },
      { key: "sessions.list.getSnapshot", get: (ctx) => ctx.sessions?.list?.getSnapshot },
      { key: "sessions.list.subscribe", get: (ctx) => ctx.sessions?.list?.subscribe },
      { key: "sessions.open", get: (ctx) => ctx.sessions?.open },
      { key: "sessions.openSubagent", get: (ctx) => ctx.sessions?.openSubagent },
      { key: "layout.openDetails", get: (ctx) => ctx.layout?.openDetails },
    ];

    /**
     * 宿主持久化「当前会话选择」的 localStorage 键，整值是一份 JSON：
     * `{ sessionId, subagentAddress? }`（`subagentAddress` 形如
     * `{ parentSessionId, childSessionId, mode }`）。
     *
     * 这是**跟随会话在原生格这一侧的唯一通道**：同源的几个 iframe 共享同一份
     * localStorage，宿主一写，别的 window 就收到 `storage` 事件。注意 `storage`
     * **只在别的 window 上触发**——写这个键的那一格自己收不到，而且写入同值不触发，
     * 所以不必担心自己跟自己打转。
     */
    const SESSION_SELECTION_KEY = "dsh.sessions.current";

    /**
     * 窗格类型的取值表：外壳页面用 `/?pane=<kind>` 告诉这个实例「你这一格只管显示什么」。
     *
     * 表里没有的取值（含 `full`）一律不裁——那一格就是完整界面。
     */
    const PANE_MODES = {
      chat: { column: "center", viewIndex: 0, hideHeader: true, hideComposer: true },
      trajectory: { column: "center", viewIndex: 1, hideHeader: true, hideComposer: true },
      composer: { column: "center", hideHeader: true, composerOnly: true },
      details: { column: "details", openDetails: true },
      sidebar: { column: "sidebar", sidebarShell: true },
      // 自检不裁任何东西：它要在**完整的**界面上跑，缺一列都会让那几条误报
      contract: { selfCheck: true },
    };

    /** 窗格模式的 16×16 图标，跟官方「收起侧边栏」那枚同款尺寸（viewBox、描边、currentColor）。 */
    const ICON_PANES = h(
      "svg",
      { viewBox: "0 0 16 16", width: 16, height: 16, fill: "none", "aria-hidden": "true" },
      h("rect", { x: 1.6, y: 1.6, width: 5.4, height: 5.4, rx: 1.2, stroke: "currentColor", strokeWidth: 1.2 }),
      h("rect", { x: 9, y: 1.6, width: 5.4, height: 5.4, rx: 1.2, stroke: "currentColor", strokeWidth: 1.2 }),
      h("rect", { x: 1.6, y: 9, width: 5.4, height: 5.4, rx: 1.2, stroke: "currentColor", strokeWidth: 1.2 }),
      h("rect", { x: 9, y: 9, width: 5.4, height: 5.4, rx: 1.2, stroke: "currentColor", strokeWidth: 1.2 }),
    );

    /** ＋ 的 16×16 图标，同款尺寸。 */
    const ICON_PLUS = h(
      "svg",
      { viewBox: "0 0 16 16", width: 16, height: 16, fill: "none", "aria-hidden": "true" },
      h("path", { d: "M8 3.2v9.6M3.2 8h9.6", stroke: "currentColor", strokeWidth: 1.4, strokeLinecap: "round" }),
    );

    /**
     * 底部新入口的共用样式。形制对齐官方图标：模式切换用胶囊（像「设置 / 标准模式」），
     * ＋ 用圆形纯图标钮（像「收起侧边栏」那枚 28×28 圆形、16×16 SVG、currentColor）。
     */
    function injectFooterBarStyle() {
      const style = document.createElement("style");
      style.textContent = `
.panes-mode {
  display: flex; align-items: center; justify-content: flex-start; gap: 8px;
  width: 100%; min-height: 42px; height: 42px; padding: 0 10px 0 8px; margin: 0 -2px;
  box-sizing: border-box;
  cursor: pointer; font: inherit; font-size: 14px; font-weight: 400; line-height: 22px;
  color: var(--dsw-alias-label-primary, inherit);
  background: transparent; border: 0; border-radius: 12px; text-align: left;
}
.panes-mode:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(255, 255, 255, 0.07)); }
/* 收起成轨时只有图标：跟顶部那排 36×36 控制钮同尺寸 */
.panes-mode.panes-mode-icon {
  width: 36px; height: 36px; min-height: 36px; padding: 0; margin: 0;
  justify-content: center; gap: 0; border-radius: 50%;
}
.panes-mode.panes-mode-icon:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(255, 255, 255, 0.1)); }
.panes-mode-label { font-size: 14px; }
.panes-add {
  display: flex; align-items: center; justify-content: center;
  width: 36px; height: 36px; padding: 0; margin: 0;
  cursor: pointer; font: inherit; color: inherit;
  background: transparent; border: 0; border-radius: 50%;
}
.panes-add:hover, .panes-add.is-open { background: var(--dsw-alias-interactive-bg-hover, rgba(255, 255, 255, 0.1)); }
/* 展开态：＋ 变成与「设置」同框的全宽行「[＋] 打开其他服务」，左对齐、字号 14px 与设置一致 */
.panes-add.panes-add-wide {
  flex: 1; justify-content: flex-start; gap: 8px;
  width: auto; min-height: 42px; height: 42px; padding: 0 10px 0 8px; margin: 0 -2px;
  box-sizing: border-box;
  font-size: 14px; font-weight: 400; line-height: 22px; color: var(--dsw-alias-label-primary, inherit);
  border-radius: 12px;
}
.panes-add.panes-add-wide:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(255, 255, 255, 0.07)); }
.panes-add-label { font-size: 14px; line-height: 1; }
.panes-add-wrap { position: relative; display: flex; align-items: center; }
.panes-add-menu {
  position: absolute; bottom: calc(100% + 6px); left: 0; z-index: 3000;
  min-width: 168px; padding: 4px; display: flex; flex-direction: column;
  background: var(--dsw-surface-bg, #1e1e1e); color: inherit;
  border: 1px solid rgba(255, 255, 255, 0.12); border-radius: 10px;
  box-shadow: 0 8px 28px rgba(0, 0, 0, 0.4);
}
.panes-add-item {
  display: flex; align-items: center; gap: 8px;
  padding: 7px 10px; border: 0; border-radius: 6px;
  cursor: pointer; font: inherit; font-size: 13px; color: inherit;
  background: transparent; text-align: left;
}
.panes-add-item:hover { background: rgba(255, 255, 255, 0.08); }
.panes-add-ico { display: inline-flex; align-items: center; justify-content: center; width: 16px; height: 16px; }
.panes-add-txt { flex: 1; }
/* ＋「打开其他服务」：居中模态大弹窗（不借 DSH 设置组件，用 dsw 别名 token 自绘） */
.panes-modal-overlay {
  position: fixed; inset: 0; z-index: 5000;
  background: rgba(0, 0, 0, 0.4);
  display: flex; align-items: center; justify-content: center;
}
.panes-modal {
  width: min(440px, calc(100vw - 40px)); max-height: min(72vh, 540px);
  display: flex; flex-direction: column;
  background: var(--dsw-surface-bg, #1e1e1e); color: var(--dsw-alias-label-primary, inherit);
  border: 1px solid rgba(255, 255, 255, 0.12); border-radius: 12px;
  box-shadow: 0 14px 40px rgba(0, 0, 0, 0.5); overflow: hidden;
}
.panes-modal-head {
  flex: none; display: flex; align-items: center; justify-content: space-between;
  padding: 12px 14px 12px 16px; border-bottom: 1px solid rgba(255, 255, 255, 0.12);
}
.panes-modal-title { font-size: 14px; color: var(--dsw-alias-label-primary, inherit); }
.panes-modal-close {
  width: 24px; height: 24px; display: grid; place-items: center; cursor: pointer;
  color: var(--dsw-alias-label-secondary, #9a9a9a); background: transparent; border: 0;
  border-radius: 6px; font-size: 16px; line-height: 1;
}
.panes-modal-close:hover { color: inherit; background: rgba(255, 255, 255, 0.08); }
.panes-modal-body { flex: 1; min-height: 0; overflow-y: auto; padding: 4px 8px 12px; }
.panes-modal-group {
  padding: 10px 10px 4px; font-size: 11px; color: var(--dsw-alias-label-secondary, #9a9a9a);
  letter-spacing: 0.2px;
}
.panes-modal-item {
  display: flex; align-items: center; gap: 10px; width: 100%;
  padding: 8px 10px; border: 0; border-radius: 7px; cursor: pointer;
  background: transparent; color: inherit; font: inherit; text-align: left;
}
.panes-modal-item:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(255, 255, 255, 0.08)); }
.panes-modal-ico {
  display: inline-flex; align-items: center; justify-content: center;
  width: 18px; height: 18px; font-size: 15px; flex: none;
}
.panes-modal-text { display: flex; flex-direction: column; min-width: 0; gap: 1px; }
.panes-modal-label { font-size: 13px; color: var(--dsw-alias-label-primary, inherit); line-height: 1.2; }
.panes-modal-desc { font-size: 11.5px; color: var(--dsw-alias-label-secondary, #9a9a9a); line-height: 1.3; }
.panes-modal-empty {
  padding: 22px 10px; font-size: 12px; color: var(--dsw-alias-label-secondary, #9a9a9a); text-align: center;
}
`;
      document.head.appendChild(style);
    }

    /**
     * @param {{ column: string, hideHeader?: boolean, composerOnly?: boolean }} mode 这一格的取值
     * @returns {string} 把其余两列收掉、只留一列铺满的样式
     */
    function paneModeCss(mode) {
      const keep = COLUMN_SELECTOR[mode.column];
      const hide = Object.entries(COLUMN_SELECTOR)
        .filter(([name]) => name !== mode.column)
        .map(([, selector]) => selector)
        .join(",\n");
      return `
${S["AppFrame"]} {
  grid-template-columns: minmax(0, 1fr) !important;
  grid-template-rows: minmax(0, 1fr) !important;
  grid-template-areas: "only" !important;
}
${hide} { display: none !important; }
${keep} {
  grid-area: only !important; display: block !important;
  min-width: 0 !important; width: auto !important;
}
/* AppFrame 自带的列宽拖拽把手（8px 竖条、col-resize）。窗格里每一格只剩一列，格子宽度
   归外壳的分割线管——把手拖动的是 iframe 内部的列宽，拖了只会让内外对不上。

   **只夺交互，不动布局**：把手是 .frame 这个 grid 的直接子元素，把它整个隐掉等于改了
   grid 的项目构成，让步链求解器可能跟着震荡（README 记过：那种震荡会把渲染进程冻死）。
   pointer-events 不碰布局，是这里最小的那把刀。

   注意本注释所在的整段是模板字符串——**里面一个反引号都不能有**，写一对就当场把字符串
   截断，后半截 CSS 变成裸标识符，bundle 解析失败、__ModuleLoader__.load 根本不会被调用，
   页面只剩一句 "failed to import loader entry ... loaded without register"。 */
${S["列宽拖拽把手"]} {
  pointer-events: none !important;
  cursor: default !important;
}
${
  mode.hideHeader === true
    ? `/* 会话页头（标题行 + 视图页签）在窗格里是双重标题：格子自己的标题栏已经写了类型，
     而那排页签点一下会让这一格显示成别的东西，跟它的身份冲突。视图切换归窗格类型管。
     注意它是 <header> 标签不是 div——写成 div[class*="_header"] 一个都匹配不上。 */
${S["会话页头"]} { display: none !important; }`
    : ""
}
${
  mode.hideComposer === true
    ? `/* 内容格不带输入框：一个工作台里每格都挂一个编辑器纯属重复，输入统一走「输入框」
     那一格。收的是编辑器座整体（它 sticky 贴在滚动容器底部），留下的视图区自然铺满。 */
${S["编辑器座"]} { display: none !important; }`
    : ""
}
${
  mode.composerOnly === true
    ? `/* 输入框单独成一格：滚动容器里只有两个孩子——视图区那个 [data-slot] 与编辑器座。
     收掉前者就只剩输入框。那个 slot 是 display: contents（自身 rect 恒为 0），
     display: none 照样连它的子树一起收掉，不必去找里面的视图根。 */
${S["对话滚动容器"]} > ${S["视图区插槽"]} { display: none !important; }

/* 以下整段把出厂那个「圆角卡片浮在留白里」的形态压成贴边形态。出厂样式是为
   「贴在长长的对话流底部」设计的，一整格单给输入框时那套留白全是浪费。

   三个变量是出厂的三道尺寸上限，定义在滚动容器上好让整棵子树都吃到——侧边留白
   16px、卡片限宽 748+32px、文本区天花板 336px。卡片限宽写 100% 不写 none：
   hero 壳的宽度是 min(calc(变量 + 2 * 侧边留白), 100%)，塞 none 进 calc 是非法值、
   整条声明会失效。 */
${S["对话滚动容器"]} {
  padding: 0 !important;
  display: flex !important;
  flex-direction: column !important;
  overflow: hidden !important;
  --dsh-composer-side-clearance: 0px;
  --dsh-composer-card-max-width: 100%;
  --dsh-composer-text-max-height: none;
}

/* 编辑器座出厂是 position: sticky + bottom: 0，头上还压着一道 36px 的渐变遮罩——
   都是为了从对话流里「浮」出来。这一格没有对话流可贴，留着 sticky 会让它吊在一个
   高度为零的滚动区里、位置飘忽。 */
${S["编辑器座"]} {
  position: static !important;
  background: none !important;
}

/* 卡片与滚动容器之间隔着几层包装（hero 壳、编辑器座、stack、InputBar 根），它们
   一个 data 属性都没有，类名又带构建哈希、认不得。改用 :has() 认「包着卡片的那些
   元素」——那正好就是整条祖先链，一条规则把高度逐层传到底。

   flex-basis 一律写 0 不写 auto：写 auto 是「先按自己的内容量地方、再分剩下的」，
   于是输入的字一多，这条链就去抢同层兄弟的位置——实测输入 60 行后卡片从 270px 涨到
   288px，把底下那行会话统计（「3 轮 · 3 步 | LLM 46.4s」，它是 flex: 0 1 auto、
   可被压缩）压掉 18px。basis 0 把高度跟内容量彻底脱钩，剩余空间分多少就是多少。 */
${S["对话滚动容器"]} *:has(${S["编辑器卡片"]}) {
  flex: 1 1 0 !important;
  min-height: 0 !important;
  width: 100% !important;
  max-width: none !important;
  align-self: stretch !important;
  align-items: stretch !important;
  padding: 0 !important;
}

/* 卡片本体：22px 圆角、1px 描边、一层投影，都是「浮在页面上的卡片」这个语义的零件。
   贴边之后投影没有意义了，只留顶边一条线跟上方的格边界分隔。 */
${S["编辑器卡片"]} {
  flex: 1 1 0 !important;
  min-height: 0 !important;
  max-width: none !important;
  border: none !important;
  border-top: 1px solid var(--dsw-alias-border-l2-darkmode-thin) !important;
  border-radius: 0 !important;
  box-shadow: none !important;
}

/* 文本区吃掉卡片剩下的全部高度。里面那层是三层叠出来的——透明 textarea 收键盘、
   隐藏 mirror 撑高度、backdrop 画引用高亮——高度归 mirror 定，所以给 flex: 1 0 auto：
   内容短时拉满整格，内容长时照常顶出滚动条，不能让它被压缩。 */
${S["文本滚动区"]} {
  flex: 1 1 0 !important;
  min-height: 0 !important;
  max-height: none !important;
  display: flex !important;
  flex-direction: column !important;
}
${S["文本滚动区"]} :has(${S["文本高亮层"]}) { flex: 1 0 auto !important; }`
    : ""
}
`;
    }

    /**
     * 把某个视图页签选中。视图环的选中状态住在 ui-conversation 那个包私有的 store 里，
     * 外面没有可调的接口，点它的按钮是唯一的路。
     *
     * **不能用定次数的轮询**：页签在 hero 相位下整块不渲染，而从 hero 走到对话页中间
     * 可能隔着「用户发出第一条消息」这么长的时间——几秒钟的轮询窗口必然先超时，那一格
     * 就一直停在对话视图上。改成盯 DOM，页签一出现就选。
     *
     * 选中一次即收手，之后用户手点页签不会被抢回去。
     *
     * **换会话时要传 `holdMs`。** 视图选择是**按会话存的**（住在 ui-conversation 那个
     * session scope 的 chat store 里，一个 `view` 字段），换到一个没选过轨迹的会话就
     * 回落成对话——实测从 A3 切到 A1 后，轨迹格显示的是对话内容。而换会话那一刻
     * 「点一次就收手」不管用：会话列表的 current 是先变的，DOM 还是旧会话那份、目标
     * 页签此刻**正是选中态**，`tick` 一看「已经选中了」就收手，等新会话渲染出来回落成
     * 对话时已经没人在盯了。所以这条路要盯住一段窗口，期间每次 DOM 动都重新判一次。
     *
     * 代价说明白：这个窗口里用户手点别的页签会被抢回去。所以窗口只给两秒——够新会话
     * 渲染完，短到人来不及在切完会话的同一瞬间又去点页签。
     *
     * @param {number} index 页签序号（0 = 对话、1 = 轨迹，按 view 的 order 排）
     * @param {number} [holdMs] 盯多久（毫秒）。不给 = 老行为：选中一次就收手
     */
    function selectViewByIndex(index, holdMs) {
      const hold = typeof holdMs === "number" ? holdMs : 0;
      const tick = () => {
        const tabs = [...document.querySelectorAll(S["视图页签"])];
        const target = tabs[index];
        if (target === undefined) return false;
        if (!target.className.includes("tabActive")) target.click();
        return true;
      };
      if (hold === 0 && tick()) return;
      const observer = new MutationObserver(() => {
        const hit = tick();
        if (hold === 0 && hit) observer.disconnect();
      });
      // 盯窗口那条要连 class 变动一起收：换会话时页签按钮本身不增不减，变的只是
      // 谁挂着 tabActive——只盯 childList 的话那次回落根本不会通知到这里
      observer.observe(document.body, {
        subtree: true,
        childList: true,
        attributes: hold > 0,
        attributeFilter: ["class"],
      });
      if (hold === 0) return;
      tick();
      window.setTimeout(() => observer.disconnect(), hold);
    }

    /** 换会话后重选视图的盯守窗口。够新会话渲染完，短到不至于跟用户手点页签打架 */
    const VIEW_RESELECT_HOLD_MS = 2000;

    /**
     * 让「视图类」窗格（对话 / 轨迹）在**每次当前会话变了之后**重新选一遍自己的页签。
     *
     * 起因是一条实测 bug：从 A3 切到 A1 后轨迹格显示的是对话内容，切回 A3 又好了。
     * 根子在视图选择是按会话存的——`installPaneMode` 里那一次 `selectViewByIndex`
     * 只管住了启动时连上的那个会话，换到一个没选过轨迹的会话就回落成对话。
     *
     * 会话怎么换的不重要：本格自己 `installSkipHero` 开的、跟随 `storage` 事件切的、
     * 还是用户在 `full` 格里点的，最后都落到 `sessions.list` 的 `current` 上，盯它一个
     * 就够。订阅走 `ctx.effect`，热重载时跟着摘。
     *
     * @param {any} ctx 客户端根上下文
     * @param {number} index 页签序号（0 = 对话、1 = 轨迹）
     */
    function installViewFollow(ctx, index) {
      let last = ctx.sessions.list.getSnapshot().current;
      const check = () => {
        const current = ctx.sessions.list.getSnapshot().current;
        if (current === last) return;
        last = current;
        selectViewByIndex(index, VIEW_RESELECT_HOLD_MS);
      };
      ctx.effect(
        () => ctx.sessions.list.subscribe(check),
        "god-pane-native-views: 换会话后重选视图",
      );
    }

    /**
     * 普通界面把「第三方业务窗格」注册成 DSH 原生视图页签。
     *
     * DSH 原生界面的「对话/轨迹」页签与视图区完全由 `conversation.view` 座位驱动：
     * 往里 `slots.register({ name, id, order, label }, 渲染组件)` 注册一项，就自动在
     * 页签区加一个 tab；点它 → DSH `setView(id)` → 视图区用 `renderSlot("conversation.view",
     * …, { only: id })` 渲染注册的那个组件。
     *
     * A 方案的核心：**服务页面一份**（`/pane-files` 等独立页面），原生页签的渲染组件就是
     * 一个 iframe、src 指同一份页面——与 panes 窗格（同样是 iframe 挂该页面）完全同源，
     * UI 零重复。服务代码一行不动。
     *
     * 只注册「第三方业务窗格」（`group === "third"`）：files / git / 星轨 / 图 / workbench …
     * 这些是独立页面服务，天然适合当原生视图。`group === "native"` 的是 DSH 界面自己的
     * 裁切（composer / details / sidebar / full / contract），不注册成业务 view——它们要么
     * 已是原生界面的一部分，要么只能在 panes 里当裁切窗格。
     *
     * 视图 id 加 `god-pane:` 前缀（如 `god-pane:files`），跟 panes 窗格 id（`files`）区分、
     * 也不撞 DSH 自己的 `chat` / `trajectory`。页签顺序排「对话(0)/轨迹(1)」之后。
     *
     * @param {any} ctx 客户端根上下文
     */
    function registerNativeViews(ctx) {
      fetch("/panes/kinds", { cache: "no-store" })
        .then((res) => res.json())
        .then((list) => {
          if (!Array.isArray(list)) return;
          let order = 40; // 对话=0、轨迹=1，业务从 40 起排后面
          for (const kind of list) {
            if (kind === null || typeof kind !== "object") continue;
            if (kind.group === "native") continue; // DSH 裁切界面，不做业务视图
            if (typeof kind.id !== "string" || kind.id === "") continue;
            if (typeof kind.src !== "string" || kind.src === "") continue;
            const label = typeof kind.label === "string" && kind.label !== "" ? kind.label : kind.id;
            const src = kind.src;
            // 每个服务的渲染组件闭包自己的 src——renderSlot 实例化的是这个组件，
            // src 从闭包拿，不依赖 seat 传参
            ctx.slots.register(
              {
                name: "conversation.view",
                id: `god-pane:${kind.id}`,
                order: order++,
                label: () => label,
              },
              () =>
                h("iframe", {
                  src,
                  title: label,
                  style: { width: "100%", height: "100%", border: "0" },
                }),
            );
          }
        })
        .catch(() => {
          /* 清单拉不到：原生业务页签不出现，不影响其他能力 */
        });
    }

    /**
     * 点「＋ 打开其他服务」菜单里的业务服务 → 点它对应的原生视图页签（切到那个 view）。
     *
     * 业务 view 已由 registerNativeViews 注册成 `conversation.view` 页签；菜单里点它，
     * 等同于点那个页签按钮（DSH 会 setView 并把视图区切成 iframe）。不用自造 setView——
     * 页签按钮就是切 view 的权威入口。
     *
     * @param {string} label 页签显示名（跟注册时的 label 一致）
     */
    function clickServiceViewTab(label) {
      const tabs = [...document.querySelectorAll(S["视图页签"])];
      const target = tabs.find((el) => el.textContent.trim() === label);
      if (target !== undefined) target.click();
    }

    /**
     * 把侧栏的折叠状态报给外壳。
     *
     * **折叠与展开一概归 DSH 自己管**，这里只当个传声筒：外壳照着换那一列的宽度
     * （两档定值，不给拖），主区被推挤是 flex 天然的结果——原生那个手感就是这么来的。
     * 早先的版本把侧栏当成工作台的一列自己管宽度、自己 toggle，手感完全不对。
     */
    /**
     * 把折叠状态告诉外壳。
     *
     * **先试同步调用，postMessage 只是兜底。** 这里是在 MutationObserver 回调里——
     * 微任务，浏览器还没绘制这一帧。走 postMessage 的话那是个宏任务，不保证同帧处理，
     * 中间会漏出一帧：DSH 已经把内容缩成 54px 的轨，外壳那一列却还是 280 宽，右边露出
     * 两百多像素的 AppFrame 背景色——那一下就是「收起时闪一下」。
     *
     * 同源，所以能直接调外壳的函数，宽度与内容在同一个任务里改完。跨源、或者外壳还没
     * 把函数挂上（iframe 比外壳脚本先跑完）时，退回 postMessage——它照样送达，只是会
     * 闪那一帧。兜底重报也走这条，两条路最终都进同一个函数。
     *
     * @param {boolean} collapsed 侧栏此刻是不是折叠的
     */
    function tellShell(collapsed) {
      try {
        const direct = window.parent.panesSetSideCollapsed;
        if (typeof direct === "function") {
          direct(collapsed);
          return;
        }
      } catch {
        // 跨源时连读属性都会抛，那就老老实实发消息
      }
      window.parent.postMessage({ type: "panes:sidebar-state", collapsed }, shellOrigin);
    }

    function watchSidebarCollapse() {
      let last = null;
      /**
       * @param {boolean} force true 时无条件发，不管跟上次报的一不一样
       */
      const push = (force) => {
        const column = document.querySelector(S["侧栏列"]);
        if (column === null) return;
        // 判据是 SidebarRoot 根上那个 `_collapsed` 类。不能量宽度——列宽被窗格模式的
        // CSS 覆盖过，量出来永远是满的；也不能数文字——折叠轨的标签是「visually
        // hidden」，DOM 里照样在（实测折叠态仍有 7 个字符）。
        const collapsed = column.querySelector(S["侧栏折叠标记"]) !== null;
        if (collapsed === last && force !== true) return;
        last = collapsed;
        tellShell(collapsed);
      };
      // 变更路径要去重：class 属性的任何变动都会触发这个回调，不挡一下会刷屏
      const observer = new MutationObserver(() => push(false));
      observer.observe(document.body, {
        subtree: true,
        attributes: true,
        attributeFilter: ["class"],
        childList: true,
      });
      push(false);
      // 兜底路径**无条件发**：只发「变化」的话，外壳漏收一次就永远对不齐了——这边认定
      // 状态没变、不再吭声，那边的宽度就一直停在错的档上。每 800 ms 报一次当前真值，
      // 外壳自己判断要不要动（它收到相同值会直接返回，不触发重排），代价只是一个小对象。
      window.setInterval(() => push(true), 800);
    }

    /**
     * 普通模式 → panes 模式切换的落点：原地把当前页换成 `/panes`。
     *
     * 这是「模式切换」而不是「打开工作台」——人不离开当前窗口、当前页就是那份现场，
     * 切过去之后从工作台侧再切回来。会话在服务端、不随页面走，原地切换没有丢现场的问题。
     *
     * **上下文感知**：裸页面（没有 `?pane=`）点在主页面与工作台之间切换——去 `/panes`；
     * 在工作台里（`?pane=sidebar` 那种 iframe）点是退出工作台——顶层回 `/`。按钮就一枚，
     * 不另外加「普通模式」。
     */
    function toggleMode() {
      const inPane = new URLSearchParams(window.location.search).has("pane");
      if (inPane) {
        // 工作台里的侧栏格：把顶层 /panes 那个外壳页切回普通视图
        window.top.location.href = "/";
      } else {
        window.location.href = "/panes";
      }
    }

    /**
     * 模式切换按钮：胶囊形（像官方「标准模式 / 设置」），展开时带文字、收起成 56px 轨
     * 时只剩 16×16 窗格图标。
     *
     * @param {{ wide?: boolean }} props
     */
    function PanesModeToggle({ wide }) {
      return h(
        "button",
        {
          type: "button",
          className: wide === true ? "panes-mode" : "panes-mode panes-mode-icon",
          title: "切换到窗格工作台",
          onClick: toggleMode,
        },
        wide === true
          ? [ICON_PANES, h("span", { className: "panes-mode-label" }, "窗格工作台")]
          : ICON_PANES,
      );
    }

    /**
     * ＋ 按钮：圆形纯图标钮（像官方「收起侧边栏」），点开把**已注册的窗格**列出来。
     *
     * **不再有「服务浮层」**——`＋` 菜单是纯窗格登记处：native-views 的 DSH 原生窗格
     * （对话/轨迹/输入框/…）与第三方插件经 `panes.register` 报上来的窗格都在这里。
     *
     * **一个组件、两种上下文**（不写两遍界面）：
     * - 裸页面（无 `?pane=`）：页内弹菜单；点「对话/轨迹」→ 切 DSH 对应页签，其它无动作
     * - 工作台侧栏（`?pane=`，窄 iframe）：postMessage 给外壳，外壳在 /panes 顶层画菜单
     *   （不被窄 iframe 裁切）；点任一 → 进放置模式（点、再点选落点）
     *
     * 窗格清单**打开那一刻现读 `/panes/kinds`**——实例跑着时 attach 进来的窗格不刷新也看得见。
     *
     * @param {{ wide?: boolean }} props
     */
    function PanesAddButton({ wide }) {
      const [open, setOpen] = React.useState(false);
      const [panes, setPanes] = React.useState([]);
      const inPane = () => new URLSearchParams(window.location.search).has("pane");
      const loadPanes = () =>
        fetch("/panes/kinds", { cache: "no-store" })
          .then((res) => res.json())
          .then((list) => (Array.isArray(list) ? list : []))
          .catch(() => []);
      const toggle = (_event) => {
        if (inPane()) {
          // 工作台侧栏（窄 iframe）：大弹窗弹不出来，交给外壳在工作台顶层画。居中模态
          // 无坐标，只发一个「开」的信号。旧版客户端发 panes:kinds-menu，外壳两者都认。
          //
          // **这条分支绝不能 setOpen(true)**：弹窗归外壳画，本地再开一份就是在侧栏那个
          // 窄 iframe 里叠出第二个模态；而且它永远是空的——这条路不走 loadPanes，panes
          // 恒为 []，画出来就是一句「还没有插件注册窗格」，遮罩又被 iframe 边界裁着、
          // 点不到外面，只能刷新那一格才关得掉。
          window.parent.postMessage({ type: "panes:kinds-modal" }, window.origin);
          return;
        }
        const next = !open;
        setOpen(next);
        if (!next) return;
        // 原生界面（无 ?pane=）：只列第三方业务服务（能作原生页签的那批）——DSH 原生窗格
        // （对话/轨迹/输入框/工具详情/会话列表/完整界面/契约自检）要么已是原生界面的页签、
        // 要么是 DSH 界面裁切，在普通界面出现没有意义。按钮与渲染跟工作台共用一套，只是
        // 内容数据按宿主不同（工作台侧栏走上面的 postMessage，外壳按全量画）。
        loadPanes().then((list) => setPanes(list.filter((k) => k.group !== "native")));
      };
      const pick = (kind) => {
        // 原生界面（无 ?pane=）：能对应 DSH 视图页签的切页签（对话=0、轨迹=1）；
        // 第三方业务窗格（files/git/星轨/图…）已注册成原生视图页签，点菜单 = 点那个页签；
        // 只有 DSH 界面裁切（group=native 且非对话/轨迹）才跳 /panes 进放置。
        const viewIndex = KIND_TO_VIEW[kind.id];
        if (viewIndex !== undefined) {
          selectViewByIndex(viewIndex);
        } else if (kind.group !== "native") {
          clickServiceViewTab(kind.label);
        } else {
          window.location.href = `/panes?place=${encodeURIComponent(kind.id)}`;
        }
        setOpen(false);
      };

      // Esc 关闭大弹窗（打开时挂、关掉时摘）
      React.useEffect(() => {
        if (!open) return;
        const onKey = (event) => {
          if (event.key !== "Escape") return;
          setOpen(false);
        };
        window.addEventListener("keydown", onKey, true);
        return () => window.removeEventListener("keydown", onKey, true);
      }, [open]);

      const groupOf = (kind) => (kind.group === "native" ? "native" : "third");
      const native = panes.filter((k) => groupOf(k) === "native");
      const third = panes.filter((k) => groupOf(k) === "third");
      const groups = [];
      if (native.length > 0) groups.push(["原生窗格", native]);
      if (third.length > 0) groups.push(["第三方窗格", third]);

      const modalItem = (kind) =>
        h(
          "button",
          {
            key: kind.id,
            type: "button",
            className: "panes-modal-item",
            onClick: () => pick(kind),
          },
          h("span", { className: "panes-modal-ico" }, kind.icon ?? ""),
          h(
            "span",
            { className: "panes-modal-text" },
            h("span", { className: "panes-modal-label" }, kind.label),
            typeof kind.description === "string" && kind.description.length > 0
              ? h("span", { className: "panes-modal-desc" }, kind.description)
              : null,
          ),
        );

      const modal = open
        ? h(
            "div",
            {
              className: "panes-modal-overlay",
              onMouseDown: (event) => {
                // 点遮罩（卡片外）关闭；点卡片内部不关
                if (event.target === event.currentTarget) setOpen(false);
              },
            },
            h(
              "div",
              { className: "panes-modal" },
              h(
                "div",
                { className: "panes-modal-head" },
                h("span", { className: "panes-modal-title" }, "打开其他服务"),
                h(
                  "button",
                  { type: "button", className: "panes-modal-close", onClick: () => setOpen(false) },
                  "×",
                ),
              ),
              h(
                "div",
                { className: "panes-modal-body" },
                panes.length === 0
                  ? h("span", { className: "panes-modal-empty" }, "还没有插件注册窗格")
                  : groups.map(([title, list]) =>
                      h(
                        "div",
                        { key: title },
                        h("div", { className: "panes-modal-group" }, title),
                        list.map(modalItem),
                      ),
                    ),
              ),
            ),
          )
        : null;

      return h(
        "div",
        { className: "panes-add-wrap" },
        h(
          "button",
          {
            type: "button",
            className:
              wide === true
                ? open
                  ? "panes-add panes-add-wide is-open"
                  : "panes-add panes-add-wide"
                : open
                  ? "panes-add is-open"
                  : "panes-add",
            onClick: toggle,
            title: "打开其他服务",
            "aria-expanded": String(open),
            "aria-haspopup": "dialog",
          },
          wide === true
            ? [ICON_PLUS, h("span", { className: "panes-add-label" }, "打开其他服务")]
            : ICON_PLUS,
        ),
        ReactDOM !== null ? ReactDOM.createPortal(modal, document.body) : modal,
      );
    }

    /** 原生界面里，哪些窗格 id 对应 DSH 视图页签（native-views 的 PANE_MODES 值）。 */
    const KIND_TO_VIEW = { chat: 0, trajectory: 1 };

    /**
     * 工作台侧栏禁用「设置」。DSH 设置面板是 viewport 固定弹层，在窄 iframe 里会被裁住
     * （弹不出来）。简单做法：拦截设置按钮点击（capture 冒泡前 preventDefault+stopPropagation），
     * 挡掉 DSH 打开设置，给外壳发一句提示让用户回主页面去用。
     */
    function disableSettingsInPane() {
      const hint = () => {
        window.parent.postMessage(
          { type: "panes:toast", text: "设置请回主页面，点左下角模式切换回去" },
          window.origin,
        );
      };
      const attach = () => {
        // 只拦 DSH 自己的「设置」触发器，别误伤「＋ 打开其他服务」——它也标了
        // aria-haspopup="dialog"（modal 语义，为无障碍加的）。capture 阶段的
        // preventDefault+stopPropagation 会把那个按钮的 onClick 一并挡住，
        // 表现为工作台里点「＋」毫无反应（只收到那句「设置请回主页面」的 toast）。
        const btn = document.querySelector('button[aria-haspopup="dialog"]:not(.panes-add)');
        if (btn === null || btn.dataset.panesBlocked === "1") return;
        btn.dataset.panesBlocked = "1";
        // capture 阶段先于 React 的 onClick（target 冒泡），preventDefault/stopPropagation 能挡住
        btn.addEventListener(
          "click",
          (event) => {
            event.preventDefault();
            event.stopPropagation();
            hint();
          },
          true,
        );
      };
      attach();
      const mo = new MutationObserver(attach);
      mo.observe(document.body, { subtree: true, childList: true });
    }

    /**
     * 侧栏底部加**两个**入口：一个「普通 ↔ panes」模式切换，一个「＋」打开其他服务。
     *
     * **裸页面与工作台侧栏共用这一份**：裸页面走 `?pane=` 为 null 时调它，工作台侧栏
     * （`mode.sidebarShell === true`）也调它——两边都得到与普通侧栏一致的 footer
     * （模式切换＋服务菜单＋设置）。模式切换钮在 `toggleMode` 里做上下文感知：
     * 裸页面去 `/panes`、工作台侧栏顶层回 `/`。
     *
     * @param {any} ctx 客户端根上下文
     */
    function registerFooterBar(ctx) {
      // footer 那条座的语义是「Settings 旁边」，容器天生 flex-direction: row，两枚按钮
      // 会横着排开；侧栏折叠成 56px 轨时更是挤不下。翻成竖排、居中对齐（跟工作台内部
      // 那三枚工具同一约定），窄轨下两张 28×28 图标就居中成一列。
      const style = document.createElement("style");
      style.textContent = `
${S["侧栏底部按钮排"]} {
  flex-direction: column !important;
  align-items: stretch !important;
  gap: 2px;
}
/* 侧栏收起成 56px 轨（SidebarRoot 挂上 _collapsed）时：居中、12px 垂直节奏，跟顶部
   那排 36×36 控制钮一致 */
${S["侧栏折叠标记"]} ${S["侧栏底部按钮排"]} {
  align-items: center !important;
  gap: 12px !important;
}
`;
      document.head.appendChild(style);

      ctx.slots.inject("sidebar.footer.action", () => [
        ctx.slots.register(
          { name: "sidebar.footer.action", id: "panes-mode", order: 5, label: () => "窗格工作台" },
          PanesModeToggle,
        ),
        ctx.slots.register(
          { name: "sidebar.footer.action", id: "panes-add", order: 6, label: () => "打开其他服务" },
          PanesAddButton,
        ),
      ]);
    }

    /**
     * 把当前会话的显示标题报给外壳页面，让格子的标题栏有东西显示——页头收掉之后
     * 那一格自己看不出在哪个会话里。
     *
     * `displayTitle` 始终有值——没有持久标题时它回退到 cwd 的 basename，再不行是会话 id。
     *
     * @param {any} ctx 客户端根上下文
     */
    function reportSessionTitle(ctx) {
      let last = null;
      const push = () => {
        const snapshot = ctx.sessions.list.getSnapshot();
        const current = snapshot.current;
        const title =
          current === null || current === undefined
            ? null
            : (snapshot.byId[current]?.displayTitle ?? null);
        if (title === last) return;
        last = title;
        // 收方按 event.source 认是哪一格发的——那是引用比较，跨源一样成立
        window.parent.postMessage({ type: "panes:session-title", title }, shellOrigin);
      };
      ctx.effect(() => ctx.sessions.list.subscribe(push), "god-pane-native-views: 报告会话标题");
      push();
    }

    /**
     * 把「当前会话」报给外壳——**只有会话列表格（sidebar）发这条**。
     *
     * 工作台里多个完整前端格各连各的会话，没有天然的「当前会话」；用户点会话发生在
     * 会话列表那一格，它内部的 selection 就是权威信号源。外壳收到后登记服务端白名单、
     * 转播给文件类自制窗格（files / git / 星轨 / 图），它们把读根切到该会话的文件夹。
     *
     * **这条只喂第三方窗格。** 原生格（对话 / 轨迹 / 输入框…）不看它——它们在同一份
     * localStorage 上靠 `storage` 事件跟随，见 `followSessionSelection`。这条载的是 cwd
     * 而不是会话 id，正是因为收方不在 DSH runtime 里、只认「哪个文件夹」。
     *
     * **要去重。** 挂的是 `sessions.list.subscribe`，而那个列表任何一点动静都会通知
     * （标题变了、某个会话在跑、子代理目录刷新…），不挡一下是十几秒发出二十几条同样的
     * 消息，外壳每条都要 POST 一次白名单再广播一轮。判据就是真正有意义的那两个字段：
     * sessionId + cwd 跟上次一样就不发。
     *
     * 上报 `{ sessionId, cwd, title }`。cwd 在会话列表投影里恒有值，取不到就干脆不上报
     * ——没有文件夹的信号没有意义。
     *
     * 当前会话是 subagent 时照报，但 sessionId 换成它的**父会话**、cwd 取父会话的：
     * 子代理会话继承父会话的工作目录（同文件夹），而「用户心智中的当前会话」是父会话，
     * 文件服务该跟着父会话的文件夹走。title 仍用子会话的显示名（标题栏显示的是看到的
     * 那个会话）。
     *
     * @param {any} ctx 客户端根上下文
     */
    function reportCurrentSession(ctx) {
      // 上次报出去的那对值。两个字段分开比、不拼成一个串——拼串要挑一个「两边都不
      // 可能出现」的分隔符，而 cwd 是用户的路径，挑什么都是赌
      let last = { sessionId: null, cwd: null };
      const push = () => {
        const snapshot = ctx.sessions.list.getSnapshot();
        const current = snapshot.current;
        if (current === null || current === undefined) return;
        const entry = snapshot.byId[current];
        if (entry === undefined) return;
        let sessionId = current;
        let cwd = entry.cwd;
        if (entry.origin === "subagent" && entry.parentId !== undefined) {
          const parent = snapshot.byId[entry.parentId];
          if (parent !== undefined && parent.cwd !== undefined) {
            sessionId = entry.parentId;
            cwd = parent.cwd;
          }
        }
        if (typeof cwd !== "string" || cwd === "") return;
        // 只有这两个字段对收方有意义（白名单登记 + 读根切换），一样就别再发一遍
        if (sessionId === last.sessionId && cwd === last.cwd) return;
        last = { sessionId, cwd };
        window.parent.postMessage(
          {
            type: "panes:current-session",
            sessionId,
            cwd,
            title: entry.displayTitle ?? entry.title ?? null,
          },
          shellOrigin,
        );
      };
      ctx.effect(
        () => ctx.sessions.list.subscribe(push),
        "god-pane-native-views: 报告当前会话",
      );
      push();
    }

    /**
     * 解析宿主持久化的那份「当前会话选择」。
     *
     * 这份 JSON 是宿主写的、格式跟着宿主版本走，所以**解析不出来一律回 null**：这一格
     * 顶多不跟随，不该让整个 client 插件炸在一个读值上。
     *
     * @param {unknown} raw 原始 JSON 串（localStorage 的值，或 storage 事件的 newValue）
     * @returns {{ sessionId: string | null, subagentAddress: any }} 认不出的那半边是 null
     */
    function parseSessionSelection(raw) {
      const empty = { sessionId: null, subagentAddress: null };
      if (typeof raw !== "string" || raw === "") return empty;
      let parsed;
      try {
        parsed = JSON.parse(raw);
      } catch {
        return empty;
      }
      if (parsed === null || typeof parsed !== "object") return empty;
      const sessionId =
        typeof parsed.sessionId === "string" && parsed.sessionId !== "" ? parsed.sessionId : null;
      const address = parsed.subagentAddress;
      const ok =
        address !== null &&
        typeof address === "object" &&
        typeof address.parentSessionId === "string" &&
        address.parentSessionId !== "" &&
        typeof address.childSessionId === "string" &&
        address.childSessionId !== "";
      return { sessionId, subagentAddress: ok ? address : null };
    }

    /**
     * 读此刻持久化着的那份选择。
     *
     * `localStorage` 整个访问都包在 try 里：隐私模式 / 三方 cookie 被禁时连读属性都会抛。
     *
     * @returns {{ sessionId: string | null, subagentAddress: any }}
     */
    function readSessionSelection() {
      try {
        return parseSessionSelection(window.localStorage.getItem(SESSION_SELECTION_KEY));
      } catch {
        return { sessionId: null, subagentAddress: null };
      }
    }

    /**
     * **原生格跟随会话**：会话列表格里点了别的会话，这一格跟着切过去。
     *
     * 工作台里每一格都是一份独立的 DSH 前端，各连各的会话——用户点左边那格的会话列表，
     * 对话 / 轨迹 / 输入框那几格不会自己知道。宿主把当前会话选择整值持久化在
     * `localStorage['dsh.sessions.current']`，同源 iframe 共享，于是这里只要盯
     * `storage` 事件就够了：谁写的不重要，写的是什么才重要。
     *
     * **不用外壳转播那条线**（`panes:current-session` → `panes:set-workspace`）：那条是
     * 给第三方窗格准备的，载荷是 cwd 而不是会话 id，外壳也没有替某一格调
     * `ctx.sessions.open` 的手。原生格自己有 `ctx.sessions`，直接切最短。
     *
     * 三条静默跳过（都不是错，报出来只会刷屏）：
     *
     * - 解析不出来 / 没有 sessionId：宿主换了格式，或者这个键被清空了
     * - id 不在自己的会话列表里：这一格的列表还没就绪，或者那个会话对它不可见
     * - 已经就是当前会话：`open` 一次同 id 会白跑一趟切换
     *
     * 带 `subagentAddress` 的走 `openSubagent`——子代理会话只能靠「父 + 子」这对地址打开，
     * 拿子会话 id 走 `open` 打不到那个视图。
     *
     * @param {any} ctx 客户端根上下文
     */
    function followSessionSelection(ctx) {
      const apply = (raw) => {
        const selection = parseSessionSelection(raw);
        if (selection.subagentAddress !== null) {
          ctx.sessions.openSubagent(selection.subagentAddress);
          return;
        }
        if (selection.sessionId === null) return;
        const snapshot = ctx.sessions.list.getSnapshot();
        if (snapshot.byId[selection.sessionId] === undefined) return;
        if (snapshot.current === selection.sessionId) return;
        ctx.sessions.open(selection.sessionId);
      };
      const onStorage = (event) => {
        if (event.key !== SESSION_SELECTION_KEY) return;
        apply(event.newValue);
      };
      // 走 ctx.effect 注册：插件卸载 / 热重载时这个监听器要跟着摘掉，不然新旧两份
      // 一起响应同一个 storage 事件
      ctx.effect(() => {
        window.addEventListener("storage", onStorage);
        return () => window.removeEventListener("storage", onStorage);
      }, "god-pane-native-views: 跟随会话选择");
    }

    /**
     * 启动跳过 hero。宿主的启动选择只会连**空白**会话（`connectWorkspace` 复用或新建
     * blank），于是首屏必然是 hero；这条反过来——列表就绪后挑最近一个有内容的会话打开。
     * 已经落在对话页上就不抢，一个有内容的会话都没有时什么也不做（只能停在 hero）。
     *
     * 每一格是独立实例、各自做各自的启动选择，不拽一把的话第二格会连上一个空白会话，
     * 而 hero 相位下页头整块不渲染、页签也就不存在、切视图无从谈起。
     *
     * **持久化里有可用选择时这条整个让位。** 跟随会话跑起来之后，
     * `localStorage['dsh.sessions.current']` 里躺着的就是用户上次点的那个会话——这时候
     * 再去挑「最近一个非空会话」是自作主张：刷新一格就跳到别的会话上、跟旁边几格散开。
     * 只有那份持久化不可用（没有、认不出、id 不在列表里、指着一个空白会话）时才轮到
     * 这条兜底。判据里的「非空白」不能省：宿主的启动选择连的正是空白会话，它也会被
     * 写进持久化，认它就等于没跳过 hero。
     *
     * @param {any} ctx 客户端根上下文
     * @returns {() => void} 注销
     */
    function installSkipHero(ctx) {
      const list = ctx.sessions.list;
      let settled = false;
      const check = () => {
        if (settled) return;
        const snap = list.getSnapshot();
        if (snap.phase !== "ready") return;
        const persisted = readSessionSelection().sessionId;
        if (persisted !== null && snap.byId[persisted]?.blank === false) {
          settled = true;
          return;
        }
        const current = snap.current;
        if (current !== null && current !== undefined && snap.byId[current]?.blank === false) {
          settled = true;
          return;
        }
        const target = snap.ids.find((id) => snap.byId[id]?.blank === false);
        if (target === undefined) return;
        settled = true;
        ctx.sessions.open(target);
      };
      const stop = list.subscribe(check);
      check();
      return stop;
    }

    /**
     * 在真实的 DSH DOM 上把三份契约各跑一遍。
     *
     * @param {any} ctx 客户端根上下文
     * @returns {{dom: object[], vars: object[], api: object[], tabs: string[]}} 检查结果
     */
    function runContractCheck(ctx) {
      const dom = DOM_CONTRACT.map((item) => {
        const count = document.querySelectorAll(item.selector).length;
        return { key: item.key, selector: item.selector, purpose: item.purpose, count,
                 ok: count > 0, stateful: item.stateful === true };
      });

      // 每个变量各在各的落脚点上量——CSS 变量只往下继承，站在定义处的祖先上读不到
      const vars = VAR_CONTRACT.map((item) => {
        const probe = document.querySelector(S[item.probe]) ?? document.body;
        const value = window.getComputedStyle(probe).getPropertyValue(item.key).trim();
        return { key: item.key, purpose: item.purpose, probe: item.probe, value, ok: value !== "" };
      });

      const api = API_CONTRACT.map((item) => {
        let value;
        try {
          value = item.get(ctx);
        } catch {
          value = undefined; // cordis 对未声明的服务是抛错，不是给 undefined
        }
        return { key: item.key, ok: typeof value === "function" };
      });

      // 页签的**顺序**没法自动验（哪个是轨迹只有人知道），把文字列出来让人一眼确认。
      // 窗格模式按序号点它们：0 是对话、1 是轨迹。
      const tabs = [...document.querySelectorAll(S["视图页签"])].map((el) =>
        (el.textContent ?? "").trim(),
      );

      return { dom, vars, api, tabs };
    }

    /**
     * 把自检报告画出来。
     *
     * 用 DOM API 一个个建元素，不用 innerHTML：这份报告里要显示的正是各种选择器字符串，
     * 拼进 HTML 会被当成标记解析。
     *
     * @param {any} ctx 客户端根上下文
     */
    function installContractCheck(ctx) {
      const style = document.createElement("style");
      style.textContent = `
.panes-contract {
  position: fixed; inset: 0; z-index: 99999; overflow: auto;
  padding: 18px 22px; background: #141414; color: #e6e6e6;
  font: 13px/1.6 system-ui, "Segoe UI", "Microsoft YaHei", sans-serif;
}
.panes-contract h2 { margin: 0 0 4px; font-size: 15px; }
.panes-contract h3 { margin: 18px 0 6px; font-size: 13px; color: #8a8a8a; font-weight: 600; }
.panes-contract p { margin: 0 0 10px; color: #8a8a8a; font-size: 12px; }
.panes-contract table { width: 100%; border-collapse: collapse; }
.panes-contract td { padding: 3px 8px 3px 0; vertical-align: top; border-bottom: 1px solid #262626; }
.panes-contract td.c-state { width: 52px; white-space: nowrap; font-weight: 600; }
.panes-contract td.c-key { width: 168px; }
.panes-contract td.c-sel { width: 33%; color: #8a8a8a; font-family: Consolas, monospace; font-size: 11.5px; word-break: break-all; }
.panes-contract td.c-why { color: #8a8a8a; font-size: 11.5px; }
.panes-contract .ok { color: #4ec97a; }
.panes-contract .bad { color: #e06c75; }
.panes-contract .skip { color: #d9a441; }
.panes-contract .bar { display: flex; align-items: center; gap: 12px; margin-bottom: 12px; }
.panes-contract button {
  padding: 4px 12px; cursor: pointer; border-radius: 5px; font: inherit; font-size: 12px;
  color: #e6e6e6; background: #2a2a2a; border: 1px solid #333;
}
.panes-contract .tabs { font-family: Consolas, monospace; font-size: 12px; color: #e6e6e6; }
`;
      document.head.appendChild(style);

      const root = document.createElement("div");
      root.className = "panes-contract";
      document.body.appendChild(root);

      const cell = (text, className) => {
        const td = document.createElement("td");
        td.className = className;
        td.textContent = text;
        return td;
      };

      const section = (title, rows) => {
        const heading = document.createElement("h3");
        heading.textContent = title;
        const table = document.createElement("table");
        for (const row of rows) {
          const tr = document.createElement("tr");
          const state = cell(row.state, `c-state ${row.tone}`);
          tr.append(state, cell(row.key, "c-key"), cell(row.detail, "c-sel"), cell(row.why, "c-why"));
          table.appendChild(tr);
        }
        return [heading, table];
      };

      const draw = () => {
        const result = runContractCheck(ctx);
        const broken = [
          ...result.dom.filter((r) => !r.ok && !r.stateful),
          ...result.vars.filter((r) => !r.ok),
          ...result.api.filter((r) => !r.ok),
        ].length;

        const title = document.createElement("h2");
        title.textContent = broken === 0 ? "契约自检：全部对上" : `契约自检：${broken} 条对不上`;
        title.className = broken === 0 ? "ok" : "bad";

        const note = document.createElement("p");
        note.textContent =
          "这一格吃了宿主界面哪些形状，就在这里逐条验一遍。升级 DSH 之后开一格看看——" +
          "红的那几条说明宿主改了对应的东西，去 client.js 的 DOM_CONTRACT 改选择器。";

        const bar = document.createElement("div");
        bar.className = "bar";
        const again = document.createElement("button");
        again.textContent = "重新检查";
        again.addEventListener("click", draw);
        bar.appendChild(again);

        const tabsLine = document.createElement("span");
        tabsLine.className = "tabs";
        tabsLine.textContent =
          result.tabs.length === 0
            ? "视图页签：一个都没找到（如果这一格还停在 hero 相位，这是正常的）"
            : `视图页签顺序：${result.tabs.map((t, i) => `${i}=${t}`).join("  ")}`;
        bar.appendChild(tabsLine);

        root.replaceChildren(
          title,
          note,
          bar,
          ...section(
            "DOM 形状",
            result.dom.map((row) => ({
              state: row.ok ? "在" : row.stateful ? "不在" : "断了",
              tone: row.ok ? "ok" : row.stateful ? "skip" : "bad",
              key: row.key,
              detail: `${row.selector}  ×${row.count}`,
              why: row.stateful && !row.ok ? `${row.purpose}（状态相关，当前状态下本就没有）` : row.purpose,
            })),
          ),
          ...section(
            "CSS 变量",
            result.vars.map((row) => ({
              state: row.ok ? "在" : "断了",
              tone: row.ok ? "ok" : "bad",
              key: row.key,
              detail: row.value === "" ? `（在「${row.probe}」上读不到）` : row.value,
              why: row.purpose,
            })),
          ),
          ...section(
            "宿主服务方法",
            result.api.map((row) => ({
              state: row.ok ? "在" : "断了",
              tone: row.ok ? "ok" : "bad",
              key: row.key,
              detail: "",
              why: "",
            })),
          ),
        );
      };

      // 等 DOM 稳定再画。页签在 hero 相位下整块不渲染，而 installSkipHero 要等会话列表
      // 就绪才跳得过去——早画一次会把一堆「断了」摆在人脸上，全是误报。
      window.setTimeout(draw, 1500);
    }

    /**
     * 进窗格模式。
     *
     * @param {any} ctx 客户端根上下文
     * @param {{ column?: string, viewIndex?: number, hideHeader?: boolean,
     *           openDetails?: boolean, sidebarShell?: boolean, selfCheck?: boolean }} mode 这一格的取值
     */
    function installPaneMode(ctx, mode) {
      // 自检**一个字都不裁**：它验的就是「界面还是不是原来那个形状」，裁过之后
      // 三列里有两列被 display: none 收掉，那几条会全报「断了」，全是自己造的误报。
      // 但仍要跳过 hero——页签在 hero 相位下整块不渲染。
      if (mode.selfCheck === true) {
        installSkipHero(ctx);
        installContractCheck(ctx);
        return;
      }

      const style = document.createElement("style");
      style.textContent = paneModeCss(mode);
      document.head.appendChild(style);

      reportSessionTitle(ctx);
      installSkipHero(ctx);
      // 跟随会话：会话列表格里点了别的会话，这一格跟着切。**每一种模式都挂**，
      // 包括会话列表格自己——它是写这个键的那一方，storage 事件不在自己的 window 上
      // 触发，挂了也不会自己跟自己打转。自检那一格在上面就返回了，它验的是「界面还是
      // 不是原来那个形状」，中途换会话只会把 DOM 搅乱
      followSessionSelection(ctx);

      // details 列出厂宽度是 0，不喊它开就是一条看不见的缝。但**不能在 apply 期直接调**：
      // LayoutController 的面板动作要等 AppFrame 挂载后才接线，早调会抛
      // 「layout: panel actions not wired (root entry not mounted)」，而这个抛错发生在
      // apply 期——整个 client 插件跟着不加载，那一格只剩一句 Failed to load plugins。
      if (mode.openDetails === true) {
        const openWhenWired = (/** @type {number} */ tries) => {
          try {
            ctx.layout.openDetails();
          } catch {
            if (tries < 40) window.setTimeout(() => openWhenWired(tries + 1), 150);
          }
        };
        openWhenWired(0);
      }
      if (mode.sidebarShell === true) {
        watchSidebarCollapse();
        // 工作台里的侧栏也走正常 footer（模式切换＋窗格菜单＋设置），跟普通侧栏对齐。
        // DSH 设置面板（viewport 固定弹层）在窄 iframe 里会被裁住——工作台里直接禁点设置，
        // 提示回主页面用（简单，不当 hack）。
        registerFooterBar(ctx);
        disableSettingsInPane();
        // 会话列表格是「跟随会话」的权威信号源：用户在这格点会话，cwd 报给外壳转播
        reportCurrentSession(ctx);
      }
      if (mode.viewIndex !== undefined) {
        selectViewByIndex(mode.viewIndex);
        // 视图选择按会话存，换会话会回落成对话——每次 current 变了都得重选一遍
        installViewFollow(ctx, mode.viewIndex);
      }
    }

    // 客户端 cordis 对未声明的服务是**抛错**、不是给 undefined，所以要碰的服务必须列全
    exports.inject = ["slots", "sessions", "layout"];

    /**
     * @param {any} ctx 客户端根上下文
     */
    exports.apply = (ctx) => {
      // 底栏的官方图标风样式，裸页面与工作台侧栏都用，无条件注入一次
      injectFooterBarStyle();

      const paneKind = new URLSearchParams(window.location.search).get("pane");
      if (paneKind === null) {
        registerFooterBar(ctx);
        // 普通界面把「第三方业务窗格」注册成 DSH 原生视图页签（挂在「对话/轨迹」旁）——
        // A 方案：服务页面一份、原生 tab 用 iframe 引同一份。见 registerNativeViews。
        registerNativeViews(ctx);
        return;
      }
      const paneMode = PANE_MODES[paneKind];
      if (paneMode !== undefined) installPaneMode(ctx, paneMode);
    };

    return module.exports;
  },
});
