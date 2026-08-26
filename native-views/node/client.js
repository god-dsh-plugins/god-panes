/**
 * god-pane-native-views 的客户端半：把一个整界面的 DSH 实例裁成「只显示某一块」。
 *
 * **本包的全部宿主依赖都在这个文件里**，下面那三张契约表就是清单。工作台本体
 * （god-dsh-plugin-base）一条都不吃——这正是两者分家的理由：DSH 前端改个类名该只打断这里，
 * 不该惊动那块画布，更不该惊动装了画布的所有人。
 *
 * ## v2：外壳也住在这个文件里
 *
 * `?pane=workbench` 是**工作台本体**，不是一种窗格：它接管宿主的 `conversation` 座
 * （single、session-maybe、`priority: -1`），整个中间列变成工作台的 stage——布局树、
 * 分割线、标签栏、「＋」弹窗、拖拽落定全在这里画，用的是宿主原装的 React 与
 * primitives。v1 那张门外的静态页 `shell.html` 已经退役（门外的页面永远拿不到宿主的
 * 平台模块），`/panes` 只剩一条 302 送到这里。
 *
 * 接管 `conversation` 而不是 `shell.overlay`：stage 的尺寸由 AppFrame 那条让步链求解器
 * 给，随侧栏折叠自动推挤，不用量任何坐标。代价是要守 slot-probe 记下的三条硬规则，
 * 其中最要命的一条见 `WORKBENCH_ROOT_STYLE` 那段注释。
 *
 * ## 格子里装什么：两种形态
 *
 * - **原生视图格**（对话 / 轨迹 / 输入框 / 工具详情 / 完整界面 / 契约自检）仍是
 *   `<iframe src="/?pane=<kind>">`——**这是 `conversation.view` 那个视图环逼的**：一个
 *   runtime 一次只渲染选中的那一个 view，想同屏并排看对话与轨迹，只能各给一份 runtime。
 *   每一格因此是同一个 DSH 进程的另一个前端连接，两格各看各的、互不干扰
 * - **组件形态格**（星轨 / 图这类第三方）由 `paneViews` 服务登记一个 React 组件，
 *   stage 直接渲染它，**零 iframe**——跟外壳同一棵树、同一批 primitives。
 *   静态页形态（Node 侧 `panes.register` 报的 `src`）仍然支持，用 iframe 装
 *
 * ## 跟随会话分两条链，别搞混
 *
 * - **原生格**（各自是一份完整 DSH 前端）靠 `storage` 事件跟随。宿主把「当前会话选择」
 *   整值 JSON 持久化在 `localStorage['dsh.sessions.current']`，同源 iframe 共享这把
 *   钥匙——原生侧栏里点一下会话，宿主写这个键，**别的**格子的 window 收到 `storage`
 *   事件，照着 `ctx.sessions.open` / `openSubagent` 跟过去。这条链不经过 stage
 * - **静态页形态的第三方窗格**不在 DSH runtime 里、没有 `ctx.sessions` 可用，走 stage
 *   转播：stage 自己就在 runtime 里，从 `useSessions` 读到 cwd，登记白名单后
 *   `postMessage` 一条 `panes:set-workspace` 给那些 iframe。
 *   **组件形态不走这条**——它的 cwd 是 props，直接就有
 *
 * 直接开 `/` 的人只多两件事：侧栏底部一个「窗格工作台」按钮（原地切到
 * `/?pane=workbench`；工作台里是同一枚钮，那边**改叫「标准界面」**、配一枚跟四宫格成对的
 * 「一整块」图标、切回 `/`），以及「对话 / 轨迹」旁边那排第三方业务页签。除此之外不受
 * 任何影响，没有 `?pane=` 参数就不裁任何东西。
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
    /** 往 stage 发消息用的 targetOrigin。stage 与各格同源，这里就是自己的 origin。 */
    const shellOrigin = window.origin;

    /**
     * 外壳登记完一格之后打的招呼：**「我认识你了，该报的再报一遍。」**
     *
     * 方向是外壳 → 格，收方是每一种窗格（原生格重报标题；静态页形态的第三方窗格可以
     * 完全忽略它，那不算失礼）。它存在的唯一理由是拆一场竞速，原委见 `reportSessionTitle`
     * 与 `greetFrame` 各自的注释。
     */
    const HELLO_TYPE = "panes:hello";

    /**
     * 问宿主要一个**可有可无**的平台模块。
     *
     * 模块表 `require` 对认不出的种子词是**抛错**，而 primitives 那一批是宿主 shell 共享
     * 进模块表的（`packages/client/web/src/platform.ts` 的 `PLATFORM_MODULES`）——共享清单
     * 是宿主版本的函数，不是我们能锁的。要不到就降级成自己画的朴素控件，别让整个 client
     * 插件炸在一句 require 上（那样整页只剩 "Failed to load plugins"）。
     *
     * @param {string} name 模块种子词
     * @returns {any} 拿到的模块；要不到是 null
     */
    function optionalModule(name) {
      try {
        return hostRequire(name) ?? null;
      } catch {
        return null;
      }
    }

    /**
     * 宿主原装的 UI 零件。**工作台的弹窗 / 按钮 / toast 用的就是它们**——同一批组件、
     * 同一套 `--dsw-alias-*` token，明暗主题切换整页一致，不必自己再对一遍色。
     *
     * 拿不到时各处有朴素兜底（见 `Fallback*`）。slot-probe 当年查启动图的动态包表、
     * 判定这个包「模块表 require 不到」——那份结论**是错的**，它查错了表；契约自检格里
     * 的「模块表探针」就是为了让这种误判当场现形。
     */
    const primitives = optionalModule("@deepseek-ai/dsh-client-ui-primitives") ?? {};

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
     * `applies` 指向 `DOM_APPLIES` 里的一条判据：**有些形状只在某种界面状态下才在场**，
     * 那时候「找不到」不是断了，是这条此刻不适用。见那张表。
     *
     * @type {{key: string, selector: string, purpose: string, applies?: string}[]}
     */
    const DOM_CONTRACT = [
      { key: "AppFrame", selector: 'div[class*="_frame"]', purpose: "三列 grid 的容器。裁剪从覆盖它的 grid-template 开始；工作台还往它身上挂井色底、并按它的 data-sidebar-collapsed / data-details-collapsed 判两列开合（前者只用来判探针适不适用，不改侧栏样式）" },
      { key: "中间列", selector: 'div[class*="_centerCol"]', purpose: "对话 / 轨迹 / 输入框三种窗格留的就是这一列" },
      { key: "详情列", selector: 'div[class*="_detailsCol"]', purpose: "「工具详情」窗格留这一列；工作台里它也是一张卡（开着才画边）" },
      { key: "侧栏列", selector: 'div[class*="_sidebarCol"]', purpose: "内容格要连它一起收掉（一格里只留一列）。**工作台不碰它的样式**——侧栏归宿主" },
      { key: "会话页头", selector: 'div[class*="_centerCol"] header[class*="_header"]', purpose: "内容格要收掉它（格子自己的标题栏已经写了类型）。注意是 header 标签不是 div" },
      { key: "视图页签", selector: 'div[class*="_tabs"] > button', purpose: "选对话 / 轨迹全靠点它——**断了是静默失效**，轨迹格会显示对话内容。只有 active 相位才渲染：hero 与 settling 下宿主把整个 <header> 连页签一起隐掉", applies: "activePhase" },
      { key: "列宽拖拽把手", selector: "div[data-side]", purpose: "窗格里要夺掉它的交互，格子宽度归外壳的分割线管。两条把手一起有无：侧栏那条只在侧栏展开时渲染、详情那条只在详情列打开时渲染，两列都收着就一枚都没有", applies: "anyColumnHandle" },
      { key: "侧栏那道缝", selector: '[data-side="sidebar"]', purpose: "工作台把自己那套分割线视觉画在它身上（宿主只给了一条 8px 的透明热区，没有任何视觉）。吃的是宿主一条未公开的 data 属性，得有探针。侧栏一收起宿主就整个不渲染它，所以只在展开时才验", applies: "sidebarOpen" },
      { key: "侧栏底部按钮排", selector: 'div[class*="_footerActions"]', purpose: "模式切换钮塞在这儿，且要把它从 row 覆盖成 column" },
      { key: "侧栏折叠标记", selector: '[class*="_collapsed"]', purpose: "侧栏收起成轨时模式切换钮要跟着收成纯图标，判据只能是这个类", applies: "sidebarClosed" },
      { key: "编辑器座", selector: "[data-composer-seat]", purpose: "内容格收掉它；输入框格把它拉伸成满格" },
      { key: "编辑器卡片", selector: "[data-composer-card]", purpose: "圆角 / 描边 / 投影都挂在它身上，贴边形态要压平这几样" },
      { key: "会话相位根", selector: "[data-phase]", purpose: "空白会话（hero）与有对话流（active）宿主画的是两套完全不同的东西，三种格的裁切各自要认出此刻是哪一相。取值 hero / active / settling，是宿主源码里手写的属性，跟 data-composer-seat 同一档可靠" },
      { key: "hero 编辑器栈", selector: '[data-composer-seat] [class*="_composerStack"]', purpose: "hero 相位下光晕 / 标题壳 / 工作区选择器行 / 输入卡全是它的直接孩子——三种格靠挑它的孩子决定各自留哪几样" },
      { key: "hero 选择器行", selector: '[class*="_heroWorkspaceRow"]', purpose: "空白会话发第一句之前要先选工作区（没选时输入卡是 inert 的）。输入框格留着它、轨迹格藏掉它。**只有 hero 相位才渲染**", applies: "heroPhase" },
      { key: "对话滚动容器", selector: "[data-conversation-scroll]", purpose: "输入框格靠它区分「视图区」与「编辑器座」两个孩子" },
      { key: "文本滚动区", selector: "[data-input-scroll]", purpose: "出厂 336px 天花板挂在它身上，顶满要解除" },
      { key: "文本高亮层", selector: "[data-input-backdrop]", purpose: "认出三层叠那一层容器，给它 flex 让内容长得起来" },
      { key: "视图区插槽", selector: "[data-slot]", purpose: "输入框格收掉的就是它。display: contents，自身 rect 恒为 0" },
      // **这条不给 applies**：AppFrame 无条件渲染 conversation 那个 renderSlot，而窗格
      // 模式收列用的是 display: none——被收掉的元素照样在 querySelectorAll 里。所以它没有
      // 「此刻不适用」的状态，找不到就是真断了
      { key: "中列锚点", selector: '[data-slot="conversation"]', purpose: "工作台的画布住 shell.overlay，靠量它**的父节点**（就是中列）来跟随三列求解。它自己 display: contents、rect 恒为 0，量它等于量了个寂寞" },
    ];

    /**
     * 宿主 shell 共享进模块表的那批平台模块（`packages/client/web/src/platform.ts` 的
     * `PLATFORM_MODULES`）。**这是 v2 全部设计的地基**：外壳搬进 runtime 图的就是它们
     * ——拿得到 primitives 才不用自己再画一套按钮与弹窗、再对一遍明暗主题。
     *
     * 所以契约自检要逐个 `hostRequire` 一遍、把拿到 / 拿不到摆出来。这条不是为了发现
     * 故障（要不到时各处有兜底），是为了**当场推翻或坐实一个传闻**：slot-probe 当年查
     * 启动图的动态包表，判定 primitives「模块表 require 不到」，那份结论把 v1 推去了
     * 门外静态页那条路。查错了表这种事，只有在真实 runtime 里逐个问一遍才说得清。
     */
    const PLATFORM_MODULES = [
      "react",
      "react/jsx-runtime",
      "react-dom",
      "react-dom/client",
      "@deepseek-ai/cordis",
      "@deepseek-ai/dsh-client-ui-slots",
      "@deepseek-ai/dsh-client-ui-primitives",
    ];

    /**
     * 清单按 key 索引。**下面的 CSS 与 JS 都从这里取选择器，不再各写各的字面量**——
     * 宿主改了某个类名时，只有这一处要跟着动。
     */
    const S = Object.fromEntries(DOM_CONTRACT.map((item) => [item.key, item.selector]));

    /**
     * 侧栏 / 详情列此刻是开着还是收着。判据是 AppFrame 往 `.frame` 上挂的那两个折叠标记
     * （`data-sidebar-collapsed` / `data-details-collapsed`）——**收起时才有这个属性**。
     *
     * 注意「收起」不只是人点的：视口窄于 `SIDEBAR_AUTO_COLLAPSE` 时宿主会**自动**把侧栏
     * 收成轨，而工作台里的每一格都是个不宽的 iframe——自检那一格默认就是两列全收着。
     *
     * @param {string} attribute 那两个标记之一
     * @returns {"open" | "closed" | "unknown"} 认不出 AppFrame 时是 unknown
     */
    function frameColumnState(attribute) {
      const frame = document.querySelector(S["AppFrame"]);
      if (frame === null || frame === undefined) return "unknown";
      return frame.hasAttribute?.(attribute) === true ? "closed" : "open";
    }

    /** 侧栏此刻开着没有 */
    const sidebarState = () => frameColumnState("data-sidebar-collapsed");
    /** 详情列此刻开着没有 */
    const detailsState = () => frameColumnState("data-details-collapsed");

    /**
     * 会话此刻在哪个相位，读的是契约表「会话相位根」那条。
     *
     * - `hero`——**空白会话**：宿主一句对话流都不画，改把光晕 + 「探索未至之境」标题壳 +
     *   工作区选择器行 + 输入卡一起塞进编辑器座里居中
     * - `active`——有对话流，页头与底部输入条各就各位
     * - `settling`——会话正在回放、还没定是上面哪一种。宿主自己给编辑器座
     *   `visibility: hidden`，免得先闪一版错的布局出来；我们不必管这一相
     *
     * @returns {string | null} 认不出那个根时是 null
     */
    function conversationPhase() {
      const root = document.querySelector(S["会话相位根"]);
      return root?.getAttribute?.("data-phase") ?? null;
    }

    /**
     * 「这一条此刻适不适用」的判据表，`DOM_CONTRACT` 的 `applies` 指向它。
     *
     * > **这张表是一次假警报换来的。** 侧栏那道缝那条早先只标了个 `stateful`（笼统的
     * > 「不在也别算断」），于是自检格里它永远显示「不在」——那一格是个窄 iframe、侧栏
     * > 自动收起、宿主根本不渲染那条把手。更糟的是反过来：**宿主真把它删了，这条也永远
     * > 红不起来**，探针等于没装。
     * >
     * > 改成按状态问一句：**侧栏展开着才验它，收起时判「不适用」**（灰、不计入红条）。
     * > 「侧栏折叠标记」那条正好是镜像，判据反过来。一个自检工具，宁可少报也不能瞎报——
     * > 报错了几次，人就不看它了。
     *
     * @type {Record<string, () => boolean>}
     */
    const DOM_APPLIES = {
      sidebarOpen: () => sidebarState() === "open",
      sidebarClosed: () => sidebarState() === "closed",
      // 两条列宽把手是**一起有无**的一族：侧栏那条只在侧栏展开时渲染，详情那条只在详情列
      // 打开时渲染。两列都收着的时候宿主一枚都不画——那正是窄 iframe 的默认样子
      anyColumnHandle: () => sidebarState() === "open" || detailsState() === "open",
      // hero 那套东西只有空白会话才在场：发出第一句、相位转 active 之后宿主整块不渲染。
      // 那时候「找不到」不是断了，是这条此刻不适用
      heroPhase: () => conversationPhase() === "hero",
      // 镜像的那一条，页签这类**页头里的东西**归它管。判据写 `=== "active"` 而不是
      // 「非 hero」：宿主那句 `hideChrome = blank && composerPhase === 'blank'`
      // （ui-conversation/skeleton/ConversationSession.tsx:77）在 hero **与 settling**
      // 下都成立，整个 <header> 连页签一起隐掉——「非 hero」会把 settling 那一小会儿
      // 算成该验，报一次转瞬即逝的红
      activePhase: () => conversationPhase() === "active",
    };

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
     * 窗格类型的取值表：stage 用 `/?pane=<kind>` 告诉那一格的实例「你只管显示什么」。
     *
     * 表里没有的取值（含 `full`）一律不裁——那一格就是完整界面。
     *
     * **`workbench` 刻意不在这张表里**：它不是一种窗格，是工作台本体（接管
     * `conversation` 座、画整个 stage），走 `apply` 里单独那条分支。混进这张表的话
     * `paneModeCss` 会去裁列、`installPaneMode` 会去挂跟随会话——都是反的。
     *
     * **`sidebar` 那一项在 v2 删了**：v1 的外壳是门外的静态页，左栏只能塞一个装着原生
     * 侧栏的 iframe，于是要一整套传声筒（折叠状态、模态铺满、当前会话上报）。v2 的
     * stage 就长在 AppFrame 的中间列里，左边**就是**原生侧栏本体——折叠、设置弹窗、
     * 会话列表全是宿主自己在画，那三条传声筒连同这个模式一起退役了。
     */
    /**
     * hero 相位（空白会话）那一刻的限定前缀。三种格各有一套 hero 规则，全挂在它下面。
     * 认的是契约表「会话相位根」那条属性的取值。
     */
    const HERO_PHASE = '[data-phase="hero"]';
    /**
     * 有对话流那一相。**收编辑器座只在这一相收**——hero 那会儿座里装的是整个 hero 画面，
     * 收了就是一格空白。`settling` 不写规则：宿主自己给座 `visibility: hidden`，随它。
     */
    const ACTIVE_PHASE = '[data-phase="active"]';

    const PANE_MODES = {
      // heroSeat 说的是「空白会话那一刻，编辑器座里留下什么」：
      // · all——整份 hero 原样（标题 + 选择器行 + 输入卡），对话格用
      // · chrome——只留装饰（光晕 + 标题壳），轨迹格用
      // 输入框格走 composerOnly 那条，它的 hero 规矩写在那一段里
      chat: { column: "center", viewIndex: 0, hideHeader: true, hideComposer: true, heroSeat: "all" },
      trajectory: { column: "center", viewIndex: 1, hideHeader: true, hideComposer: true, heroSeat: "chrome" },
      composer: { column: "center", hideHeader: true, composerOnly: true },
      details: { column: "details", openDetails: true },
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

    /**
     * 「标准界面」的 16×16 图标，跟 `ICON_PANES` **成对**：四宫格合成一整块，里面一条对话流。
     *
     * 宿主那 62 枚 `Icon*` 里没有贴切的——`IconFullscreenOutline16` 的两支箭头朝外，说的是
     * 「进全屏」，方向正好反了；`IconChevronLeftOutline14` 只是个光秃秃的「返回」，不说明
     * 回到哪儿；`IconQueueOutline14` / `IconChecklistOutline14` 那几枚是「列表」不是「界面」。
     * 自画这一枚用的是跟 `ICON_PANES` 完全一样的几何（同 viewBox、同 rx、同 1.2 描边、
     * 同 `currentColor`），为的是**两枚能对读**：收成 56px 轨只剩图标时，一眼看出「四格」
     * 与「一整块」是同一件事的两头。
     */
    const ICON_STANDARD = h(
      "svg",
      { viewBox: "0 0 16 16", width: 16, height: 16, fill: "none", "aria-hidden": "true" },
      h("rect", { x: 1.6, y: 1.6, width: 12.8, height: 12.8, rx: 1.2, stroke: "currentColor", strokeWidth: 1.2 }),
      h("path", {
        d: "M4.8 6.4h6.4M4.8 9.6h4",
        stroke: "currentColor",
        strokeWidth: 1.2,
        strokeLinecap: "round",
      }),
    );

    /** ＋ 的 16×16 图标，同款尺寸。 */
    const ICON_PLUS = h(
      "svg",
      { viewBox: "0 0 16 16", width: 16, height: 16, fill: "none", "aria-hidden": "true" },
      h("path", { d: "M8 3.2v9.6M3.2 8h9.6", stroke: "currentColor", strokeWidth: 1.4, strokeLinecap: "round" }),
    );

    /**
     * 拿宿主图标集里的一枚，渲染成 React 元素。
     *
     * `@deepseek-ai/dsh-client-ui-primitives` 把 `ic_ds_*` 那套图标整体再导出了一遍
     * （`icons/index.tsx` 里五十多个 `Icon*`），全是 `fill="currentColor"` 的线框 SVG、
     * 收 `{ size, className }` 两个 prop——正好对上工作台「图标随文字走」的用法。
     *
     * 名字认不出来（模块表里没有 primitives、或者字面量打错了）返回 `null`，兜底由调用点
     * 自己决定：**这个函数不替人做主**，标签那边要回退成问号图标，按钮那边要回退成内联
     * 字形，两种兜底不一样。
     *
     * @param {string} name primitives 里的导出名，形如 "IconPlusOutline16"
     * @param {number} size 边长（px）
     * @returns {any} 一个 React 元素；认不出来是 null
     */
    function hostIcon(name, size) {
      const Glyph = primitives[name];
      if (typeof Glyph !== "function") return null;
      return h(Glyph, { size });
    }

    /** 认不出的图标回退成它：一个圈加个问号，宿主图标集里现成的 */
    const FALLBACK_ICON = "IconQuestionOutline14";

    /** 连 primitives 都拿不到时，问号也得自己画一枚 */
    const ICON_UNKNOWN = h(
      "svg",
      { viewBox: "0 0 14 14", width: 14, height: 14, fill: "none", "aria-hidden": "true" },
      h("circle", { cx: 7, cy: 7, r: 6, stroke: "currentColor", strokeWidth: 1.2 }),
      h("path", {
        d: "M5.4 5.4a1.6 1.6 0 1 1 1.9 1.9v1",
        stroke: "currentColor",
        strokeWidth: 1.2,
        strokeLinecap: "round",
      }),
      h("path", { d: "M7.3 10.1v.01", stroke: "currentColor", strokeWidth: 1.4, strokeLinecap: "round" }),
    );

    /** 已经抱怨过的宿主图标名。渲染是每帧都跑的，同一个名字只 warn 一次 */
    const warnedIcons = new Set();

    /**
     * 把描述符里的 `icon` 收窄成「契约认的三种形状之一，或者 `null`」。
     *
     * 合并两份清单时用（`mergeKinds`）——那一步只搬运、不渲染，所以只判形状，认不出就交
     * `null` 给 `resolveIcon` 去兜底，不在这儿替它决定画什么。
     *
     * > **这个函数是一次实测事故换来的。** 老写法在 `mergeKinds` 里写的是
     * > `typeof kind.icon === "string" ? kind.icon : ""` ——`icon` 还只有「字符串」一种形状
     * > 时它没错；扩成三种之后，`{ host: "IconQueueOutline14" }` 被这一行当场扔成空串，
     * > 四枚原生窗格的标签图标于是**全变成兜底问号**。两头都是好的：Node 侧发出去的 JSON
     * > 里 `host` 好端端在，`resolveIcon` 单独调也解得出宿主组件——**坏在中间那段搬运**，
     * > 而当时的门禁正好一头一尾各验了一遍、没有一条穿过中间。
     * >
     * > 契约字段换形状时，**沿途每一段搬运都要跟着换**，光改两端不算改完。
     *
     * @param {unknown} icon 描述符里的那个字段
     * @returns {any} 三种形状之一；认不出来是 null
     */
    function normalizeIcon(icon) {
      if (typeof icon === "string") return icon.trim() === "" ? null : icon;
      if (typeof icon === "function") return icon;
      if (icon !== null && icon !== undefined && typeof icon === "object") {
        const host = /** @type {Record<string, unknown>} */ (icon).host;
        if (typeof host === "string" && host.trim() !== "") return { host };
        if (/** @type {Record<string, unknown>} */ (icon).$$typeof !== undefined) return icon;
      }
      return null;
    }

    /**
     * 把描述符里的 `icon` 变成一个能画出来的东西。**三种形状**：
     *
     * | 写法 | 谁能给 | 画成 |
     * |---|---|---|
     * | `{ host: "IconQueueOutline14" }` | 两种形态都能 | 宿主图标集里那枚线框 SVG |
     * | React 元素 / 组件 | **只有组件形态** | 原样渲染 |
     * | 字符串（emoji / 单字） | 两种形态都能 | 一段文本 |
     *
     * 第三种保留是为了**老描述符零改动照样能用**——第三方仓不该因为我们换了图标风格就
     * 必须同步发版。契约正本在 `docs/base/custom-pane.md` 与 `docs/base/pane-views.md`。
     *
     * `{ host }` 的名字认不出来时**回退成问号图标，并且只 warn 一次**：一个图标画不出来
     * 不该让那一格空着，可也不能一声不吭——名字打错是开发期错误，得让人看见。
     *
     * @param {unknown} icon 描述符里的那个字段
     * @param {number} size 边长（px）
     * @returns {any} 一个 React 节点（元素或字符串）
     */
    function resolveIcon(icon, size) {
      const px = typeof size === "number" ? size : 14;
      const fallback = () => hostIcon(FALLBACK_ICON, px) ?? ICON_UNKNOWN;
      if (typeof icon === "string") return icon.trim() === "" ? fallback() : icon;
      // 组件：当场实例化，把 size 递进去
      if (typeof icon === "function") return h(icon, { size: px });
      if (icon !== null && typeof icon === "object") {
        const host = /** @type {Record<string, unknown>} */ (icon).host;
        if (typeof host === "string" && host.trim() !== "") {
          const glyph = hostIcon(host, px);
          if (glyph !== null) return glyph;
          if (!warnedIcons.has(host)) {
            warnedIcons.add(host);
            console.warn(`[god-pane-native-views] 宿主图标集里没有「${host}」，这一处回退成问号`);
          }
          return fallback();
        }
        // React 元素（createElement 出来的东西带 $$typeof）：原样交出去
        if (/** @type {Record<string, unknown>} */ (icon).$$typeof !== undefined) return icon;
      }
      return fallback();
    }

    /**
     * 关掉标签那枚叉的**兜底**字形（宿主图标集拿不到时才用）。
     *
     * 刻意不是文本「×」：那个字符放大之后边缘发虚、上下对不齐基线，而这枚叉要长到 20px
     * 的按钮里去。两条线、stroke 1.5、`currentColor`，跟宿主线框图标一个气质。
     */
    const ICON_CLOSE = h(
      "svg",
      { viewBox: "0 0 16 16", width: 11, height: 11, fill: "none", "aria-hidden": "true" },
      h("path", { d: "M4 4l8 8M12 4l-8 8", stroke: "currentColor", strokeWidth: 1.5, strokeLinecap: "round" }),
    );

    /**
     * 侧栏那枚「＋」跟工作台画布之间的信号线。
     *
     * 两头是**两个座位上的两个组件**——钮在 `sidebar.footer.action`，画布在
     * `shell.overlay`——没有共同的 React 祖先，props 传不过去。走一个模块级的极简
     * emitter：同一份 bundle 里的两段代码，用不着 postMessage 绕出门再绕回来。
     *
     * **没有订阅者时 `emit` 什么都不发生，也不报错。** 那正是「布局算法还没拉到、画布
     * 还没挂上」那种半截状态：让人多点一下，比甩一句红字强。
     *
     * @returns {{ emit: (topic: string) => void, subscribe: (fn: (topic: string) => void) => () => void }} 信号线
     */
    function createBus() {
      const listeners = new Set();
      return {
        emit(topic) {
          // 回调里可能顺手退订，先拷一份快照再遍历
          // oxlint-disable-next-line unicorn/no-useless-spread -- 这份拷贝就是快照本身
          for (const fn of [...listeners]) fn(topic);
        },
        subscribe(fn) {
          listeners.add(fn);
          return () => listeners.delete(fn);
        },
      };
    }

    /** 工作台那条信号线，整份 bundle 一份 */
    const workbenchBus = createBus();
    /** 信号：请把「＋」那个选择弹窗打开 */
    const OPEN_PICKER = "open-picker";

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
.panes-add:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(255, 255, 255, 0.1)); }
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
`;
      document.head.appendChild(style);
    }

    /**
     * 除了收列，还按这一格的取值决定收掉界面里的哪几块。**hero（空白会话）那一相要单独
     * 判**：那时宿主画的是另一套东西，按「有对话流」的形状裁会把整格裁成黑的，见下面
     * `hideComposer` 与 `heroSeat` 两段注释。
     *
     * @param {{ column: string, hideHeader?: boolean, hideComposer?: boolean,
     *           heroSeat?: string, composerOnly?: boolean }} mode 这一格的取值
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
     那一格。收的是编辑器座整体（它 sticky 贴在滚动容器底部），留下的视图区自然铺满。

     **只在 active 相位收。** hero（空白会话）那一刻这个座里装的不是一条输入条，是宿主
     为空白会话设计的**整幅画面**——光晕、「探索未至之境」、工作区选择器行、输入卡，而
     对话流那边一个字都没有。照旧收掉的结果就是整格纯黑，那正是「点了新会话之后对话格
     一片黑」那次事故。`
      + (mode.heroSeat === "all"
        ? `

     所以对话格 hero 下**一样都不藏**：不管布局里有没有输入框格，点开新会话在对话格里
     一定能打字。发出第一句相位就转 active，座自动藏回去，什么都不用收尾。`
        : `

     轨迹格 hero 下只留装饰那两样，见下面那段。`)
      + `

     settling（会话回放中、相位还没定）不写规则：宿主自己给座 visibility: hidden，
     免得先闪一版错的布局，随它。 */
${ACTIVE_PHASE} ${S["编辑器座"]} { display: none !important; }`
    : ""
}
${
  mode.heroSeat === "chrome"
    ? `/* 轨迹格 · hero：留光晕与标题壳当装饰（一格空白总比一格纯黑说得清「这是新会话」），
     **不给工作区选择器行、也不给输入卡**——打字归对话格与输入框格，这一格再来一份就是
     同屏第三张输入卡。藏卡走「里面有卡的那个直接孩子」，它是个 display: contents 的
     [data-slot]，display: none 照样连子树一起收。 */
${HERO_PHASE} ${S["hero 选择器行"]},
${HERO_PHASE} ${S["hero 编辑器栈"]} > :has(${S["编辑器卡片"]}) { display: none !important; }`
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
${S["文本滚动区"]} :has(${S["文本高亮层"]}) { flex: 1 0 auto !important; }

/* ── 输入框格 · hero（空白会话）────────────────────────────────────────────
   hero 那一刻编辑器座里装的是整幅画面：光晕 + 「探索未至之境」标题壳 + 工作区选择器行 +
   输入卡，一起在列里居中。这一格只要「能打字」的那部分。

   **标题壳必须藏，不然输入卡的高度是 0。** HeroShell 的根写着 height: 100%，它跟卡片
   那条链（上面那句 *:has(卡片) 给的 flex: 1 1 0）同住一个 flex 列——一个人就把整列的高度
   吃光，卡片按 basis 0 分到的剩余空间正好是零。实测就是「输入框格里只剩标题居中 + 选择器
   行沉底，输入卡不见了」。

   **选择器行留着。** 空白会话发第一句之前要先选工作区，没选时输入卡是 inert 的——藏了这
   一行就等于把这一格锁死，人对着一个打不动的输入框找不到出路。

   标题壳的类名认不得（在 HeroShell 自己的模块里它就叫 .root，跟一堆别的 _root 撞），
   所以**反着选**：编辑器栈的直接孩子里，既不是选择器行、又不是任何 [data-slot]（输入卡
   与 input.dock 都住在 slot 出口里）、里面也没有输入卡的那些——剩下的正好是光晕与标题壳
   两个。

   .composerHero 那几样（align-self: center / width: min(…) / padding-bottom: 32px）不必
   另写一条压：它是卡片的祖先，上面 *:has(卡片) 那条的 align-self: stretch / width: 100% /
   padding: 0 全带 !important，压得过宿主那条不带 important 的单类名规则，跟先后顺序无关。 */
${HERO_PHASE} ${S["hero 编辑器栈"]} > :not(${S["hero 选择器行"]}):not(${S["视图区插槽"]}):not(:has(${S["编辑器卡片"]})) {
  display: none !important;
}`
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
     * 选中一次即收手。启动那一次用它就够；换会话之后的重选归 `installViewFollow`。
     *
     * @param {number} index 页签序号（0 = 对话、1 = 轨迹，按 view 的 order 排）
     */
    function selectViewByIndex(index) {
      const tick = () => {
        const tabs = [...document.querySelectorAll(S["视图页签"])];
        const target = tabs[index];
        if (target === undefined) return false;
        if (!target.className.includes("tabActive")) target.click();
        return true;
      };
      if (tick()) return;
      const observer = new MutationObserver(() => {
        if (tick()) observer.disconnect();
      });
      observer.observe(document.body, { subtree: true, childList: true });
    }

    /**
     * 让「视图类」窗格（对话 / 轨迹）**一直**停在自己那个页签上。
     *
     * 起因是一条实测 bug：从 A3 切到 A1 后轨迹格显示的是对话内容，切回 A3 又好了。
     * 视图选择是**按会话存的**——住在 ui-conversation 那个 session scope 的 chat store
     * 里，一个 `view` 字段。`installPaneMode` 里那一次 `selectViewByIndex` 只管住了启动
     * 时连上的那个会话，换到一个没选过轨迹的会话就回落成缺省的对话。
     *
     * **常驻盯 DOM，不订阅会话列表。** 判据只有一条：目标页签不是选中态就点一次。这样
     * 不必去猜「会话列表的 current 与 DOM 谁先变」——早先按 current 变化触发的写法就栽
     * 在这个时序上：current 先变、DOM 还是旧会话那份、目标页签此刻正是选中态，一看
     * 「已经选中了」就收手，等新会话渲染出来回落成对话时已经没人在盯了。会话怎么换的
     * 也不用管（本格 `installSkipHero` 开的、跟随 `storage` 事件切的、用户在别处点的）。
     *
     * **必须收 `attributes` / class**：换会话时页签按钮不增不减，变的只是谁挂着
     * `tabActive`，只盯 `childList` 那次回落根本通知不到。
     *
     * 常驻不会跟用户打架：`chat` / `trajectory` 两种格都是 `hideHeader: true`，页签栏
     * 整个被收掉了，那一格里根本没有可点的页签。所以这里不需要「盯一段时间就收手」那种
     * 窗口，也就没有「窗口内手点被抢回去」的代价。
     *
     * observer 走 `ctx.effect` 注册，插件卸载 / 热重载时跟着摘。
     *
     * @param {any} ctx 客户端根上下文
     * @param {number} index 页签序号（0 = 对话、1 = 轨迹）
     */
    function installViewFollow(ctx, index) {
      ctx.effect(() => {
        const observer = new MutationObserver(() => {
          const tabs = [...document.querySelectorAll(S["视图页签"])];
          const target = tabs[index];
          if (target === undefined) return;
          if (!target.className.includes("tabActive")) target.click();
        });
        // attributeFilter 只能在 attributes 为 true（或整个缺席）时出现，给了
        // attributes: false 浏览器当场抛 TypeError——而这发生在 apply 期，整个 client
        // 插件不加载，那一格只剩一句 "Failed to load plugins"。别把这两个拆开写
        observer.observe(document.body, {
          subtree: true,
          childList: true,
          attributes: true,
          attributeFilter: ["class"],
        });
        return () => observer.disconnect();
      }, "god-pane-native-views: 守住自己的视图页签");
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
     * 只注册「第三方业务窗格」（`group === "third"`）：files / git / 星轨 / 图 …
     * 这些是独立服务，天然适合当原生视图。`group === "native"` 的是 DSH 界面自己的
     * 裁切（composer / details / full / contract），不注册成业务 view——它们要么已是原生
     * 界面的一部分，要么只能在工作台里当裁切窗格。
     *
     * **优先组件形态。** 同一个 id 两边都登记时（第三方多半会两边都报，好让老外壳与独立
     * 打开也能用），这里渲染 `paneViews` 那个 React 组件、不套 iframe——同一棵树、同一批
     * primitives，省掉一份 runtime 的开销与一层边界。只有 `src` 的才 iframe。
     *
     * **晚到的也要出现。** 第三方的 client 半各自是一个 fiber，谁先谁后不定；`viewHub`
     * 一有动静就整批重建注册（先撤旧的再注册新的），不必刷新页面。重建时目标座位可能
     * 正好不在场（`conversation.view` 由 ConversationRoot 声明，锁死相位下不渲染），
     * 所以每一次 register 都各自 try——一个不成不该带倒其余几个。
     *
     * 视图 id 加 `god-pane:` 前缀（如 `god-pane:files`），跟 panes 窗格 id（`files`）区分、
     * 也不撞 DSH 自己的 `chat` / `trajectory`。页签顺序排「对话(0)/轨迹(1)」之后。
     *
     * @param {any} ctx 客户端根上下文
     */
    function registerNativeViews(ctx) {
      ctx.effect(() => {
        /** 静态页形态那半，`/panes/kinds` 拉回来之前是空的 */
        let srcKinds = [];
        /** 此刻挂着的那批注册的注销函数 */
        let offs = [];
        /** 此刻活着的静态页页签的 window，转播 `panes:set-workspace` 用 */
        const frames = new Set();
        /**
         * 普通界面这一侧的工作区转播器，**跟工作台那条是同一套**（`createWorkspaceSync`）：
         * 先 POST 登记白名单再广播，按 `sessionId + cwd` 去重。
         *
         * 收方只有静态页形态那些页签的 iframe；组件形态不收消息——它的 `cwd` 直接是 props。
         * 但**登记这一步两种形态都要**：组件的 Node 半照样吃 `root` 参数、照样查白名单。
         */
        const sync = createWorkspaceSync({ admit: admitRoot, targets: () => [...frames] });

        const rebuild = () => {
          for (const off of offs) off();
          offs = [];
          let order = 40; // 对话=0、轨迹=1，业务从 40 起排后面
          for (const entry of mergeKinds(srcKinds, viewHub.list())) {
            if (entry.group === "native") continue; // DSH 裁切界面，不做业务视图
            const label = entry.label;
            // 每一项的渲染组件闭包自己那份 entry——renderSlot 实例化的是这个组件，
            // 内容从闭包拿，不依赖 seat 传参
            const render =
              entry.component === null
                ? () =>
                    h(ViewFrame, {
                      src: entry.src,
                      title: label,
                      onWindow: (win) => {
                        if (win === null) return;
                        frames.add(win);
                        // 这一格建在信号之后，补发一次当前工作区
                        sync.refill(win);
                      },
                      onGone: (win) => frames.delete(win),
                    })
                : (props) => h(ViewPane, { entry, label, sync, standard: props });
            try {
              offs.push(
                ctx.slots.register(
                  { name: "conversation.view", id: `god-pane:${entry.id}`, order: order++, label: () => label },
                  render,
                ),
              );
            } catch {
              /* 座位此刻不在场（锁死相位），或者这个 id 已经被注册过——跳过这一项 */
            }
          }
        };

        const offHub = viewHub.subscribe(rebuild);
        fetch("/panes/kinds", { cache: "no-store" })
          .then((res) => res.json())
          .then((list) => {
            if (!Array.isArray(list)) return;
            srcKinds = list;
            rebuild();
          })
          .catch(() => {
            /* 清单拉不到：静态页形态的页签不出现，组件形态那半照常 */
          });
        rebuild();

        return () => {
          offHub();
          for (const off of offs) off();
          offs = [];
          frames.clear();
        };
      }, "god-pane-native-views: 第三方业务页签");
    }

    /**
     * 普通界面里一个**组件形态**业务页签。
     *
     * 它跟工作台格子的差别只有一处：那边的 `cwd` 由 stage 统一从 `useSessions` 读了再当
     * props 发下来，这边**每个页签自己读**——`conversation.view` 是 session 座，框架给的
     * 标准 props 里就有 `useSessions`，没有一个「stage」在中间。
     *
     * 选择器一律返回**字符串**，不返回对象：这类 hook 底下是 `useSyncExternalStore`，
     * 每次返回一个新对象会被判成「变了」，一路重渲染到死循环。
     *
     * cwd 变了要**登记白名单**：组件的 Node 半照样吃 `root` 参数、照样查那份集合。登记走
     * 跟工作台同一套 `createWorkspaceSync`（按 `sessionId + cwd` 去重——会话列表任何一点
     * 动静都会让这里重渲染）。
     *
     * @param {{ entry: object, label: string, sync: object, standard: any }} props
     */
    function ViewPane({ entry, label, sync, standard }) {
      const useSessions = standard?.useSessions;
      const cwd = typeof useSessions === "function" ? useSessions(selectCwd) : "";
      const sessionId = typeof useSessions === "function" ? useSessions(selectSessionId) : "";
      const sessionTitle = typeof useSessions === "function" ? useSessions(selectTitle) : "";
      React.useEffect(() => {
        sync.set(cwd === "" ? null : { sessionId, cwd, title: sessionTitle });
      }, [sync, sessionId, cwd, sessionTitle]);
      return h(entry.component, {
        // 标准 props 的 sessionId 是「这一格连着的会话」，跟快照里那个当前会话是同一个；
        // 快照取不到时（列表还没就绪）退回它
        sessionId: sessionId === "" ? (standard?.sessionId ?? null) : sessionId,
        cwd: cwd === "" ? null : cwd,
        title: label,
        // 视图环只渲染选中的那一个（`renderSlot(…, { only })`），渲染到了就是激活
        active: true,
        // 普通界面没有格子标题栏，报了也没地方显示——但仍然给一个函数：契约里它是可选的，
        // 而「可选」指的是「你可以不调」，不是「可能不存在」。消费方不必为这一处写分支
        onTitle: noopTitle,
      });
    }

    /** 普通界面没有格子标题栏，组件报的标题收下即丢。**恒是同一个函数引用** */
    function noopTitle() {}

    /**
     * 普通界面里一个**静态页形态**业务页签：一个 iframe，外加「我的 window 在这儿」。
     *
     * 报 window 是为了收 `panes:set-workspace`——那是静态页唯一能拿到「当前文件夹」的
     * 通道。工作台那边的 `PaneFrame` 还要排队加载（几格同时启动会把后端挤住），这里不必：
     * 视图环一次只渲染一个，天生就是一格。
     *
     * @param {{ src: string, title: string, onWindow: (win: any) => void,
     *           onGone: (win: any) => void }} props
     */
    function ViewFrame({ src, title, onWindow, onGone }) {
      const ref = React.useRef(null);
      React.useEffect(() => {
        const frame = ref.current;
        if (frame === null || frame === undefined) return;
        const announce = () => onWindow(frame.contentWindow ?? null);
        frame.addEventListener("load", announce);
        announce();
        return () => {
          frame.removeEventListener("load", announce);
          onGone(frame.contentWindow ?? null);
        };
        // 只跑一次：src 换了等于换了窗格，那是另一条注册、另一个组件
        // oxlint-disable-next-line react-hooks/exhaustive-deps -- 见上，这条 effect 就是「挂载那一次」
      }, []);
      return h("iframe", { ref, src, title, style: { width: "100%", height: "100%", border: "0" } });
    }

    /**
     * 普通界面 ↔ 工作台的模式切换：原地把当前页换成另一个。
     *
     * 这是「模式切换」而不是「打开工作台」——人不离开当前窗口、当前页就是那份现场，
     * 切过去之后从工作台侧再切回来。会话在服务端、不随页面走，原地切换没有丢现场的问题。
     *
     * v2 之后两侧都是**顶层页面**（工作台是同一页的 `?pane=workbench`，不再是一层外壳
     * 套 iframe），所以不必再区分 `window.top` 与 `window.location`——按钮只在这两种页面
     * 上出现，裁出来的那几种内容格根本不渲染侧栏。
     */
    function toggleMode() {
      const inWorkbench = new URLSearchParams(window.location.search).get("pane") === "workbench";
      window.location.href = inWorkbench ? "/" : WORKBENCH_URL;
    }

    /** 这枚钮在两种模式下的名字。按钮文字、注册的 `label`、门禁引的都是这两句 */
    const MODE_LABEL_WORKBENCH = "窗格工作台";
    const MODE_LABEL_STANDARD = "标准界面";

    /**
     * 模式切换按钮：胶囊形（像官方「标准模式 / 设置」），展开时带文字、收起成 56px 轨
     * 时只剩 16×16 图标。
     *
     * **名字跟着模式走。** 两页挂的是同一枚钮，可它在两页上说的不是同一句话：工作台页上
     * 它干的事是切回 `/`，还写着「窗格工作台」就成了指着自己已经在的地方——用户当场看出来
     * 的正是这一处。所以工作台页写「标准界面」、配那枚跟四宫格成对的「一整块」图标。
     *
     * 判据是 props 里的 `inWorkbench`（注册那一刻按 `paneKind` 定好塞进来的），**不是现读
     * `location`**：这枚组件要能被门禁当纯函数直接调，读全局地址就得为它造一个假 window，
     * 而「这一页是哪种模式」在 `apply` 里早就判过一次了，没有第二个说法。
     *
     * @param {{ wide?: boolean, inWorkbench?: boolean }} props
     */
    function PanesModeToggle({ wide, inWorkbench }) {
      const back = inWorkbench === true;
      const icon = back ? ICON_STANDARD : ICON_PANES;
      const label = back ? MODE_LABEL_STANDARD : MODE_LABEL_WORKBENCH;
      return h(
        "button",
        {
          type: "button",
          className: wide === true ? "panes-mode" : "panes-mode panes-mode-icon",
          title: back ? "切回标准界面" : "切换到窗格工作台",
          onClick: toggleMode,
        },
        wide === true ? [icon, h("span", { className: "panes-mode-label" }, label)] : icon,
      );
    }

    /**
     * 侧栏底栏那枚「＋ 打开其他服务」。**全页只此一枚，且只在工作台页有。**
     *
     * 早先它在每个格子标签栏的右端、外加空态右上角一枚——格子一多，同一枚按钮就在屏幕上
     * 出现四五次，而它们做的是同一件事。收进侧栏底栏之后：位置固定（人不用找）、跟「窗格
     * 工作台」那枚同一排（语义也是一类）、格子的标签栏干净了。
     *
     * 按下只发一条信号（`workbenchBus`），弹窗仍归画布画——它才知道有哪些窗格、选完往哪儿
     * 放。普通界面不注册这一枚：那边没有画布收信号，摆一枚点不动的钮是骗人。
     *
     * @param {{ wide?: boolean }} props 侧栏给的：展开是全宽行，收起成轨是圆形图标钮
     * @returns {any} 一枚按钮
     */
    function PanesPickerButton({ wide }) {
      const attrs = {
        type: "button",
        className: wide === true ? "panes-add panes-add-wide" : "panes-add",
        title: "打开其他服务",
        "aria-haspopup": "dialog",
        onClick: () => workbenchBus.emit(OPEN_PICKER),
      };
      // 宿主图标集里那枚加号；拿不到 primitives 时退回自己那份同尺寸的内联字形
      const plus = hostIcon("IconPlusOutline16", 16) ?? ICON_PLUS;
      return wide === true
        ? h("button", attrs, plus, h("span", { className: "panes-add-label" }, "打开其他服务"))
        : h("button", attrs, plus);
    }

    /**
     * 往侧栏底部塞入口：模式切换恒有，「＋」只有工作台页才给。
     *
     * 两种页面挂的是同一枚模式切换钮，去哪一页由 `toggleMode` 按 `?pane=` 现判；**名字与
     * 图标则在注册这一刻就定死**（`inWorkbench` 塞进 props），见 `PanesModeToggle`。
     *
     * **普通界面不给「＋」**：那里的入口是「对话 / 轨迹」旁边那排第三方业务页签
     * （`registerNativeViews` 注册的），点页签就切，比先开弹窗再选一次少一步；而且那一页
     * 根本没有画布来接这条信号。
     *
     * 一个参数管两件事，因为它们本来就是同一条判据：这一页是不是工作台。
     *
     * @param {any} ctx 客户端根上下文
     * @param {boolean} inWorkbench 这一页是不是工作台（决定钮叫什么、以及给不给「＋」）
     */
    function registerFooterBar(ctx, inWorkbench) {
      // footer 那条座的语义是「Settings 旁边」，容器天生 flex-direction: row。翻成竖排
      // 跟设置对齐；侧栏折叠成 56px 轨时居中成一列，跟顶部那排 36×36 控制钮一致。
      const style = document.createElement("style");
      style.textContent = `
${S["侧栏底部按钮排"]} {
  flex-direction: column !important;
  align-items: stretch !important;
  gap: 2px;
}
/* 侧栏收起成 56px 轨（SidebarRoot 挂上 _collapsed）时：居中、12px 垂直节奏 */
${S["侧栏折叠标记"]} ${S["侧栏底部按钮排"]} {
  align-items: center !important;
  gap: 12px !important;
}
`;
      document.head.appendChild(style);

      ctx.slots.inject("sidebar.footer.action", () => {
        const off = [
          ctx.slots.register(
            {
              name: "sidebar.footer.action",
              id: "panes-mode",
              order: 5,
              // label 是无障碍名、也是侧栏收成轨时的名字：跟按钮上那行字必须是同一句
              label: () => (inWorkbench === true ? MODE_LABEL_STANDARD : MODE_LABEL_WORKBENCH),
            },
            (props) => h(PanesModeToggle, { ...props, inWorkbench: inWorkbench === true }),
          ),
        ];
        // order 4：排在模式切换之前。「先挑要开什么，再决定去哪一页」是自然的读法
        if (inWorkbench === true) {
          off.push(
            ctx.slots.register(
              { name: "sidebar.footer.action", id: "panes-open-kinds", order: 4, label: () => "打开其他服务" },
              PanesPickerButton,
            ),
          );
        }
        return off;
      });
    }

    /**
     * 把当前会话的显示标题报给外壳页面，让格子的标题栏有东西显示——页头收掉之后
     * 那一格自己看不出在哪个会话里。
     *
     * `displayTitle` 始终有值——没有持久标题时它回退到 cwd 的 basename，再不行是会话 id。
     *
     * > **首发跟外壳登记这一格是一场竞速**，所以还收一条 `panes:hello` 重报。实测首屏
     * > 副标题空着：这一格的 `load` 事件在 529ms 触发（外壳就是在那里把 `contentWindow`
     * > 记进 `framesRef` 的），而这里的首发 531ms 到达——两件事都是任务队列里的任务，
     * > 谁先谁后看运气。消息先到 = 外壳还不认识这个窗口，静默丢弃；而标题此后不再变化，
     * > 那一格就永远空着，直到人手动切一次会话。
     * >
     * > 两个方向都可能漏，所以两条路各留一条活口：**hello 要是先于本插件挂上监听而丢掉，
     * > 下面这次首发仍会发出去**（那时外壳早已登记完）；**首发要是先于外壳登记而丢掉，
     * > hello 会把它补回来**。两条至少活一条，副标题就不会空着。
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
      // 监听要**挂在首发之前**：外壳可能在我们装好之前就打过招呼了，那一条已经没救；
      // 但反过来「挂晚了又恰好错过一条」这种自找的漏，一行顺序就能免掉
      ctx.effect(() => {
        const onHello = (event) => {
          if (event.origin !== shellOrigin) return;
          const data = event.data;
          if (data === null || typeof data !== "object") return;
          if (data.type !== HELLO_TYPE) return;
          // 清掉去重记忆，逼 push 真的再发一次——外壳要的就是「该报的再报一遍」
          last = null;
          push();
        };
        window.addEventListener("message", onHello);
        return () => window.removeEventListener("message", onHello);
      }, "god-pane-native-views: 收外壳的招呼，重报标题");
      ctx.effect(() => ctx.sessions.list.subscribe(push), "god-pane-native-views: 报告会话标题");
      push();
    }

    /**
     * 从会话列表快照里挑出「当前工作区」：`{ sessionId, cwd, title }`。
     *
     * v1 里这段住在会话列表格、结果 `postMessage` 给门外的外壳；v2 的 stage 自己就在
     * runtime 里，直接从 `useSessions` 读同一份快照，中间那条消息链整条退役。
     *
     * 当前会话是 subagent 时 sessionId 换成它的**父会话**、cwd 取父会话的：子代理会话
     * 继承父会话的工作目录（同文件夹），而「用户心智中的当前会话」是父会话，文件服务
     * 该跟着父会话的文件夹走。title 仍用子会话的显示名（人看到的是那一个）。
     *
     * cwd 取不到就回 null——没有文件夹的信号没有意义，宁可让第三方窗格停在默认根。
     *
     * @param {any} snapshot `ctx.sessions.list.getSnapshot()` 那份
     * @returns {{ sessionId: string, cwd: string, title: string } | null} 当前工作区
     */
    function pickWorkspace(snapshot) {
      if (snapshot === null || typeof snapshot !== "object") return null;
      const current = snapshot.current;
      if (current === null || current === undefined) return null;
      const byId = snapshot.byId ?? {};
      const entry = byId[current];
      if (entry === undefined || entry === null) return null;
      let sessionId = current;
      let cwd = entry.cwd;
      if (entry.origin === "subagent" && entry.parentId !== undefined) {
        const parent = byId[entry.parentId];
        if (parent !== undefined && parent !== null && typeof parent.cwd === "string") {
          sessionId = entry.parentId;
          cwd = parent.cwd;
        }
      }
      if (typeof cwd !== "string" || cwd === "") return null;
      return { sessionId, cwd, title: entry.displayTitle ?? entry.title ?? "" };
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
     * 这一格启动时落到哪个会话上。**第一判据是「跟住旁边几格」**，挑会话只是兜底。
     *
     * （名字是历史的：它最早只干一件事——跳过 hero。见下面那条判据的改写。）
     *
     * 每一格是独立实例、各自做各自的启动选择，不拽一把就各连各的：宿主的启动选择只会连
     * **空白**会话（`connectWorkspace` 复用或新建 blank），于是新开的一格默认落在一个跟
     * 谁都不相干的空会话上。
     *
     * **持久化里那个 id 只要在列表里，就开它——空白与否不论。**
     * `localStorage['dsh.sessions.current']` 躺着的就是此刻整个工作台公认的「当前会话」
     * （跟随会话那条链读写的也是它）；这一格照着开，才能跟旁边几格连在同一个会话上。
     * 已经就是它了就不动——那是白重放一次视图。
     *
     * 只有那份持久化**不可用**（没有、认不出、id 不在自己的列表里）时，才轮到
     * 「当前是非空会话就认了，否则挑最近一个非空会话」那条兜底。
     *
     * > **判据里原本还有一条「持久化指着空白会话就当不可用」，现在删了。** 那是 hero 相位
     * > 还没法用的年代定的规矩（原话「认它就等于没跳过 hero」）——那时空白会话在窗格里
     * > 就是一格纯黑或一格压坏的输入卡，宁可跳开。**现在三种格在 hero 相位各有自己的画法**
     * > （对话格整幅 hero 原样、能打字，见 `paneModeCss` 里那几段），跳过 hero 不再值钱，
     * > 而**跟随一致性值钱**：用户新建了一个空白会话、再按「＋」加一格，那一格该跟其余
     * > 几格一样落在这个新会话上；照老判据它会自作主张去开「最近那个非空会话」，一格显示
     * > 的是另一个会话——人没做过任何选择，界面却自己分了岔。
     *
     * > **这一格自己开，不能让位给宿主。** 老写法在这儿直接 `settled = true` 就返回了，
     * > 注释写的是「让位给宿主恢复」——可宿主的启动选择只会连**空白**会话，从不恢复
     * > 持久化里的那一个（同一段上面已经写明）。于是刷新 `/?pane=workbench` 之后对话格
     * > 一片空白：顶层页标题跟上了会话名，那一格的 iframe 却还停在 hero、标题还是
     * > 「DeepSeek Harness」，等多久都不变，人只能去左栏点一下别的会话把它拽回来。
     * > 当前已经就是那个会话时不重复 open——那是白重放一次视图。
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
        // 在列表里就认——**不问它空不空白**。空白会话也是用户此刻正待着的那个会话
        if (persisted !== null && snap.byId[persisted] !== undefined) {
          settled = true;
          if (snap.current !== persisted) ctx.sessions.open(persisted);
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
     * @returns {{dom: object[], vars: object[], api: object[], modules: object[], tabs: string[]}} 检查结果
     */
    function runContractCheck(ctx) {
      // 模块表探针：逐个问宿主要一遍那七个平台种子词。**每个各自 try**——模块表对认不出
      // 的名字是抛错，一个不在场不该把后面几个一起带没。这一节回答的是「外壳进 runtime
      // 这条路此刻还成不成立」：primitives 那一条要是红的，工作台的弹窗与按钮就退回
      // 自己画的朴素版本，而那正是 v1 当年被误判逼走的岔路。
      const modules = PLATFORM_MODULES.map((name) => {
        try {
          const value = hostRequire(name);
          return { key: name, ok: value !== undefined && value !== null, detail: describeModule(value) };
        } catch (error) {
          return { key: name, ok: false, detail: error instanceof Error ? error.message : String(error) };
        }
      });
      const dom = DOM_CONTRACT.map((item) => {
        const count = document.querySelectorAll(item.selector).length;
        // 带 applies 的先问一句「此刻适不适用」：侧栏收起时宿主根本不渲染那条拖拽把手，
        // 报红是自己造的误报（见 DOM_APPLIES 那段）
        const applies = item.applies === undefined || DOM_APPLIES[item.applies]?.() === true;
        return { key: item.key, selector: item.selector, purpose: item.purpose, count,
                 ok: count > 0, applies };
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

      return { dom, vars, api, modules, tabs };
    }

    /**
     * 一个模块拿到手之后长什么样——列几个导出名就够认出「是不是那个包」。
     *
     * @param {unknown} value 模块表给回来的东西
     * @returns {string} 一行摘要
     */
    function describeModule(value) {
      if (value === null || value === undefined) return "（空）";
      if (typeof value !== "object" && typeof value !== "function") return typeof value;
      const names = Object.keys(value);
      if (names.length === 0) return "（没有具名导出）";
      return `${names.length} 项：${names.slice(0, 6).join(" / ")}${names.length > 6 ? " …" : ""}`;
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
/* 「不适用」是灰的、不是黄的：黄会被当成「有点问题」，而这条此刻根本没在验什么 */
.panes-contract .skip { color: #7f7f7f; }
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
          // 此刻不适用的不算断——不是「宽容」，是这条现在根本没在验什么
          ...result.dom.filter((r) => !r.ok && r.applies),
          ...result.vars.filter((r) => !r.ok),
          ...result.api.filter((r) => !r.ok),
        ].length;

        const title = document.createElement("h2");
        title.textContent = broken === 0 ? "契约自检：全部对上" : `契约自检：${broken} 条对不上`;
        title.className = broken === 0 ? "ok" : "bad";

        const note = document.createElement("p");
        note.textContent =
          "这一格吃了宿主界面哪些形状，就在这里逐条验一遍。升级 DSH 之后开一格看看——" +
          "红的那几条说明宿主改了对应的东西，去 client.js 的 DOM_CONTRACT 改选择器。" +
          "灰的「不适用」是当前界面状态下本就不在场（比如侧栏收起时那条拖拽把手），不算问题；" +
          "把侧栏展开再点一次「重新检查」，那几条才真的验得到。";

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
              state: row.ok ? "在" : row.applies ? "断了" : "不适用",
              tone: row.ok ? "ok" : row.applies ? "bad" : "skip",
              key: row.key,
              detail: `${row.selector}  ×${row.count}`,
              why: row.ok || row.applies ? row.purpose : `${row.purpose}（当前界面状态下本就不在场，这条没在验什么）`,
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
          ...section(
            "模块表（平台种子词）",
            result.modules.map((row) => ({
              state: row.ok ? "拿到" : "拿不到",
              tone: row.ok ? "ok" : "bad",
              key: row.key,
              detail: row.detail,
              why:
                row.key === "@deepseek-ai/dsh-client-ui-primitives"
                  ? "工作台的弹窗 / 按钮 / toast 用的就是它——拿不到就退回自己画的朴素版本"
                  : "",
            })),
          ),
        );
      };

      drawWhenReady(draw);
    }

    /**
     * 等界面真的长出来再画头一遍自检报告。
     *
     * **判据是「视图页签出现了没有」，不是一个定死的秒数。** 早先这里写的是
     * `setTimeout(draw, 1500)`，实测首帧稳定画出「1 条对不上」——那 1.5 秒早于
     * `installSkipHero` 跳过 hero：hero 相位下页签整块不渲染，于是「视图页签」那条当场
     * 报断，点一下「重新检查」或刷新就全绿。**一个升级后用来发现界面变了的工具，自己
     * 先给了个假警报**，那是最糟的一种坏法——人会开始不信这张表。
     *
     * 定时器改不好这件事：`installSkipHero` 要等会话列表就绪才跳得过去，而那中间可能隔着
     * 一次冷启动、一次列表拉取；调大秒数只是把假警报的概率往下压，压不到零。盯 DOM 才是
     * 判据本身——页签一出现就画。
     *
     * 8 秒兜底照画：一个有内容的会话都没有时（全新实例）页签永远不会出现，那时该让人看见
     * 报告并自己判断，而不是对着空白等下去。
     *
     * @param {() => void} draw 画报告
     */
    function drawWhenReady(draw) {
      const ready = () => document.querySelectorAll(S["视图页签"]).length > 0;
      if (ready()) {
        draw();
        return;
      }
      let done = false;
      // 两个都用 let 后赋值：兜底定时器在测试替身里是**同步**跑掉的，写成 const 的话
      // finish 会在 TDZ 里读到它们，当场 ReferenceError
      let observer = null;
      let timer = null;
      const finish = () => {
        if (done) return;
        done = true;
        if (observer !== null) observer.disconnect();
        if (timer !== null) window.clearTimeout(timer);
        draw();
      };
      observer = new MutationObserver(() => {
        if (ready()) finish();
      });
      // 页签是整块子树被插进来的，childList 就够；不必收 attributes
      observer.observe(document.body, { subtree: true, childList: true });
      timer = window.setTimeout(finish, 8000);
    }

    // ══ 工作台（?pane=workbench）═══════════════════════════════════════════════

    /**
     * 组件形态窗格清单的镜子，**整份 bundle 一份**。
     *
     * 做成模块级而不是当参数传：`ctx.slots.register` 收的是一个组件，框架自己决定什么时候
     * 实例化它、传什么 props，没有让我们塞额外参数的口子；而 stage 与「对话 / 轨迹」旁那排
     * 页签读的本来就该是同一份清单。
     */
    const viewHub = createViewHub();

    /** 工作台那个窗格模式的取值。**不在 `PANE_MODES` 里**，理由见那张表的注释 */
    const WORKBENCH_KIND = "workbench";
    /** 工作台的地址。`/panes` 302 过来的落点，模式切换钮去的也是这儿 */
    const WORKBENCH_URL = `/?pane=${WORKBENCH_KIND}`;

    /**
     * 布局存档的钥匙。
     *
     * **换成 v2 是刻意的。** 树的形状跟 v1 一样，但 v1 的存档里可能躺着 `sidebar` 那种
     * v2 已经删掉的窗格；沿用同一把钥匙的话，升级后第一眼看到的是一格「窗格不在了」的
     * 占位——不如干净地从默认布局起步。旧存档留在 localStorage 里，不删也不读。
     */
    const LAYOUT_KEY = "god-dsh-panes:layout:v2";
    /**
     * 卡片之间那道**沟**的宽度（px）。**CSS 与布局计算共读这一个值**，别在样式里再写一遍。
     *
     * 工作台照 VS Code 1.9x 的圆角布局：窗口底是更暗的一层，上面浮着一张张卡，卡与卡之间
     * 留一道沟露出底色，四周也留同样的边距。这个数同时是三样东西——两格之间空多少、分割线
     * 热区多宽、舞台离窗口边多远——**它们本来就该是同一个数**，分开写第一次改就会走样。
     *
     * > **这是一次「贴紧」的回退。** 上一版让两格边对边贴住、热区骑在交界上，那是照
     * > 「一整块画布切开几片」的想法做的。用户看了 VS Code 新版的圆角布局之后拍板换成卡片
     * > ——两种都成立，只是取的观感不同：贴紧强调「同一块地方」，卡片强调「各是一件东西」。
     * > 这一段现在是**反复迭代的对象**，改这里，别在各处 CSS 里散着调。
     */
    const GAP = 8;
    /** 落点判定：离边多近算「往这边分割」，中间区域算「加为标签」 */
    const EDGE = 0.25;
    /**
     * 拖标签的最小位移（px）。没走够这么远就当一次**普通点击**，不进拖拽态。
     *
     * 老写法在 mousedown 那一刻就进拖拽态、第一个 mousemove 就出幽灵——手一抖就在拖，
     * 而「点一下切到这个标签」是这排东西最常用的操作。6px 是各家编辑器的老数字：小到
     * 感觉不出延迟，大到能把手抖挡在外面。
     */
    const DRAG_THRESHOLD = 6;
    /**
     * 格子标签栏高度（px）。
     *
     * 32 是照 VS Code 那排页签定的：标签本体 26px（`margin: 3px 2px`）加上下各 3px 的
     * 呼吸。再矮标签就贴住内容了，再高整块横条会开始抢眼——而它只是个索引。
     */
    const HEADER_H = 32;
    /** 布局算法模块的地址。它住 panes 包，跟本包只有 HTTP 相遇 */
    const LAYOUT_MODULE_URL = "/panes/layout.js";

    /**
     * 「撑满不撑破」那一套。两个用户：`conversation` 座里那个**空占位**，与 overlay
     * 容器里装 stage 的那层。**这一段是 slot-probe 用一次渲染器卡死换来的**，逐条都不能
     * 少（原文见 god-slot-probe 的「占 single 座的三条硬规则」）：
     *
     * - `width/height: 100%` + `box-sizing: border-box`：**撑满，但不撑破**
     * - `min-width/min-height: 0`：flex/grid 子项的默认 `min-*: auto` 会让内容顶出容器
     * - `contain: layout paint`：**这条是保命的那条**。AppFrame 是一条让步链求解器，按
     *   占用者的尺寸解列宽；内容尺寸能反过来影响列宽时求解会震荡到**渲染进程卡死**——
     *   页面完全无响应，只能刷新
     *
     * 占位那一份**绝不 absolute / fixed 铺满**：那样它就脱离了让步链。真正画东西的那块
     * 画布现在住 `shell.overlay`、是绝对定位的，但它在 overlay 层里、整层
     * `position: absolute; inset: 0`，本来就不参与列宽求解——见 `WORKBENCH_OVERLAY_STYLE`。
     */
    const WORKBENCH_ROOT_STYLE = {
      width: "100%",
      height: "100%",
      boxSizing: "border-box",
      minWidth: 0,
      minHeight: 0,
      contain: "layout paint",
      overflow: "hidden",
      position: "relative",
    };

    /**
     * overlay 容器的固定那半边样式（位置与尺寸每次量出来现拼）。
     *
     * 它是 `shell.overlay` 那一层里的一块绝对定位区域，量着中列的矩形走。`pointer-events`
     * 显式写 `auto`：宿主那层是 `pointer-events: none`、靠 `.overlayLayer > *` 把直接子节点
     * 打开，而我们隔着一个 `[data-slot]` 锚点——这个属性是继承的，此刻拿得到，但明写一遍
     * 不吃亏。
     */
    const WORKBENCH_OVERLAY_STYLE = {
      position: "absolute",
      boxSizing: "border-box",
      minWidth: 0,
      minHeight: 0,
      contain: "layout paint",
      overflow: "hidden",
      pointerEvents: "auto",
    };

    /** 还没量出中列矩形时的样子：0×0、看不见，但仍在文档里（要拿它的 offsetParent 量） */
    const WORKBENCH_OVERLAY_HIDDEN = {
      ...WORKBENCH_OVERLAY_STYLE,
      left: 0,
      top: 0,
      width: 0,
      height: 0,
    };

    /**
     * 组件形态窗格清单的**镜子**。
     *
     * 为什么要这么一层：`paneViews` 服务由 panes 的 client 半提供，而它可能压根不在场
     * （没装、版本旧、attach 顺序在后）。stage 与视图页签那两处都要读这份清单，不能各自
     * 去处理「服务在不在」；镜子把它抹平成「一份可能为空的清单 + 一个订阅口」，谁读都不炸。
     *
     * 服务到场时 `attach` 接上（并把服务自己的变更转发出来），服务走了就退回空清单。
     *
     * @returns {{ attach: (service: any) => () => void, list: () => object[],
     *             subscribe: (fn: () => void) => () => void }} 镜子
     */
    function createViewHub() {
      const listeners = new Set();
      let service = null;
      let offService = null;
      const emit = () => {
        // 回调里可能顺手退订，先拷一份快照再遍历
        // oxlint-disable-next-line unicorn/no-useless-spread -- 这份拷贝就是快照本身
        for (const fn of [...listeners]) fn();
      };
      const detach = () => {
        if (offService !== null) offService();
        offService = null;
        service = null;
        emit();
      };
      return {
        attach(next) {
          if (offService !== null) offService();
          service = next ?? null;
          offService =
            service !== null && typeof service.subscribe === "function" ? service.subscribe(emit) : null;
          emit();
          return detach;
        },
        list() {
          if (service === null) return [];
          try {
            const list = service.list();
            return Array.isArray(list) ? list : [];
          } catch {
            // 服务面漂移了（跨包手抄，本来就会漂）——当成空清单，不该把整个 stage 带崩
            return [];
          }
        },
        subscribe(fn) {
          listeners.add(fn);
          return () => {
            listeners.delete(fn);
          };
        },
      };
    }

    /**
     * 把两种形态的窗格清单合成一份，**同 id 时组件形态赢**。
     *
     * 第三方多半两边都登记（Node 半报 `src` 让老外壳与独立打开也能用，client 半报
     * `component` 给 v2）。合并时组件那份盖掉 `src` 那份的渲染方式，但**位置留在原处**
     * ——Map 对已有键的 set 不改插入序，菜单里的顺序因此不会因为一个插件晚注册就跳动。
     *
     * 形状不对的一律跳过而不是抛错：这份清单来自 HTTP 与跨包服务两个方向，一条坏数据
     * 不该让整个工作台空白。
     *
     * @param {unknown} srcKinds `/panes/kinds` 那份（静态页形态）
     * @param {object[]} views `paneViews.list()` 那份（组件形态）
     * **`icon` 原样搬运、不收窄成字符串**（三种形状见 `normalizeIcon`）——那一行曾经把
     * `{ host }` 扔成空串，四枚原生窗格的图标全成了兜底问号。
     *
     * @returns {{id: string, label: string, icon: any, description: string,
     *            group: string, src: string | null, component: Function | null}[]} 合并后的清单
     */
    function mergeKinds(srcKinds, views) {
      const merged = new Map();
      for (const kind of Array.isArray(srcKinds) ? srcKinds : []) {
        if (kind === null || typeof kind !== "object") continue;
        if (typeof kind.id !== "string" || kind.id === "") continue;
        if (typeof kind.src !== "string" || kind.src === "") continue;
        merged.set(kind.id, {
          id: kind.id,
          label: typeof kind.label === "string" && kind.label !== "" ? kind.label : kind.id,
          // 三种形状照原样搬过去，认不出的交 null——**别在这儿把对象扔成空串**，
          // 那正是四枚原生窗格图标全变问号那次事故
          icon: normalizeIcon(kind.icon),
          description: typeof kind.description === "string" ? kind.description : "",
          group: kind.group === "native" ? "native" : "third",
          src: kind.src,
          component: null,
        });
      }
      for (const view of Array.isArray(views) ? views : []) {
        if (view === null || typeof view !== "object") continue;
        if (typeof view.id !== "string" || view.id === "") continue;
        if (typeof view.component !== "function") continue;
        const before = merged.get(view.id) ?? null;
        merged.set(view.id, {
          id: view.id,
          label: typeof view.label === "string" && view.label !== "" ? view.label : (before?.label ?? view.id),
          // 「有效才覆盖」：组件那份给了认得出的图标才盖掉 Node 侧那条，
          // 没给（或给了坏形状）就留着原来那个
          icon: normalizeIcon(view.icon) ?? before?.icon ?? null,
          description:
            typeof view.description === "string" ? view.description : (before?.description ?? ""),
          group: view.group === "native" ? "native" : "third",
          // src 留着不删：它此刻用不上，但记着「这个窗格也有独立页面」这件事没有坏处
          src: before?.src ?? null,
          component: view.component,
        });
      }
      return [...merged.values()];
    }

    /**
     * 当前工作区的转播器——**只喂静态页形态的第三方窗格**。
     *
     * 组件形态不走这条：它的 `cwd` 是 props，stage 一 setState 就到位。而静态页在 iframe
     * 里、不在 runtime 里，只能收 `postMessage`；它拿 cwd 去请求自己的服务端路由，那边
     * 要查白名单，所以**先 POST 登记再广播**——登记是异步的、不等回执，请求侧还有
     * realpath 与白名单两道兜底。
     *
     * 去重按 `sessionId + cwd`：会话列表任何一点动静都会让 stage 重渲染（标题变了、某个
     * 会话在跑、子代理目录刷新…），不挡一下就是十几秒 POST 二十几次。
     *
     * @param {{ admit: (cwd: string) => void, targets: () => any[] }} options
     *   `admit` 登记白名单，`targets` 给出此刻该收广播的那些 window
     * @returns {{ set: (workspace: object | null) => boolean,
     *             refill: (win: any) => boolean, current: () => object | null }} 转播器
     */
    /**
     * 把一个 cwd 登记进服务端白名单。
     *
     * 静态页形态的窗格拿 cwd 去请求自己的服务端路由，那边要查这份集合（`roots.ts` 的
     * 威胁模型：**合法读根是服务端状态，不是请求自证**）；组件形态同理——它的 Node 半
     * 也吃 `root` 参数。所以谁把 cwd 交出去，谁就得先登记。
     *
     * 不等回执、失败也不吭声：请求侧还有 realpath 与白名单两道兜底，广播不该被这一趟
     * HTTP 卡住。
     *
     * `window.fetch` 优先于裸 `fetch`：浏览器里两者是同一个东西，而门禁的假 window 只
     * 塞得进前者——这条是**唯一**能让测试看见「到底登记了没有」的缝。
     *
     * @param {string} root 要登记的目录
     */
    function admitRoot(root) {
      const send = typeof window.fetch === "function" ? window.fetch.bind(window) : fetch;
      send("/panes/workspaces", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ root }),
      }).catch(() => {
        /* 登记失败不阻塞广播——请求侧还有 realpath 与白名单两道兜底 */
      });
    }

    /**
     * 跟刚登记好的那一格打个招呼：**「我认识你了，该报的再报一遍。」**
     *
     * > **它拆的是一场竞速。** 外壳是在 iframe 的 `load` 事件里把 `contentWindow` 记进
     * > `framesRef` 的，而那一格的插件一装好就会自报一次标题——两件事都是任务队列里的
     * > 任务，谁先谁后看运气。实测 `load` 在 529ms、标题消息 531ms 到达，就差这 2ms；
     * > 反过来的那一次，消息先到，外壳还不认识这个窗口，静默丢弃，而标题此后不再变化，
     * > 那一格的副标题就**永远空着**，直到人手动切一次会话。
     * >
     * > 招呼要在 `refill` **之后**发：先把这一格该知道的（cwd）给足，再让它开口重报。
     *
     * 跟 `refill` 一样，收不收得到都不追问：静态页形态的第三方窗格完全可以忽略这一条，
     * 它们的标题本来就是自己写的。
     *
     * @param {any} win 那一格 iframe 的 contentWindow
     */
    function greetFrame(win) {
      if (win === null || win === undefined) return;
      win.postMessage({ type: HELLO_TYPE }, shellOrigin);
    }

    function createWorkspaceSync(options) {
      let last = null;
      const post = (win, workspace) => {
        if (win === null || win === undefined) return;
        win.postMessage({ type: "panes:set-workspace", ...workspace }, shellOrigin);
      };
      return {
        set(workspace) {
          if (workspace === null || workspace === undefined) return false;
          if (last !== null && last.cwd === workspace.cwd && last.sessionId === workspace.sessionId) {
            return false;
          }
          last = workspace;
          options.admit(workspace.cwd);
          for (const win of options.targets()) post(win, workspace);
          return true;
        },
        /**
         * 某一格刚 load 完，补发一次。补的是「格子建在信号之后」的时序——那一格错过了
         * 广播，而静态页的脚本先于 `load` 事件注册好监听，此刻补发一定收得到。
         *
         * **`greetFrame` 是同一种思路的反方向**：这一条补的是外壳早已知道、而那一格还没
         * 听到的东西（cwd）；那一条讨的是那一格早已知道、而外壳当时还没登记好收不下的
         * 东西（标题）。两条都挂在 `onWindow` 上，一前一后。
         */
        refill(win) {
          if (last === null) return false;
          post(win, last);
          return true;
        },
        current() {
          return last;
        },
      };
    }

    /**
     * 每一格标题栏右侧显示的那句话。
     *
     * 两条来源汇到这一个地方：
     *
     * - **原生格**（iframe）`postMessage` 一条 `panes:session-title`——那一格的页头被裁掉了，
     *   不报一句就看不出它连在哪个会话上
     * - **组件形态格**调 props 里的 `onTitle(text)`——图窗格报当前打开的图名、星轨报当前
     *   仓名这类。不调就空着，跟原生格没报过是同一个待遇
     *
     * `sink(tabId)` **同一个 tabId 恒返回同一个函数**：组件把 `onTitle` 写进 `useEffect`
     * 的依赖表是天经地义的，每渲染一次换一个新函数会让人家反复重跑副作用。
     *
     * @param {() => void} onChange 有变动时叫一声（stage 拿它触发重渲染）
     * @returns {{ sink: (tabId: string) => (text: unknown) => void,
     *             set: (tabId: string, text: unknown) => void,
     *             get: (tabId: string) => string, drop: (tabId: string) => void }} 标题板
     */
    function createTitleBoard(onChange) {
      const titles = new Map();
      const sinks = new Map();
      const write = (tabId, text) => {
        const next = typeof text === "string" ? text : "";
        if (titles.get(tabId) === next) return; // 没变就别惊动整棵树
        titles.set(tabId, next);
        onChange();
      };
      return {
        sink(tabId) {
          let fn = sinks.get(tabId);
          if (fn === undefined) {
            fn = (text) => write(tabId, text);
            sinks.set(tabId, fn);
          }
          return fn;
        },
        set: write,
        get(tabId) {
          return titles.get(tabId) ?? "";
        },
        drop(tabId) {
          titles.delete(tabId);
          sinks.delete(tabId);
        },
      };
    }

    /**
     * 按一棵布局树算出每个格子与每条分割线的矩形。
     *
     * 纯函数、不碰 DOM。跟 `layout.js` 里那些改树的算法分工明确：那边管树的形状，这边
     * 只把形状翻译成坐标。
     *
     * @param {any} node 当前节点
     * @param {{x: number, y: number, w: number, h: number}} rect 它占的矩形
     * @param {object[]} panes 收集叶子（out 参数）
     * @param {object[]} dividers 收集分割线（out 参数）
     */
    function computeLayout(node, rect, panes, dividers) {
      if (node.type === "leaf") {
        panes.push({ node, rect });
        return;
      }
      const horizontal = node.dir === "row";
      // **span 扣掉 GAP**：两格各是一张卡，中间留一道沟露出井色，分割线元素整条落在沟里。
      // （上一版是两格贴紧、热区骑在交界上；改成卡片是用户照 VS Code 圆角布局拍的板，
      // 见 GAP 那段。两种几何的差别就在这一行扣不扣。）
      const span = (horizontal ? rect.w : rect.h) - GAP;
      const first = Math.max(0, span * node.ratio);
      const second = Math.max(0, span - first);
      // own = 这个 split 自己占的矩形，分割线拖拽要用它换算比例
      if (horizontal) {
        computeLayout(node.a, { x: rect.x, y: rect.y, w: first, h: rect.h }, panes, dividers);
        dividers.push({ node, dir: "row", own: rect, rect: { x: rect.x + first, y: rect.y, w: GAP, h: rect.h } });
        computeLayout(node.b, { x: rect.x + first + GAP, y: rect.y, w: second, h: rect.h }, panes, dividers);
      } else {
        computeLayout(node.a, { x: rect.x, y: rect.y, w: rect.w, h: first }, panes, dividers);
        dividers.push({ node, dir: "col", own: rect, rect: { x: rect.x, y: rect.y + first, w: rect.w, h: GAP } });
        computeLayout(node.b, { x: rect.x, y: rect.y + first + GAP, w: rect.w, h: second }, panes, dividers);
      }
    }

    /**
     * 算出格子内容层该摆的位置：整格减掉那 1px 卡边与标签栏。
     *
     * **边框那 1px 要算回去**：格子是一张有边的卡（`.pw-pane` 的 `border` + `box-sizing:
     * border-box`），而内容层的孩子是按 stage 坐标**绝对定位**的、跟卡片那个 div 各画各的
     * ——不减掉边框就会盖住它，表现是卡的四条边被内容压掉一像素。
     *
     * @param {{x: number, y: number, w: number, h: number}} box 整格的矩形
     * @returns {{left: number, top: number, width: number, height: number}} 内容区
     */
    function bodyRect(box) {
      const top = HEADER_H + 1;
      return {
        left: box.x + 1,
        top: box.y + top,
        width: Math.max(0, box.w - 2),
        height: Math.max(0, box.h - top - 1),
      };
    }

    /**
     * 给内容层的孩子排一个**只增不动**的顺序。
     *
     * 这是整个 stage 最容易被写坏的一条：React 按 key 复用节点，但 key 的**顺序**变了它
     * 会 `insertBefore` 把 DOM 节点搬位置——而**搬动一个 iframe 的 DOM 位置等于让它整个
     * 重新加载**（HTML 规范如此，同一个父节点内移动也算）。页面里的滚动位置、没提交的
     * 输入、展开的树全没了。
     *
     * 所以内容层的孩子按「第一次见到的先后」排，跟布局树里的位置无关：新标签追加在末尾，
     * 关掉的标签就地删除——两种改动都不会让还活着的节点换位置。格子的框、标签栏、分割线
     * 不受这条约束（里面没有 iframe），它们照着布局树的顺序画。
     *
     * @param {string[]} previous 上一轮的顺序
     * @param {string[]} liveIds 此刻活着的标签 id（布局树里的顺序，只用来定新来者的先后）
     * @returns {string[]} 新的顺序
     */
    function orderTabs(previous, liveIds) {
      const live = new Set(liveIds);
      const next = previous.filter((id) => live.has(id));
      const seen = new Set(next);
      for (const id of liveIds) {
        if (seen.has(id)) continue;
        seen.add(id);
        next.push(id);
      }
      return next;
    }

    /**
     * 收集一棵布局树里的全部标签 id，按树序。
     *
     * @param {any} node 当前节点
     * @param {string[]} out 收集用（out 参数）
     */
    function collectTabs(node, out) {
      if (node.type === "leaf") {
        for (const tab of node.tabs) out.push(tab.id);
        return;
      }
      collectTabs(node.a, out);
      collectTabs(node.b, out);
    }

    /**
     * 拉布局算法模块。
     *
     * 它住 panes 包的 `panes/layout.js`、由 `/panes/layout.js` 发出来，本包动态 `import`
     * 它——**两包之间只有 HTTP 相遇**，跟 `/panes/kinds`、`/panes/workspaces` 是同一条
     * 边界。为什么不把算法抄进这个文件：那是唯一一段「错了会静默把用户布局搞坏」的代码
     * （拆分与拖拽的 bug 不报错、不白屏，只是格子多一个或少一个），抄两份就等于两个
     * SSOT，而它的单元测试（11 条）挂在 panes 那一侧。
     *
     * `window.__godPanesLayout` 是给门禁用的注入口：模块表条目跑在 `new Function` 里，
     * 那儿 `import("/panes/layout.js")` 解析不了一个 HTTP 路径。
     *
     * @returns {Promise<any>} 模块的命名空间
     */
    function loadLayoutModule() {
      const injected = window.__godPanesLayout;
      if (injected !== undefined && injected !== null) return Promise.resolve(injected);
      return import(LAYOUT_MODULE_URL);
    }

    /**
     * iframe 串行加载。
     *
     * 几格同时启动会把后端挤住——实测三格并发时会话历史直接报 `signal timed out`。排队
     * 一个个来，靠 `load` 事件推进、8 秒兜底：一个迟迟不 load 的窗格不该堵死整条队。
     */
    let loadChain = Promise.resolve();

    /**
     * @param {any} frame iframe 元素
     * @param {string} src 地址
     * @param {() => void} onLoaded 这一格 load 完（或超时收手）时叫一声
     */
    function queueFrameLoad(frame, src, onLoaded) {
      loadChain = loadChain.then(
        () =>
          new Promise((resolve) => {
            let settled = false;
            const finish = () => {
              if (settled) return;
              settled = true;
              frame.removeEventListener("load", finish);
              onLoaded();
              window.setTimeout(resolve, 200);
            };
            frame.addEventListener("load", finish);
            frame.src = src;
            window.setTimeout(finish, 8000);
          }),
      );
    }

    /**
     * 工作台自己那套样式：一层 `--pw-*` token，外加一副类 VS Code 的皮。
     *
     * **普通界面一根毛都不动。** 这个函数只有 `installWorkbench` 调，而它只在
     * `?pane=workbench` 那条分支上跑——包括下面那条吃宿主 `[data-side="sidebar"]` 的
     * 规则，裸页面上永远不会注入。
     *
     * 值一律映射宿主的 `--dsw-alias-*`（工作台跟宿主长在同一棵树上，用一份 token 才能
     * 保证明暗主题切换时整页一致），每个都带兜底色，万一 token 集合改名不至于整块透明。
     * 中间隔一层自己的 `--pw-*` 是为了**改一处就改全部**：VS Code 那种「整片同一个底、
     * 只用一根 1px 线分开」的观感靠的是同一个颜色被反复用到，散在二十几处字面量里对不齐。
     *
     * > **`--dsw-alias-brand-primary` 一处都不许再用。** 暗色主题下它是 `#f9fafb` 纯白
     * > ——拿它画分割线与落点提示，一拖拽整条缝就白得刺眼，那正是这次返工的起点。宿主
     * > 自己页签下划线用的是 `state-business-primary`（`#679efe` 那个蓝），我们跟它同源。
     * > 落点提示则连蓝都不该用：VS Code 的 `dropBackground` 是中性灰半透明，强调色会让
     * > 「往这儿放」看起来像「这一格被选中了」。
     */
    function injectWorkbenchStyle() {
      const style = document.createElement("style");
      style.textContent = `
/* ── 一层自己的 token ──────────────────────────────────────────────────────
   落在 .pw-stage 与宿主的 .frame 上（后者一挂，侧栏卡、详情卡、那两条拖拽把手就全都继承
   得到），外加两处飞在外面的浮层：兜底弹窗、以及会被宿主 Modal 传送到 body 的 KindPicker
   清单。一个选择器列表一份声明，不抄第二遍。

   ┌── 旋钮 ─────────────────────────────────────────────────────────────────┐
   │ 下面这四个是**反复迭代的对象，改这里**，别在各处规则里散着调：            │
   │   --pw-radius  卡片圆角                                                  │
   │   --pw-gap     卡与卡之间那道沟、以及舞台离窗口边的距离（= JS 的 GAP）    │
   │   --pw-line    卡边的颜色                                                │
   │   --pw-well    窗口底 / 沟里露出来的那层井色，比卡片暗一档                │
   │ --pw-gap 的值是从 JS 的 GAP 插进来的：**布局计算与 CSS 只能有一个源**，   │
   │ 两处各写一个数，第一次改就走样（分割线画在这儿、格子算在那儿）。          │
   └─────────────────────────────────────────────────────────────────────────┘ */
.pw-stage,
.pw-pick,
.pw-fallback-modal,
[data-side="sidebar"],
${S["AppFrame"]} {
  --pw-radius: 8px;
  --pw-gap: ${GAP}px;
  --pw-bg: var(--dsw-alias-bg-base, #151517);
  --pw-line: var(--dsw-alias-border-l1, rgba(255, 255, 255, 0.06));
  /* 宿主没有比 bg-base 更暗的 token，自己调一档：暗色主题下更黑，亮色主题下自动成浅灰沟 */
  --pw-well: color-mix(in srgb, var(--dsw-alias-bg-base, #151517) 92%, black);
  --pw-accent: var(--dsw-alias-state-business-primary, #679efe);
  --pw-text: var(--dsw-alias-label-primary, #f9fafb);
  --pw-text-dim: var(--dsw-alias-label-tertiary, #adb2b8);
  --pw-tab-hover: var(--dsw-alias-interactive-bg-hover, rgba(255, 255, 255, 0.08));
  --pw-tab-active: var(--dsw-alias-interactive-bg-active, rgba(255, 255, 255, 0.14));
  --pw-drop: color-mix(in srgb, var(--dsw-alias-label-primary, #f9fafb) 12%, transparent);
  --pw-float-bg: var(--dsw-alias-bg-layer-2, #2c2c2e);
  --pw-float-line: var(--dsw-alias-border-l2, rgba(255, 255, 255, 0.12));
  --pw-mask: var(--dsw-alias-bg-mask-1, rgba(0, 0, 0, 0.4));
}
/* 舞台自己不是卡：它是几张卡之间那片井。底色写成 --pw-well 而不是留透明——万一
   .frame 那条规则被宿主改名打断，至少我们自己这块地方还是对的 */
.pw-stage { position: absolute; inset: 0; overflow: hidden; background: var(--pw-well); }
.pw-note {
  position: absolute; inset: 0; display: flex; align-items: center; justify-content: center;
  padding: 24px; text-align: center; font-size: 13px; color: var(--pw-text-dim);
}
/* 空态：一句话 + 一颗按钮，居中。「＋」本体在侧栏底栏，这颗只是就近再给一条路 */
.pw-empty {
  position: absolute; inset: 0; display: flex; flex-direction: column;
  align-items: center; justify-content: center; gap: 12px; padding: 24px;
  text-align: center;
}
.pw-empty-text { font-size: 13px; color: var(--pw-text-dim); }
.pw-empty-btn { flex: none; }
/* 格子 = **一张卡**：圆角 + 1px 浅边，浮在井上。box-sizing 必须写：矩形是 JS 算好后
   inline 塞进来的，content-box 会让每张卡实际宽出 2px、沟被吃掉两像素 */
.pw-pane {
  position: absolute; box-sizing: border-box;
  display: flex; flex-direction: column; overflow: hidden;
  background: var(--pw-bg);
  border: 1px solid var(--pw-line);
  border-radius: var(--pw-radius);
}
/* 标签栏跟内容同一个底、**没有底线**——它在卡里面，卡的圆角靠 overflow: hidden 裁出来。
   横条要是比内容亮一档，一张卡里就又多了一道分界，那是双重框 */
.pw-head {
  flex: none; height: ${HEADER_H}px; display: flex; align-items: stretch;
  background: var(--pw-bg);
}
.pw-tabs { flex: 1; min-width: 0; display: flex; align-items: center; overflow: hidden; }
/* 标签之间**没有竖线**：靠圆角浅块区分选中，靠间距区分彼此 */
.pw-tab {
  display: flex; align-items: center; gap: 6px; max-width: 260px; height: 26px;
  margin: 3px 2px; padding: 0 8px; border-radius: 6px;
  cursor: grab; user-select: none; font-size: 13px; color: var(--pw-text-dim);
}
.pw-tab:hover { background: var(--pw-tab-hover); }
.pw-tab:active { cursor: grabbing; }
/* 选中 = 圆角浅块，**不画下划线** */
.pw-tab.is-active { color: var(--pw-text); background: var(--pw-tab-active); }
/* 图标定宽 16、内容居中：宿主那批线框字形是 12~20 各种边长，不框一下一排标签的文字
   起点会参差。颜色一个字不写——currentColor 跟着 .pw-tab 的文字走，不激活时灰、激活时亮 */
.pw-tab-icon {
  flex: none; width: 16px; height: 16px; display: grid; place-items: center;
  font-size: 13px; line-height: 1;
}
.pw-tab-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
/* 副标题：这一格连在哪个会话上。以前这句话挤在标签栏右端一处、几个标签共用一份，
   看不出说的是谁；现在每个标签各带各的 */
.pw-tab-sub {
  flex: none; max-width: 120px; overflow: hidden; text-overflow: ellipsis;
  white-space: nowrap; font-size: 11px; color: var(--pw-text-dim);
}
/* 叉：**只在悬停这枚标签时出现**（选中不出——选中的那一格正是人在看的，一枚常驻的叉
   杵在旁边只会让人担心手滑）。位置一直占着、切的是 opacity 不是 display：用 display 的话
   标签宽度会在鼠标进出时跳一下，一排标签跟着抖 */
.pw-tab-close {
  width: 20px; height: 20px; display: grid; place-items: center; flex: none;
  padding: 0; cursor: pointer; opacity: 0; line-height: 0;
  color: inherit; background: transparent; border: none; border-radius: 4px;
}
.pw-tab:hover .pw-tab-close { opacity: 0.7; }
.pw-tab-close:hover { opacity: 1; background: var(--pw-tab-hover); }
/* 内容层：全部 iframe 与组件容器的**唯一**父节点。谁都不换父、key 只增不动——
   搬动一个 iframe 的 DOM 位置等于让它整个重新加载，见 orderTabs 那段注释 */
.pw-layer { position: absolute; inset: 0; pointer-events: none; }
/* 底部两角也要跟着卡片圆一下。内容层的孩子**不是卡片的后代**（它们都挂在 .pw-layer 下、
   按 stage 坐标绝对定位），所以卡片那句 overflow: hidden 裁不到它们——不圆的话 iframe
   的方角会从卡的圆角里探出两个小尖。减 1px 是因为内容层是从边框**内侧**起算的 */
.pw-cell {
  position: absolute; overflow: hidden; pointer-events: auto;
  border-radius: 0 0 calc(var(--pw-radius) - 1px) calc(var(--pw-radius) - 1px);
}
.pw-cell > iframe { position: absolute; inset: 0; width: 100%; height: 100%; border: 0; }
.pw-cell > .pw-mount { position: absolute; inset: 0; overflow: auto; }
.pw-missing {
  position: absolute; inset: 0; display: flex; align-items: center; justify-content: center;
  padding: 16px; text-align: center; font-size: 12px;
  color: var(--pw-text-dim); background: var(--pw-bg);
}
/* 拖拽时盖住内容层，否则指针事件被 iframe 吞掉、拖到一半就断线 */
.pw-shield { position: absolute; inset: 0; z-index: 5; }
/* ── 分割线 ────────────────────────────────────────────────────────────────
   元素整条**落在沟里**（宽度就是 GAP，由 computeLayout 算好塞进来），自己透明。
   **平时一根线都不画**：沟本身就是分隔，再描一道就是把「留白分隔」跟「画线分隔」两套
   手法叠在一起。只有鼠标停在这条沟上（延迟 300ms）或者正在拖，才在沟里居中亮 2px 强调色。 */
.pw-divider { position: absolute; z-index: 6; background: transparent; }
.pw-divider.is-row { cursor: col-resize; }
.pw-divider.is-col { cursor: row-resize; }
.pw-divider::before {
  content: ""; position: absolute; background: transparent;
  transition: background-color 90ms linear;
}
.pw-divider.is-row::before { top: 0; bottom: 0; left: 50%; width: 2px; transform: translateX(-50%); }
.pw-divider.is-col::before { left: 0; right: 0; top: 50%; height: 2px; transform: translateY(-50%); }
/* 300ms 延迟：鼠标从格子这头划到那头会扫过好几道沟，不压一下就一路闪蓝。
   延迟只加在 hover 这一侧——移开时立刻退回去，那是「我没在这儿」的即时反馈 */
.pw-divider:hover::before { background: var(--pw-accent); transition-delay: 300ms; }
/* 拖动中常亮，且没有那 300ms——手已经按下去了，还等就是迟钝 */
.pw-divider.is-dragging::before { background: var(--pw-accent); transition-delay: 0ms; }
/* ── 宿主那三列也进卡片布局 ────────────────────────────────────────────────
   **只在工作台页注入**（injectWorkbenchStyle 只有 installWorkbench 调），普通界面零影响。
   一律用 [class*="…"] 认 CSS module 的语义类名、**不碰哈希本体**——那半截每次构建都变。
   特异度 (0,1,1) 压得过宿主自己那条 (0,1,0)，不必写 !important。 */
${S["AppFrame"]} { background: var(--pw-well); }
/* **左侧栏一个字都不碰**：用户拍板「保持左侧栏不变」。曾经把它也做成卡（外边距、圆角、
   整圈边、换掉宿主那条 border-right），实物看下来不要——它是宿主自己的东西，贴边、自带
   边线、收轨那一套都归宿主管。舞台左沿因此让满 GAP（见 stageInsets），不再跟它分半。
   侧栏自己有背景色，.frame 换井色影响不到它。 */
/* 详情列成卡。左边只让 GAP/2——另一半由舞台让，中间那 8px 正好是宿主那条详情拖拽把手
   （margin-left: -4px 骑在列边界上），于是「舞台 | 把手 | 详情卡」三段严丝合缝 */
${S["AppFrame"]} > ${S["详情列"]} {
  box-sizing: border-box;
  margin: ${GAP}px ${GAP}px ${GAP}px ${GAP / 2}px;
  height: calc(100% - ${GAP * 2}px);
  border: 1px solid var(--pw-line);
  border-radius: var(--pw-radius);
}
/* 关着的时候列宽是 0，但**边框不会跟着变 0**：box-sizing: border-box 下宽度被钳到边框那
   两像素，屏幕右边会多出一条竖线。所以关着就整个不画 */
${S["AppFrame"]}[data-details-collapsed] > ${S["详情列"]} {
  margin: 0; height: 100%; border: 0; border-radius: 0;
}
/* ── 侧栏那条把手上的拖拽提示 ──────────────────────────────────────────────
   宿主 AppFrame 在侧栏边上渲染着一条**没有任何视觉**的 8px 拖拽热区
   （div[data-side="sidebar"]，行内 left = 侧栏宽 px，加 margin-left: -4px，
   拖动中带 data-dragging="true"）。侧栏本身归宿主（贴边、自带 border-right），舞台从它
   右边让满 GAP 起画——**这条把手因此左半压在侧栏那根边线上、右半在沟里，我们不管它的
   位置，只给它一个「能拖」的提示**。

   **只认 data-side 属性、不碰哈希类名**：那个类名每次构建都变。

   视觉跟格与格之间那道沟一样：平时什么都不画，hover 延迟 300ms 或正在拖时，在把手正中
   （也就是侧栏那根边线的位置）亮 2px。 */
[data-side="sidebar"]::before {
  content: ""; position: absolute; top: 0; bottom: 0; left: 50%; width: 2px;
  transform: translateX(-50%); background: transparent;
  transition: background-color 90ms linear;
}
[data-side="sidebar"]:hover::before {
  background: var(--pw-accent); transition-delay: 300ms;
}
[data-side="sidebar"][data-dragging="true"]::before {
  background: var(--pw-accent); transition-delay: 0ms;
}
/* 落点提示：中性灰半透明色块，没有边框也没有圆角（VS Code 的 dropBackground 就是灰的）。
   用强调色画会让「往这儿放」看起来像「这一格被选中了」 */
.pw-hint {
  position: absolute; z-index: 20; pointer-events: none;
  border: 0; border-radius: 0; background: var(--pw-drop);
}
/* 幽灵：长得**就是那个标签**（图标 + 名字 + 副标题，同 .pw-tab 的排版），半透明浮着。
   不描强调色边——它是被举起来的那个东西，不是一个提示。

   **position 是 absolute、住在 stage 里，坐标要减掉 stage 自己的左上角。** 写
   position: fixed 那版实测偏了整整一个侧栏宽（沙箱里量到 x=992、该在 712）：外壳根上有
   contain: layout paint，而 contain: layout 会**把自己变成 fixed 后代的包含块**，于是
   「相对视口」当场变成「相对这块画布」，可 left 里塞的还是 clientX。改 absolute 之后
   两边说的是同一套坐标，跟 hitTest 也统一了（那边本来就在减 stage 的 rect）。 */
.pw-ghost {
  position: absolute; z-index: 40; pointer-events: none; opacity: 0.6;
  display: flex; align-items: center; gap: 6px; height: 26px;
  padding: 0 8px; border-radius: 6px; font-size: 13px;
  color: var(--pw-text); background: var(--pw-float-bg);
  border: 1px solid var(--pw-float-line);
}
.pw-ghost-hint { flex: none; font-size: 11px; color: var(--pw-text-dim); }
/* ── 「打开其他服务」弹窗：照 VS Code 的快速选择面板 ────────────────────────
   上一版每一行是一颗宿主 Button——它把子元素居中、按内容收缩，一列行项于是错位成阶梯；
   描述一长就换行、把下一行的标题顶得叠在一起。行项要的是**三列对齐的表格行**，不是
   「一颗按钮」，所以下面全是原生元素自己排。 */
div.pw-pick-modal { width: min(520px, calc(100vw - 40px)); }
.pw-pick { display: flex; flex-direction: column; min-height: 0; }
.pw-pick-search { flex: none; width: 100%; margin-bottom: 6px; }
/* 降级成裸 input 时自己上一套皮。挂的是**多出来的那个类名**、不靠特异度去压宿主 Input：
   宿主在场时这一条压根不匹配，扒不到人家的皮 */
.pw-pick-search-bare {
  box-sizing: border-box; padding: 6px 10px; font: inherit; font-size: 13px;
  color: var(--pw-text); background: transparent; outline: none;
  border: 1px solid var(--pw-line); border-radius: 6px;
}
.pw-pick-search-bare:focus { border-color: var(--pw-accent); }
.pw-pick-search-bare::placeholder { color: var(--pw-text-dim); }
.pw-pick-list {
  flex: 1; min-height: 0; max-height: min(70vh, 560px); overflow: auto;
  display: flex; flex-direction: column;
}
.pw-pick-group {
  padding: 10px 4px 4px; font-size: 11px; letter-spacing: 0.2px; color: var(--pw-text-dim);
}
/* 三列：图标 / 两行文字 / 徽标。列宽固定，描述再长也对得齐 */
.pw-pick-item {
  display: grid; grid-template-columns: 16px 1fr auto; column-gap: 10px; align-items: center;
  width: 100%; padding: 7px 10px; border-radius: 6px;
  cursor: pointer; font: inherit; text-align: left; color: inherit;
  background: transparent; border: 0;
}
.pw-pick-item:hover { background: var(--pw-tab-hover); }
/* 当前项：↑↓ 落在哪儿、鼠标最后划过哪儿。**一次只有一个** */
.pw-pick-item.is-current { background: var(--pw-tab-active); }
.pw-pick-icon {
  width: 16px; height: 16px; display: grid; place-items: center;
  font-size: 14px; line-height: 1;
}
.pw-pick-text { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
.pw-pick-label { font-size: 13px; color: var(--pw-text); line-height: 1.3; }
/* 描述**单行 ellipsis**：换行会把下一行的标题顶下去，整列节奏就散了。完整那句进 title */
.pw-pick-desc {
  font-size: 12px; color: var(--pw-text-dim); line-height: 1.3;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
/* 徽标是**灰色小胶囊**，不是亮蓝文字——它只是个注脚，不该比标题还抢眼 */
.pw-pick-badge {
  font-size: 11px; line-height: 1.4; white-space: nowrap; color: var(--pw-text-dim);
  padding: 1px 6px; border: 1px solid var(--pw-line); border-radius: 999px;
}
.pw-pick-empty { padding: 14px 10px; font-size: 12px; color: var(--pw-text-dim); }
/* 底部提示：一行小字，跟列表之间一条分隔线。上一版把这句话放在标题下当副标题——
   那是一行跟标题同宽的大字，比列表本身还占地方 */
.pw-pick-foot {
  flex: none; margin-top: 8px; padding-top: 8px;
  border-top: 1px solid var(--pw-line);
  font-size: 12px; line-height: 1.5; color: var(--pw-text-dim);
}
.pw-toast {
  position: absolute; right: 14px; bottom: 14px; z-index: 50;
  padding: 6px 12px; font-size: 12px; border-radius: 8px;
  color: var(--pw-text); background: var(--pw-float-bg);
  border: 1px solid var(--pw-float-line);
}
.pw-fallback-modal {
  position: fixed; inset: 0; z-index: 1000; display: flex;
  align-items: center; justify-content: center; background: var(--pw-mask);
}
.pw-fallback-card {
  width: min(520px, calc(100vw - 40px)); max-height: min(78vh, 620px);
  display: flex; flex-direction: column; overflow: hidden; padding: 14px 16px 16px;
  border-radius: 12px;
  color: var(--pw-text); background: var(--pw-float-bg);
  border: 1px solid var(--pw-float-line);
}
/* 标题栏与那枚 ×：Modal 在场时是它给的，兜底这条路得自己画一遍 */
.pw-fallback-head {
  flex: none; display: flex; align-items: center; gap: 8px; margin-bottom: 10px;
}
.pw-fallback-title { flex: 1; margin: 0; font-size: 15px; font-weight: 600; color: var(--pw-text); }
.pw-fallback-close {
  flex: none; width: 24px; height: 24px; display: grid; place-items: center;
  padding: 0; cursor: pointer; line-height: 0; border-radius: 6px;
  color: var(--pw-text-dim); background: transparent; border: 0;
}
.pw-fallback-close:hover { color: var(--pw-text); background: var(--pw-tab-hover); }
`;
      document.head.appendChild(style);
    }

    /**
     * 拼一格 iframe 的地址：窗格自己的 `src` 加上实例指纹。
     *
     * 指纹这一道见 `docs/base/pane-shell.md`「实例指纹」——DSH 主页一个缓存头都不带，
     * 实例重启后 iframe 地址一个字没变，浏览器给的却是缓存里那张过期的模块清单，那一格
     * 就永远停在 "Loading plugins…"。原生视图格与静态页形态一视同仁：两者都是这个实例
     * 发的，重启后同样该绕开缓存。
     *
     * @param {string} src 窗格的地址
     * @param {string} instanceKey 实例指纹（空串表示没拿到，那就不拼）
     * @returns {string} 最终的 iframe 地址
     */
    function paneSrc(src, instanceKey) {
      if (instanceKey === "") return src;
      return `${src}${src.includes("?") ? "&" : "?"}v=${instanceKey}`;
    }

    /**
     * 一格里的 iframe。
     *
     * **`src` 只在挂载那一次落**（`queueFrameLoad` 排队落的），之后这个组件再怎么重渲染
     * 都不碰它——改 `src` 就是重新加载。所以这里刻意不把 src 交给 React 当 prop：那样
     * 一次无关的重渲染就可能把整页刷掉。
     *
     * @param {{ src: string, title: string, onWindow: (win: any) => void }} props
     */
    function PaneFrame({ src, title, onWindow }) {
      const ref = React.useRef(null);
      React.useEffect(() => {
        const frame = ref.current;
        if (frame === null || frame === undefined) return;
        const announce = () => onWindow(frame.contentWindow ?? null);
        frame.addEventListener("load", announce);
        queueFrameLoad(frame, src, announce);
        return () => {
          frame.removeEventListener("load", announce);
          onWindow(null);
        };
        // 只跑一次：src 换了等于换了窗格，那是一个新标签、新 key、新的这个组件
        // oxlint-disable-next-line react-hooks/exhaustive-deps -- 见上，这条 effect 就是「挂载那一次」
      }, []);
      return h("iframe", { ref, title });
    }

    /**
     * 一格的内容。三类各走各的：组件形态直接渲染、有 src 的套 iframe、都没有的画占位。
     *
     * @param {{ entry: object | null, kindId: string, active: boolean,
     *           workspace: object | null, instanceKey: string,
     *           onWindow: (win: any) => void, onTitle: (text: unknown) => void }} props
     */
    function PaneContent({ entry, kindId, active, workspace, instanceKey, onWindow, onTitle }) {
      if (entry === null) {
        // 提供它的插件不在了。**不能悄悄回落成别的窗格**——那会让人保存好的布局无声
        // 变样、还以为是自己记错了。格子留在原地，插件回来刷新一下就复原
        return h(
          "div",
          { className: "pw-missing" },
          kindId === ""
            ? "还没有任何插件注册窗格。装一个提供窗格的插件再刷新。"
            : `窗格「${kindId}」不在了。提供它的插件可能没装、没起来，或者刚被卸掉。`,
        );
      }
      if (entry.component !== null) {
        return h(
          "div",
          { className: "pw-mount" },
          h(entry.component, {
            sessionId: workspace?.sessionId ?? null,
            cwd: workspace?.cwd ?? null,
            title: entry.label,
            active,
            // 可选：组件报自己此刻的标题（图窗格报当前打开的图名这类），落在格子标题栏
            // 右侧——跟原生格那条 `panes:session-title` 同一个位置、同一套处理。不调就空着
            onTitle,
          }),
        );
      }
      return h(PaneFrame, {
        src: paneSrc(entry.src, typeof instanceKey === "string" ? instanceKey : ""),
        title: entry.label,
        onWindow,
      });
    }

    /** 「＋」弹窗底部那行提示。写死在这儿是为了门禁与文档能引同一句话 */
    const PICKER_HINT = "选一个，然后在工作台上点一下决定它放哪儿 · ↑↓ 选择 · Enter 确认 · Esc 取消";

    /**
     * 按一句话过滤窗格清单。
     *
     * 三个字段都搜：`label`（人记得住的那个名字）、`description`（记不住名字时记得住那句
     * 说明）、`id`（第三方插件的作者多半按 id 想）。子串、不分大小写、空串全返。
     *
     * **坏项一律先扔掉，空串那条路也扔**——它顺带就是「把清单收干净」的那道口子，
     * 渲染那边拿到的每一项都能安全地读 `.group` / `.label`，不必到处再判一次 null。
     *
     * @param {object[]} kinds 合并后的清单
     * @param {string} query 搜索框里的那句话
     * @returns {object[]} 过滤后的清单，顺序不动
     */
    function filterKinds(kinds, query) {
      const list = (Array.isArray(kinds) ? kinds : []).filter(
        (one) => one !== null && typeof one === "object",
      );
      const needle = typeof query === "string" ? query.trim().toLowerCase() : "";
      if (needle === "") return list;
      return list.filter((one) => {
        const hay = `${one.label ?? ""}\n${one.description ?? ""}\n${one.id ?? ""}`.toLowerCase();
        return hay.includes(needle);
      });
    }

    /**
     * ↑↓ 把「当前项」挪一格。**越界回绕**，而且跨分组——人看到的是一条竖着的列表，
     * 分组标题只是插在中间的字，不该挡住方向键。
     *
     * 当前项不在范围内时（清单刚被过滤短了、或者还没有当前项）从边上起步：往下从第一项，
     * 往上从最后一项。
     *
     * @param {number} index 此刻的当前项下标
     * @param {number} delta +1 / -1
     * @param {number} count 一共几项
     * @returns {number} 新的下标；一项都没有时是 -1
     */
    function stepCurrent(index, delta, count) {
      if (!Number.isInteger(count) || count <= 0) return -1;
      if (!Number.isInteger(index) || index < 0 || index >= count) return delta >= 0 ? 0 : count - 1;
      return (((index + delta) % count) + count) % count;
    }

    /**
     * 「＋ 打开其他服务」那个弹窗。外壳用宿主的 `Modal`，拿不到就退回一层自己画的遮罩
     * ——**两条路装的是同一份内容**。
     *
     * 关着的时候连内部组件都不挂：那样每次打开都是一次全新的挂载，搜索框空的、当前项回到
     * 第一项，不必自己写「打开时重置」。
     *
     * @param {{ open: boolean, kinds: object[], onPick: (id: string) => void,
     *           onClose: () => void }} props
     */
    function KindPicker({ open, kinds, onPick, onClose }) {
      if (!open) return null;
      return h(KindPickerBody, { kinds, onPick, onClose });
    }

    /**
     * 弹窗内容本体：搜索框 + 分组列表 + 底部提示，照 VS Code 的快速选择面板。
     *
     * > **每一行不用宿主 `Button`。** 那是上一版的写法，实物看下来不成：`Button` 把子元素
     * > 居中、按内容收缩，一列行项于是错位成阶梯；描述一长就换行、把下一行的标题顶得叠在
     * > 一起。行项要的是「三列对齐的表格行」，不是「一颗按钮」——所以用原生 `button` 自己
     * > 排 grid：`16px | 1fr | auto`，图标、两行文字、徽标，列宽固定，描述再长也对得齐
     * > （描述单行 ellipsis，完整那句进 `title`）。
     *
     * @param {{ kinds: object[], onPick: (id: string) => void, onClose: () => void }} props
     */
    function KindPickerBody({ kinds, onPick, onClose }) {
      const [query, setQuery] = React.useState("");
      const [current, setCurrent] = React.useState(0);
      const rootRef = React.useRef(null);

      // 空查询过一遍，得到的就是「收干净的全清单」——「一个都没注册」与「一条都没匹配上」
      // 是两句不同的话，得各有各的判据
      const all = filterKinds(kinds, "");
      const visible = filterKinds(all, query);
      const native = visible.filter((one) => one.group === "native");
      const third = visible.filter((one) => one.group !== "native");
      // 分组之后再拉平成一条**视觉顺序**——↑↓ 跨分组走的就是它
      const flat = [...native, ...third];
      // 过滤之后条数会变短，当前项夹回范围内：不夹的话 Enter 会选到一个已经不在的项
      const index = flat.length === 0 ? -1 : Math.min(current, flat.length - 1);

      // 打开就聚焦搜索框。`autoFocus` 是主路，这一下是保险——宿主 Modal 挂载后可能自己
      // 抢一次焦点，那时 autoFocus 已经过去了
      React.useEffect(() => {
        rootRef.current?.querySelector?.("input")?.focus?.();
      }, []);

      /**
       * 键盘：挂在**弹窗根上**（不是 window），冒泡阶段。搜索框在它里面，所以在输入框里
       * 敲 ↑↓ / Enter 一样生效，而左右键、退格这些一个都不拦——那是输入框自己的事。
       *
       * **Esc 不 `preventDefault` 也不 `stopPropagation`**：宿主 `Modal` 自己也听 Esc，
       * 让它照收。两条路最后都落到同一个 `onClose`（`setPicking(false)`），重复调是幂等的
       * ——抢着拦下来反而会在「宿主先收到」的那种实现下把自己这条变成死代码。
       */
      const onKeyDown = (event) => {
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          // 拦掉：不拦的话输入框的光标会跳到头/尾、列表还会跟着滚一屏
          event.preventDefault();
          setCurrent(stepCurrent(index, event.key === "ArrowDown" ? 1 : -1, flat.length));
          return;
        }
        if (event.key === "Enter") {
          event.preventDefault();
          const picked = flat[index];
          if (picked !== undefined) onPick(picked.id);
          return;
        }
        if (event.key === "Escape") onClose();
      };

      const row = (kind, at) =>
        h(
          "button",
          {
            key: kind.id,
            type: "button",
            className: `pw-pick-item${at === index ? " is-current" : ""}`,
            onClick: () => onPick(kind.id),
            // 鼠标划到哪儿，哪儿就是当前项——键盘与鼠标共用同一个「当前」，一次只有一个
            onMouseEnter: () => setCurrent(at),
          },
          h("span", { className: "pw-pick-icon" }, resolveIcon(kind.icon, 16)),
          h(
            "span",
            { className: "pw-pick-text" },
            h("span", { className: "pw-pick-label" }, kind.label),
            kind.description === ""
              ? null
              : h("span", { className: "pw-pick-desc", title: kind.description }, kind.description),
          ),
          // 徽标**只给第三方**：原生那六种全是一个来路，标了等于没标，白占一列注意力
          kind.group === "native"
            ? null
            : h("span", { className: "pw-pick-badge" }, kind.component === null ? "静态页" : "组件"),
        );

      const section = (title, list, offset) =>
        list.length === 0
          ? null
          : [
              h("div", { className: "pw-pick-group", key: `g:${title}` }, title),
              ...list.map((kind, at) => row(kind, offset + at)),
            ];

      const SearchInput = primitives.Input ?? "input";
      const searchProps = {
        // 那一套皮**只在降级这条路上贴**，而「是不是降级」这件事 JS 这边是知道的：多挂一个
        // 类名比在 CSS 里靠 `input.xxx` 的特异度去猜「宿主 Input 会不会把 className 落到
        // input 本体上」可靠得多——猜错了就是我们把宿主输入框的皮扒了
        className: `pw-pick-search${primitives.Input === undefined ? " pw-pick-search-bare" : ""}`,
        type: "text",
        value: query,
        placeholder: "搜索窗格…",
        autoFocus: true,
        "aria-label": "搜索窗格",
        onChange: (event) => {
          setQuery(event.target.value);
          // 过滤之后当前项回到第一项：留在原地多半指着一个已经被过滤掉的东西
          setCurrent(0);
        },
        // `icon` 是宿主 Input 自己的 prop；降级成裸 <input> 时不能带上——React 会把认不出的
        // prop 原样写成 DOM 属性并在控制台念叨
        ...(primitives.Input === undefined ? {} : { icon: hostIcon("IconSearchOutline16", 14) }),
      };

      const body = h(
        "div",
        { className: "pw-pick", ref: rootRef, onKeyDown },
        h(SearchInput, searchProps),
        h(
          "div",
          { className: "pw-pick-list" },
          all.length === 0
            ? h("div", { className: "pw-pick-empty" }, "还没有插件注册窗格")
            : flat.length === 0
              ? h("div", { className: "pw-pick-empty" }, "没有匹配的窗格")
              : [section("原生窗格", native, 0), section("第三方窗格", third, native.length)],
        ),
        h("div", { className: "pw-pick-foot" }, PICKER_HINT),
      );

      if (primitives.Modal !== undefined) {
        return h(
          primitives.Modal,
          {
            open: true,
            onClose,
            title: "打开其他服务",
            closeLabel: "关闭",
            // 宽度走 Modal 的 className 口子；用 div.xxx 提一档特异度，免得跟宿主自己那条
            // 单类名规则拼「谁在样式表里靠后」
            className: "pw-pick-modal",
          },
          body,
        );
      }
      // 兜底：宿主没把 primitives 共享进模块表时也得能用（契约自检格能看出是哪种情形）。
      // 标题栏与那枚 × 得自己画一遍——Modal 在场时它们是 Modal 给的
      return h(
        "div",
        {
          className: "pw-fallback-modal",
          role: "presentation",
          onClick: (event) => {
            if (event.target === event.currentTarget) onClose();
          },
        },
        h(
          "div",
          { className: "pw-fallback-card", role: "dialog", "aria-modal": "true", "aria-label": "打开其他服务" },
          h(
            "div",
            { className: "pw-fallback-head" },
            h("h2", { className: "pw-fallback-title" }, "打开其他服务"),
            h(
              "button",
              { type: "button", className: "pw-fallback-close", "aria-label": "关闭", onClick: onClose },
              hostIcon("IconCloseOutline16", 14) ?? ICON_CLOSE,
            ),
          ),
          body,
        ),
      );
    }

    /**
     * 标签栏里的一枚标签：图标 + 名字 + **灰色副标题**。
     *
     * 副标题就是「这一格连在哪个会话上」那句话（`board.get(tab.id)`）。以前它挤在标签栏
     * 右端一处、整格几个标签共用一份——那时它说的其实只是**当前选中那一格**的会话，旁边
     * 几个标签连在哪儿一个字都看不出来。现在每个标签各取各的；没有就整个 span 不渲染，
     * 渲染一个空的会白占一段 gap。
     *
     * 抽成组件不只是为了短：整个 `Workbench` 要有布局算法在场才画得出标签，而这一小块是
     * 纯函数，门禁直接调它就能验副标题在不在。
     *
     * @param {any} props 一枚标签的全部取值与两个回调
     */
    function PaneTab(props) {
      const subtitle = typeof props.subtitle === "string" ? props.subtitle : "";
      return h(
        "div",
        {
          className: `pw-tab${props.active === true ? " is-active" : ""}`,
          onMouseDown: props.onMouseDown,
        },
        h("span", { className: "pw-tab-icon" }, props.icon),
        h("span", { className: "pw-tab-label" }, props.label),
        subtitle === "" ? null : h("span", { className: "pw-tab-sub" }, subtitle),
        h(
          "button",
          {
            type: "button",
            className: "pw-tab-close",
            title: "关掉这个标签",
            // 按下就吞掉：不吞的话这一下会被外面那层当成「开始拖这个标签」
            onMouseDown: (event) => event.stopPropagation(),
            onClick: props.onClose,
          },
          // 矢量叉，不用文本「×」——那个字符放大之后发虚、基线也对不齐
          hostIcon("IconCloseOutline16", 11) ?? ICON_CLOSE,
        ),
      );
    }

    /**
     * 工作台本体：接管 `conversation` 座之后画在中间列里的那一整块。
     *
     * 标准 props 由框架按 `session-maybe` 这个 scope 注入，这里只用 `useSessions`
     * ——当前会话与它的 cwd 从那份快照里取（`pickWorkspace`）。
     *
     * @param {any} props 框架标准 props
     */
    function Workbench(props) {
      const useSessions = props?.useSessions;
      // 选择器一律返回**字符串**而不是对象：这类 hook 底下是 useSyncExternalStore，
      // 每次返回一个新对象会被判成「变了」，一路重渲染到死循环
      const cwd = typeof useSessions === "function" ? useSessions(selectCwd) : "";
      const sessionId = typeof useSessions === "function" ? useSessions(selectSessionId) : "";
      const sessionTitle = typeof useSessions === "function" ? useSessions(selectTitle) : "";
      const workspace = React.useMemo(
        () => (cwd === "" ? null : { sessionId, cwd, title: sessionTitle }),
        [sessionId, cwd, sessionTitle],
      );

      const stageRef = React.useRef(null);
      const [size, setSize] = React.useState({ w: 0, h: 0 });
      const [layoutApi, setLayoutApi] = React.useState(null);
      const [layoutFailed, setLayoutFailed] = React.useState(false);
      const [instanceKey, setInstanceKey] = React.useState(null);
      const [srcKinds, setSrcKinds] = React.useState(null);
      const [viewTick, setViewTick] = React.useState(0);
      const [, bump] = React.useState(0);
      const [picking, setPicking] = React.useState(false);
      const [placing, setPlacing] = React.useState(null);
      const [drag, setDrag] = React.useState(null);
      const [toast, setToast] = React.useState(null);
      const [order, setOrder] = React.useState([]);

      /** 布局树。**原地改**（layout.js 那些算法就是这么写的），改完 bump 一下重渲染 */
      const treeRef = React.useRef(null);
      const seedRef = React.useRef(1);
      /** tabId → 那一格 iframe 的 contentWindow（组件形态没有条目） */
      const framesRef = React.useRef(new Map());
      /** 最近一次算出来的格子矩形，命中测试按坐标反查落点时用 */
      const paneRectsRef = React.useRef([]);

      const rerender = React.useCallback(() => {
        bump((n) => n + 1);
      }, []);

      /** 每一格标题栏右侧那句话。原生格 postMessage 报、组件形态调 onTitle 报，见 createTitleBoard */
      const boardRef = React.useRef(null);
      if (boardRef.current === null) boardRef.current = createTitleBoard(rerender);
      const board = boardRef.current;

      const sync = React.useMemo(
        () =>
          createWorkspaceSync({
            admit: admitRoot,
            targets: () => [...framesRef.current.values()],
          }),
        [],
      );

      // ── 一次性的那几样：布局算法、实例指纹、窗格清单 ─────────────────────
      React.useEffect(() => {
        let alive = true;
        loadLayoutModule().then(
          (mod) => {
            if (alive) setLayoutApi(mod);
          },
          () => {
            if (alive) setLayoutFailed(true);
          },
        );
        return () => {
          alive = false;
        };
      }, []);

      // 实例指纹：DSH 主页一个缓存头都不带，浏览器按启发式缓存了它。实例一重启，启动图
      // 里那批模块 rev 全换一遍，而 iframe 的地址一个字没变——浏览器给的是缓存里的旧
      // HTML，前端拿着过期的模块清单去 import，永远停在 "Loading plugins…"。拿实例自己的
      // moduleLoadedAt 当钥匙：重启了它就变，没重启则地址稳定、bundle 照旧走缓存。
      React.useEffect(() => {
        let alive = true;
        fetch("/panes/probe", { cache: "no-store" })
          .then((res) => res.json())
          .then((info) => {
            if (alive) setInstanceKey(String(info?.moduleLoadedAt ?? "").replace(/\D/g, ""));
          })
          .catch(() => {
            // 拿不到就退回「每次都绕缓存」——慢一点，总好过对着转圈的空格子发呆
            if (alive) setInstanceKey(String(Date.now()));
          });
        return () => {
          alive = false;
        };
      }, []);

      const pullKinds = React.useCallback(() => {
        fetch("/panes/kinds", { cache: "no-store" })
          .then((res) => res.json())
          .then((list) => {
            setSrcKinds(Array.isArray(list) ? list : []);
          })
          .catch(() => {
            setSrcKinds([]);
          });
      }, []);
      React.useEffect(() => pullKinds(), [pullKinds]);
      React.useEffect(() => viewHub.subscribe(() => setViewTick((n) => n + 1)), []);

      const kinds = React.useMemo(
        () => mergeKinds(srcKinds ?? [], viewHub.list()),
        [srcKinds, viewTick],
      );
      const kindOf = React.useCallback(
        (id) => kinds.find((one) => one.id === id) ?? null,
        [kinds],
      );

      // ── stage 的尺寸：让步链求解器给多少就是多少，我们只跟着量 ──────────
      React.useEffect(() => {
        const el = stageRef.current;
        if (el === null || el === undefined) return;
        const measure = () => setSize({ w: el.clientWidth, h: el.clientHeight });
        measure();
        const observer = new ResizeObserver(measure);
        observer.observe(el);
        return () => observer.disconnect();
      }, []);

      // ── 布局树：清单与算法都到齐了才建，免得头一格是「窗格不在了」的占位 ──
      const ready = layoutApi !== null && instanceKey !== null && srcKinds !== null;
      if (ready && treeRef.current === null) {
        const seedId = () => `n${seedRef.current++}`;
        const saved = readLayout(layoutApi);
        if (saved !== null) {
          seedRef.current = saved.seed;
          treeRef.current = saved.tree;
        } else {
          treeRef.current = layoutApi.makeLeaf(seedId, kinds[0]?.id ?? "");
        }
      }

      const nextId = React.useCallback(() => `n${seedRef.current++}`, []);

      /**
       * 开「＋」弹窗。两处共用：侧栏底栏那枚「＋」（隔着 `workbenchBus` 发信号过来）、
       * 空态中央那颗按钮。
       *
       * 打开这一刻正是人要看「有哪些窗格」的时刻，顺手重拉一次清单——实例跑着的时候
       * attach 进来的插件不刷新页面也看得见。
       */
      const openPicker = React.useCallback(() => {
        pullKinds();
        setPicking(true);
      }, [pullKinds]);

      // 侧栏底栏那枚「＋」按下就发一条信号过来。它跟画布是两个座位上的两个组件，没有
      // 共同的 React 祖先，props 传不过去——见 workbenchBus 那段
      React.useEffect(
        () =>
          workbenchBus.subscribe((topic) => {
            if (topic === OPEN_PICKER) openPicker();
          }),
        [openPicker],
      );

      // ── 存档 ────────────────────────────────────────────────────────────
      const save = React.useCallback(() => {
        if (treeRef.current === null) return;
        try {
          window.localStorage.setItem(
            LAYOUT_KEY,
            JSON.stringify({ seed: seedRef.current, tree: treeRef.current }),
          );
        } catch {
          /* 隐私模式 / 配额满：存不下不影响本次使用 */
        }
      }, []);

      // ── 会话跟随：cwd 一变就登记白名单 + 广播给静态页形态那些格 ──────────
      React.useEffect(() => {
        sync.set(workspace);
      }, [sync, workspace]);

      // ── 格子标题：原生格把 displayTitle 报上来（页头被裁掉了，不然看不出在哪个会话）
      React.useEffect(() => {
        const onMessage = (event) => {
          routeSessionTitle(event, framesRef.current, board, window.origin);
        };
        window.addEventListener("message", onMessage);
        return () => window.removeEventListener("message", onMessage);
      }, [board]);

      // ── 布局计算 ────────────────────────────────────────────────────────
      const tree = treeRef.current;
      const panes = [];
      const dividers = [];
      if (tree !== null && size.w > 0 && size.h > 0) {
        computeLayout(tree, { x: 0, y: 0, w: size.w, h: size.h }, panes, dividers);
      }
      paneRectsRef.current = panes;

      const liveTabs = [];
      if (tree !== null) collectTabs(tree, liveTabs);
      // 顺序只增不动，理由见 orderTabs。用 useEffect 而不是渲染中直接 setState：
      // 渲染期改状态会被 React 判成副作用
      React.useEffect(() => {
        setOrder((prev) => {
          const next = orderTabs(prev, liveTabs);
          return next.length === prev.length && next.every((id, i) => id === prev[i]) ? prev : next;
        });
        // liveTabs 每次渲染都是新数组，拿它的内容当判据
        // oxlint-disable-next-line react-hooks/exhaustive-deps -- 见上
      }, [liveTabs.join("|")]);

      /** tabId → 它此刻该摆在哪儿、属于哪一格 */
      const placement = new Map();
      for (const { node, rect } of panes) {
        const inner = bodyRect(rect);
        for (const tab of node.tabs) {
          placement.set(tab.id, { tab, leaf: node, rect: inner, active: node.active === tab.id });
        }
      }

      // ── 命中测试与落定 ──────────────────────────────────────────────────
      const hitTest = React.useCallback((clientX, clientY) => {
        const el = stageRef.current;
        if (el === null || el === undefined) return null;
        const box = el.getBoundingClientRect();
        const lx = clientX - box.left;
        const ly = clientY - box.top;
        for (const { node, rect } of paneRectsRef.current) {
          if (lx < rect.x || lx > rect.x + rect.w) continue;
          if (ly < rect.y || ly > rect.y + rect.h) continue;
          // 空格子只有一个落区。往它的边上放没有意义——分割出来的另一半仍然是空的，
          // 人得到的是「加了一个窗格，外加一个新的空框」。高亮也照这条画，别许一个
          // 兑现不了的落点（`dropInto` 那边还有同一条兜底）
          if (node.tabs.length === 0) return { leafId: node.id, zone: "center", rect };
          const px = (lx - rect.x) / Math.max(1, rect.w);
          const py = (ly - rect.y) / Math.max(1, rect.h);
          let zone = "center";
          if (px < EDGE) zone = "left";
          else if (px > 1 - EDGE) zone = "right";
          else if (py < EDGE) zone = "top";
          else if (py > 1 - EDGE) zone = "bottom";
          return { leafId: node.id, zone, rect };
        }
        return null;
      }, []);

      /**
       * stage 此刻的视口矩形。幽灵的坐标换算要用它（`ghostStyle`）——量不到就当原点。
       * 只在拖拽那两个分支里叫，平时不白读一次布局。
       */
      const stageBox = () => {
        const el = stageRef.current;
        return el === null || el === undefined ? null : el.getBoundingClientRect();
      };

      const drop = React.useCallback(
        (spot, kindId, sourceLeafId, sourceTabId) => {
          if (spot === null || treeRef.current === null || layoutApi === null) return;
          layoutApi.dropInto(
            treeRef.current,
            { targetId: spot.leafId, zone: spot.zone, kind: kindId, sourceLeafId, sourceTabId },
            nextId,
          );
          save();
          rerender();
        },
        [layoutApi, nextId, rerender, save],
      );

      // ── 拖标签 ──────────────────────────────────────────────────────────
      const beginDrag = React.useCallback(
        (event, leaf, tab) => {
          if (event.button !== 0) return;
          event.preventDefault();
          // 按下就把这一格切到这个标签——「点一下选中它」跟拖不拖没关系，得立刻兑现
          leaf.active = tab.id;
          rerender();
          const origin = { x: event.clientX, y: event.clientY };
          const state = { leafId: leaf.id, tabId: tab.id, kind: tab.kind, x: origin.x, y: origin.y, spot: null };
          // **先不进拖拽态**：走够 DRAG_THRESHOLD 才 setDrag（那一刻才盖 shield、才出幽灵）。
          // 老写法 mousedown 就进，手一抖就在拖，而这排东西最常用的操作是点一下切标签
          let lifted = false;
          const onMove = (moveEvent) => {
            const point = { x: moveEvent.clientX, y: moveEvent.clientY };
            if (!lifted) {
              if (!passedThreshold(origin, point)) return;
              lifted = true;
            }
            const spot = hitTest(point.x, point.y);
            setDrag({ ...state, x: point.x, y: point.y, spot });
            state.spot = spot;
            state.x = point.x;
            state.y = point.y;
          };
          const onUp = () => {
            window.removeEventListener("mousemove", onMove);
            window.removeEventListener("mouseup", onUp);
            // 没抬起来过 = 一次普通点击：落点逻辑一个字都不跑（跑了就会把标签挪到
            // 它自己那一格的末尾——看起来像「点一下顺序变了」这种没法解释的怪事）
            if (!lifted) return;
            setDrag(null);
            drop(state.spot, state.kind, state.leafId, state.tabId);
          };
          window.addEventListener("mousemove", onMove);
          window.addEventListener("mouseup", onUp);
        },
        [drop, hitTest, rerender],
      );

      // ── 拖分割线 ────────────────────────────────────────────────────────
      const beginResize = React.useCallback(
        (event, spec) => {
          event.preventDefault();
          const el = stageRef.current;
          if (el === null || el === undefined) return;
          const box = el.getBoundingClientRect();
          const horizontal = spec.dir === "row";
          // dividerId 记的是这一条归哪个 split 节点管——渲染时靠它给对应那条挂 is-dragging
          setDrag({ resizing: true, dividerId: spec.node.id, x: event.clientX, y: event.clientY, spot: null });
          const onMove = (moveEvent) => {
            const pointer = horizontal ? moveEvent.clientX - box.left : moveEvent.clientY - box.top;
            const start = horizontal ? spec.own.x : spec.own.y;
            // 跟 computeLayout 同一套换算：那道沟是实占的，所以 span 要扣掉 GAP。
            // 两处但凡差一个 GAP，拖动就会跟不上鼠标、越拖越偏
            const span = (horizontal ? spec.own.w : spec.own.h) - GAP;
            if (span <= 0) return;
            spec.node.ratio = Math.min(0.9, Math.max(0.1, (pointer - start) / span));
            rerender();
          };
          const onUp = () => {
            window.removeEventListener("mousemove", onMove);
            window.removeEventListener("mouseup", onUp);
            setDrag(null);
            save();
          };
          window.addEventListener("mousemove", onMove);
          window.addEventListener("mouseup", onUp);
        },
        [rerender, save],
      );

      // ── 放置模式：「＋」里选完类型，鼠标带着它去挑落点 ────────────────────
      React.useEffect(() => {
        if (placing === null) return;
        const onMove = (event) => {
          setPlacing((prev) =>
            prev === null
              ? prev
              : { ...prev, x: event.clientX, y: event.clientY, spot: hitTest(event.clientX, event.clientY) },
          );
        };
        const onDown = (event) => {
          // 用按下这一刻的坐标现算落点，不吃 onMove 存下来的那份——直接点（没先划过去）
          // 时那份还是空的，会白按一下没反应
          const spot = hitTest(event.clientX, event.clientY);
          if (spot === null) return; // 落在空处不当作放置，继续举着
          event.preventDefault();
          event.stopPropagation();
          setPlacing(null);
          drop(spot, placing.kind, null, null);
        };
        const onKey = (event) => {
          if (event.key !== "Escape") return;
          event.preventDefault();
          setPlacing(null);
        };
        window.addEventListener("mousemove", onMove);
        window.addEventListener("mousedown", onDown, true);
        window.addEventListener("keydown", onKey, true);
        return () => {
          window.removeEventListener("mousemove", onMove);
          window.removeEventListener("mousedown", onDown, true);
          window.removeEventListener("keydown", onKey, true);
        };
      }, [drop, hitTest, placing]);

      // ── 画 ──────────────────────────────────────────────────────────────
      if (layoutFailed) {
        return h(
          "div",
          { style: WORKBENCH_ROOT_STYLE },
          h(
            "div",
            { className: "pw-note" },
            "布局算法拉不到（/panes/layout.js）。god-dsh-panes 没起来的话工作台画不出来——" +
              "看一眼 /panes/probe。",
          ),
        );
      }

      const dragging = drag !== null || placing !== null;
      const hint = drag?.spot ?? placing?.spot ?? null;
      /**
       * **空态**：树是一棵没有标签的空叶子（把标签全关光了，或者存档本来就是空的）。
       *
       * 判据取自 `layout.js` 的 `isEmptyTree`，不在这儿另写一份——树的形状归那边定。
       * 不看 `panes` 是不是空数组：首帧 `size` 还没量出来时 `panes` 也是空的，那时该显示
       * 「工作台准备中…」而不是「还没有窗格」。
       */
      const emptyStage = tree !== null && layoutApi !== null && layoutApi.isEmptyTree(tree) === true;

      return h(
        "div",
        { style: WORKBENCH_ROOT_STYLE },
        h(
          "div",
          { className: "pw-stage", ref: stageRef },
          tree === null ? h("div", { className: "pw-note" }, "工作台准备中…") : null,
          // 空态：一句话 + 一颗按钮，右上角另有一枚「＋」。**这一段是有来历的**——早先
          // 关光所有标签之后 stage 一片空白：没有格子、没有提示、连「＋」都不在（它当时
          // 只住在格子的标签栏右端，而一个格子都没有了），用户唯一的出路是去清
          // localStorage。**能把自己走进死路的界面，是最贵的那种 bug。**
          emptyStage
            ? h(
                "div",
                { className: "pw-empty" },
                h("div", { className: "pw-empty-text" }, "还没有窗格，点左下角「＋ 打开其他服务」添加"),
                h(
                  primitives.Button ?? "button",
                  {
                    type: "button",
                    className: "pw-empty-btn",
                    onClick: openPicker,
                    // `variant` 是 Button 自己的 prop；降级成裸 <button> 时不能带上
                    ...(primitives.Button === undefined ? {} : { variant: "primary" }),
                  },
                  "添加窗格",
                ),
              )
            : null,
          // 格子的框与标题栏。按布局树的顺序画——里面没有 iframe，随便换位置。
          // 空态下一个都不画：那唯一的叶子是空的，画出来是个空框压在提示上面
          (emptyStage ? [] : panes).map(({ node, rect }) =>
            h(
              "div",
              {
                key: node.id,
                className: "pw-pane",
                style: { left: rect.x, top: rect.y, width: rect.w, height: rect.h },
              },
              h(
                "div",
                { className: "pw-head" },
                h(
                  "div",
                  { className: "pw-tabs" },
                  node.tabs.map((tab) => {
                    const entry = kindOf(tab.kind);
                    return h(PaneTab, {
                      key: tab.id,
                      icon: resolveIcon(entry?.icon ?? null, 14),
                      label: entry?.label ?? tab.kind,
                      // 每个标签各取各的会话名，不再是整格共用右端那一句
                      subtitle: board.get(tab.id),
                      active: node.active === tab.id,
                      onMouseDown: (event) => beginDrag(event, node, tab),
                      onClose: (event) => {
                        event.stopPropagation();
                        if (treeRef.current === null || layoutApi === null) return;
                        layoutApi.removeTab(treeRef.current, node.id, tab.id);
                        // 这个标签从此不存在了，标题与它那个投递口一起清掉
                        board.drop(tab.id);
                        save();
                        rerender();
                      },
                    });
                  }),
                ),
              ),
            ),
          ),
          // 内容层：**全部** iframe 与组件容器的唯一父节点，key 只增不动
          h(
            "div",
            { className: "pw-layer" },
            order.map((tabId) => {
              const spot = placement.get(tabId);
              if (spot === undefined) return null;
              const entry = kindOf(spot.tab.kind);
              return h(
                "div",
                {
                  key: tabId,
                  className: "pw-cell",
                  style: { ...spot.rect, display: spot.active ? "" : "none" },
                },
                h(PaneContent, {
                  entry,
                  kindId: spot.tab.kind,
                  active: spot.active,
                  workspace,
                  instanceKey,
                  // 同一个 tabId 恒是同一个函数——组件把它写进 useEffect 的依赖表是
                  // 天经地义的，每渲染换一个新函数会让人家反复重跑副作用
                  onTitle: board.sink(tabId),
                  onWindow: (win) => {
                    if (win === null) framesRef.current.delete(tabId);
                    else {
                      framesRef.current.set(tabId, win);
                      // 这一格建在信号之后，补发一次当前工作区
                      sync.refill(win);
                      // 登记完了才打招呼——它收到就把该报的再报一遍（首屏副标题空着那场
                      // 竞速就是这么拆的，见 greetFrame）
                      greetFrame(win);
                    }
                  },
                }),
              );
            }),
          ),
          // 拖拽时盖住内容层，否则指针事件被 iframe 吞掉、拖到一半就断线
          dragging ? h("div", { className: "pw-shield" }) : null,
          // 拖动中的那一条常亮。判据用 split 节点的 id 而不是 spec 对象本身——dividers
          // 每次渲染都是新算出来的一批，对象引用对不上
          dividers.map((spec, index) =>
            h("div", {
              key: `d${index}`,
              className: `pw-divider is-${spec.dir}${
                drag !== null && drag.dividerId === spec.node.id ? " is-dragging" : ""
              }`,
              style: { left: spec.rect.x, top: spec.rect.y, width: spec.rect.w, height: spec.rect.h },
              onMouseDown: (event) => beginResize(event, spec),
            }),
          ),
          hint === null ? null : h("div", { className: "pw-hint", style: hintStyle(hint) }),
          toast === null ? null : h("div", { className: "pw-toast" }, toast),
          // 幽灵长得就是被举起来的那个标签：图标 + 名字 + 副标题，同 .pw-tab 的排版。
          // **住在 stage 里**、坐标减掉 stage 的左上角（ghostStyle）——见那段注释
          drag === null || drag.resizing === true
            ? null
            : h(
                "div",
                { className: "pw-ghost", style: ghostStyle(drag, stageBox(), 12) },
                h("span", { className: "pw-tab-icon" }, resolveIcon(kindOf(drag.kind)?.icon ?? null, 14)),
                h("span", { className: "pw-tab-label" }, kindOf(drag.kind)?.label ?? drag.kind),
                board.get(drag.tabId) === ""
                  ? null
                  : h("span", { className: "pw-tab-sub" }, board.get(drag.tabId)),
              ),
          // 放置模式那枚同款，只是还没有标签、也就没有副标题，换成那句怎么落定的话
          placing === null
            ? null
            : h(
                "div",
                { className: "pw-ghost", style: ghostStyle(placing, stageBox(), 14) },
                h("span", { className: "pw-tab-icon" }, resolveIcon(kindOf(placing.kind)?.icon ?? null, 14)),
                h("span", { className: "pw-tab-label" }, kindOf(placing.kind)?.label ?? placing.kind),
                h("span", { className: "pw-ghost-hint" }, "点一下放这儿，Esc 取消"),
              ),
        ),
        h(KindPicker, {
          open: picking,
          kinds,
          onClose: () => setPicking(false),
          onPick: (id) => {
            setPicking(false);
            setPlacing({ kind: id, x: 0, y: 0, spot: null });
            setToast(`选好了「${kindOf(id)?.label ?? id}」——在工作台上点一下决定它放哪儿`);
            window.setTimeout(() => setToast(null), 2600);
          },
        }),
      );
    }

    /**
     * 舞台四周该从中列矩形里让出多少。**目标是每一道沟都正好 GAP 宽**。
     *
     * 上下左三边永远让满 `GAP`。**左边不跟侧栏分半**：侧栏是宿主的、贴着边、自带
     * `border-right`，工作台一个字都不改（用户拍板「保持左侧栏不变」），所以舞台自己让满
     * 才有一道完整的沟。宿主那条把手骑在轨道边上，左半压在侧栏边线上、右半在沟里——照旧
     * 不管它的位置，只在它身上给个能拖的提示。
     *
     * **右边要看详情列开没开**：详情卡自己让了 `GAP / 2`，中间那 8px 正好是详情那条拖拽
     * 把手，舞台再让 `GAP / 2` 合起来就是一道 GAP；关着的时候那张卡不让边距、把手也不渲染，
     * 就得舞台自己让满。
     *
     * @returns {{top: number, right: number, bottom: number, left: number}} 四边各让多少 px
     */
    function stageInsets() {
      return {
        top: GAP,
        bottom: GAP,
        left: GAP,
        right: detailsState() === "open" ? GAP / 2 : GAP,
      };
    }

    /** 落点高亮该画在哪半边（中央区就整格） */
    function hintStyle(spot) {
      const base = { left: spot.rect.x, top: spot.rect.y, width: spot.rect.w, height: spot.rect.h };
      if (spot.zone === "left") return { ...base, width: spot.rect.w / 2 };
      if (spot.zone === "right") return { ...base, left: spot.rect.x + spot.rect.w / 2, width: spot.rect.w / 2 };
      if (spot.zone === "top") return { ...base, height: spot.rect.h / 2 };
      if (spot.zone === "bottom") return { ...base, top: spot.rect.y + spot.rect.h / 2, height: spot.rect.h / 2 };
      return base;
    }

    /**
     * 把一条 `panes:session-title` 落到**发它那一格**的标题板上。
     *
     * 认发方靠 `event.source` 与登记的 `contentWindow` **引用比较**——跨源一样成立，
     * 而且这是唯一可靠的判据：消息里没有、也不该有格子的 id（那一格的 iframe 压根不知道
     * 自己在工作台里叫什么）。认不出发方就静默丢掉：那多半是上一茬外壳留下的 iframe，
     * 或者别的插件在发同名消息。
     *
     * 抽成纯函数是为了让门禁摸得到这条接线——副标题空着那次事故，坏的正是这一段的
     * 前提（外壳被整个重挂，framesRef 换了一份，旧 iframe 报的标题谁也认不出来）。
     *
     * @param {any} event message 事件
     * @param {Map<string, any>} frames tabId → 那一格 iframe 的 contentWindow
     * @param {{ set: (tabId: string, text: any) => void }} board 标题板
     * @param {string} origin 本页的 origin，非同源一律不收
     * @returns {string | null} 落到了哪个 tabId；没认出发方是 null
     */
    function routeSessionTitle(event, frames, board, origin) {
      if (event.origin !== origin) return null;
      const data = event.data;
      if (data === null || typeof data !== "object") return null;
      if (data.type !== "panes:session-title") return null;
      for (const [tabId, win] of frames) {
        if (win !== event.source) continue;
        board.set(tabId, data.title);
        return tabId;
      }
      return null;
    }

    /**
     * 位移够不够启动一次拖拽。
     *
     * 判的是**欧氏距离**，不是「哪个轴走得多」：斜着挪的手感跟直着挪该是一样的，按轴判
     * 会让 45° 方向要走出 8.5px 才起拖。
     *
     * @param {{x: number, y: number}} from 按下那一刻的坐标
     * @param {{x: number, y: number}} to 此刻的坐标
     * @returns {boolean} 走够 `DRAG_THRESHOLD` 了没有
     */
    function passedThreshold(from, to) {
      return Math.hypot(to.x - from.x, to.y - from.y) >= DRAG_THRESHOLD;
    }

    /**
     * 幽灵该摆在 stage 里的哪个坐标。
     *
     * **鼠标坐标是视口的，幽灵是 stage 里的绝对定位**，所以要减掉 stage 自己的左上角。
     * 早先幽灵写的是 `position: fixed` + 直接塞 `clientX`，实测偏了整整一个侧栏宽——
     * 外壳根上有 `contain: layout paint`，而 `contain: layout` 会**把自己变成 fixed 后代
     * 的包含块**，「相对视口」当场变成「相对这块画布」。抽成纯函数是为了让门禁钉住这条
     * 换算，别再靠肉眼在浏览器里对。
     *
     * @param {{x?: number, y?: number} | null} point 鼠标的视口坐标
     * @param {{left: number, top: number} | null} stageRect stage 的视口矩形（量不到就当原点）
     * @param {number} nudge 往右下让开鼠标几像素
     * @returns {{left: number, top: number}} 绝对定位用的坐标
     */
    function ghostStyle(point, stageRect, nudge) {
      const x = typeof point?.x === "number" ? point.x : 0;
      const y = typeof point?.y === "number" ? point.y : 0;
      const left = typeof stageRect?.left === "number" ? stageRect.left : 0;
      const top = typeof stageRect?.top === "number" ? stageRect.top : 0;
      return { left: x - left + nudge, top: y - top + nudge };
    }

    /** 从会话列表快照里选出当前 cwd。返回字符串——见 Workbench 里那条注释 */
    const selectCwd = (state) => pickWorkspace(state)?.cwd ?? "";
    /** 从会话列表快照里选出当前会话 id（子代理会话取父会话的） */
    const selectSessionId = (state) => pickWorkspace(state)?.sessionId ?? "";
    /** 从会话列表快照里选出当前会话的显示名 */
    const selectTitle = (state) => pickWorkspace(state)?.title ?? "";

    /**
     * 读布局存档。坏数据一律当没有——不该把工作台钉死在白屏上。
     *
     * **空树照读不误。** 用户把标签全关光是一个正当的状态，不是坏数据：读回来是一棵空树，
     * 外壳照着画空态（见 `Workbench` 里 `emptyTree` 那一段）。早先这里没有区分「坏档案」
     * 与「空档案」的概念，但那不是白屏的成因——白屏是画的那一侧不认空态。这里要守的是
     * 反过来的那条：**别因为一棵树是空的就把它当坏数据丢掉**，那会让「关光」变成「重置成
     * 默认布局」，用户明明是想清空。
     *
     * 读回来顺手 `normalizeLoaded` 一遍：修 `takeTab` 之前写下的老档案里那个指向幽灵标签
     * 的 `active`。只修产出侧不管存量，那些谎话会一路传到将来每一次拖拽与存档里。
     *
     * @param {any} layoutApi 布局算法模块（`/panes/layout.js`）
     * @returns {{ seed: number, tree: any } | null} 存档；没有或认不出时是 null
     */
    function readLayout(layoutApi) {
      try {
        const raw = window.localStorage.getItem(LAYOUT_KEY);
        if (raw === null) return null;
        const saved = JSON.parse(raw);
        if (saved === null || typeof saved !== "object") return null;
        const tree = saved.tree;
        // 形状认不出来就整份丢掉、重开默认布局——那比猜用户原本想要什么诚实
        if (tree === null || typeof tree !== "object") return null;
        if (tree.type !== "leaf" && tree.type !== "split") return null;
        return {
          seed: typeof saved.seed === "number" ? saved.seed : 1,
          tree: layoutApi?.normalizeLoaded?.(tree) ?? tree,
        };
      } catch {
        return null;
      }
    }

    /**
     * `conversation` 座里的空占位。
     *
     * 它**什么都不画**，唯一的作用是把宿主原生的对话页压掉——工作台真正的画布住
     * `shell.overlay`（理由见 `installWorkbench`）。三条硬规则照守：这一格仍然在让步链
     * 里，撑破了照样能把求解器搅进震荡。
     *
     * 这个占位是 `session-maybe` 作用域，**每换一次会话就被整个卸了重挂**——无所谓，
     * 它一个字节的状态都没有。
     *
     * @returns {any} 一个空 div
     */
    function WorkbenchSeat() {
      return h("div", { style: WORKBENCH_ROOT_STYLE, "data-panes-workbench-seat": "" });
    }

    /**
     * 工作台的画布，住 `shell.overlay`（root 作用域）。
     *
     * **位置靠量出来**：`renderSlot("conversation")` 的锚点是
     * `<div data-slot="conversation" style="display:contents">`，`data-slot` 是宿主公开
     * 稳定的寻址契约。但 `display: contents` 的元素**自身没有盒子、rect 恒为 0**，所以量
     * 的是它的 `parentElement`——那就是中列本体（AppFrame 里固定的那个 grid item，跨会话
     * 不重建）。坐标再减掉自己 `offsetParent`（宿主的 overlay 层）的原点，换成层内坐标。
     *
     * 跟随靠 `ResizeObserver` 盯中列：侧栏折叠是 grid track 的 transition，动画期间中列
     * 逐帧改宽，RO 逐帧回调；详情列开合、窗口缩放同理。另有一条 500ms 的巡逻——RO 只说
     * 尺寸，**中列这个节点要是被换掉了它一声不吭**，巡逻负责重新接线，顺便兜住「第一次
     * 渲染时锚点还没出现」。
     *
     * @param {any} props 框架标准 props（root 作用域：useSessions / useWorkspaces）
     * @returns {any} 一块绝对定位的画布
     */
    function WorkbenchOverlay(props) {
      const hostRef = React.useRef(null);
      const [box, setBox] = React.useState(null);

      React.useEffect(() => {
        let alive = true;
        let observer = null;
        let watched = null;

        const measure = () => {
          const own = hostRef.current;
          if (!alive || own === null || own === undefined || watched === null) return;
          // offsetParent 是宿主那层 .overlayLayer——中间隔着的 [data-slot] 锚点是
          // display: contents，当不了包含块，正好跳过
          const base = own.offsetParent ?? own.parentElement;
          if (base === null || base === undefined) return;
          const target = watched.getBoundingClientRect();
          const origin = base.getBoundingClientRect();
          const inset = stageInsets();
          const next = {
            left: target.left - origin.left + inset.left,
            top: target.top - origin.top + inset.top,
            width: Math.max(0, target.width - inset.left - inset.right),
            height: Math.max(0, target.height - inset.top - inset.bottom),
          };
          // 一样就别 setState：巡逻每 500ms 量一次，不挡一下就是每秒两次重渲染
          setBox((prev) =>
            prev !== null &&
            prev.left === next.left &&
            prev.top === next.top &&
            prev.width === next.width &&
            prev.height === next.height
              ? prev
              : next,
          );
        };

        const wire = () => {
          if (!alive) return;
          // 锚点 display: contents，量它等于量了个寂寞——要的是它的父节点，中列本体
          const column = document.querySelector(S["中列锚点"])?.parentElement ?? null;
          if (column === null) return; // 还没渲染出来，下一轮巡逻再来
          if (column !== watched) {
            if (observer !== null) observer.disconnect();
            watched = column;
            observer = new ResizeObserver(measure);
            observer.observe(column);
          }
          measure();
        };

        wire();
        const patrol = window.setInterval(wire, 500);
        window.addEventListener("resize", measure);
        return () => {
          alive = false;
          window.clearInterval(patrol);
          window.removeEventListener("resize", measure);
          if (observer !== null) observer.disconnect();
        };
      }, []);

      return h(
        "div",
        {
          ref: hostRef,
          style: box === null ? WORKBENCH_OVERLAY_HIDDEN : { ...WORKBENCH_OVERLAY_STYLE, ...box },
        },
        // 量出中列矩形之前不挂 stage：iframe 一挂就开始加载，让它在一个 0×0 的框里起步
        // 纯属白费；差的也就一帧
        box === null ? null : h(Workbench, props),
      );
    }

    /**
     * 装工作台：`shell.overlay` 画画布，`conversation` 座只放一个空占位。
     *
     * > **为什么不直接占 `conversation`。** 那个座是 `session-maybe` 作用域，而它的身份
     * > 只有一次「无会话 → 首个会话」的 adoption 能保住：**会话 A 换到会话 B 必然重挂**
     * > （宿主 `ui-renderer/src/client/scoped-slots.tsx:534-546` 的原话是
     * > "component-local state must not leak between sessions"，重挂那一行在同文件
     * > 562-591：`epoch += 1` 之后 `key={epoch}`）。作用域是声明方
     * > `ui-layout/src/client/index.ts:124` 定死的，注册方没有任何选项能关掉。
     * >
     * > 后果不是「状态丢了」这么轻：**每切一次会话，工作台里每一格 iframe 都整页重载**
     * > ——每个 iframe 都是一份完整的 DSH 前端。宿主自己的 `ConversationRoot` 靠把状态
     * > 全塞进按 sessionId 索引的 store 活下来，**这条路我们走不通**：iframe 重载是 DOM
     * > 级的事，store 存什么都救不回来。实测的表征是副标题两格全空——旧 iframe 报上来的
     * > `panes:session-title` 落到了新外壳的 `framesRef` 上，一个都认不出来。
     * >
     * > `shell.overlay` 是 **root 作用域**（同文件 `126`）、走 `RootEntry` 那条路，会话
     * > 怎么切都不重挂。布局树、标题板、`framesRef`、拖拽状态、每一格 iframe——全都天然
     * > 活着，一样都不用搬进 store。
     *
     * `ctx.slots.inject` 那两层都不能省——**座位只在声明它的那条 entry 挂载期间存在**，
     * 往一个没声明的座位注册是当场抛错，而这发生在 apply 期，整页只剩一句
     * "Failed to load plugins"。`inject` 会等它活过来再跑我们这段，owner 重挂载时还会
     * 重跑一遍。
     *
     * `conversation` 那边 `priority: -1` 仍是硬要求：single 座同优先级重复注册直接抛
     * `single slot "conversation" already has a registration at priority 0 —
     * register at a different priority to shadow it (lowest renders)`。
     * **不重新声明子座**：占用者本来可以声明输入 / 会话 / hero 那几个，但工作台一个都不
     * 需要——声明了就得管。
     *
     * `shell.overlay` 是 list 座、加法语义：给一个自己的 `id` 摆在宿主那几项旁边，不顶掉
     * 任何人。
     *
     * @param {any} ctx 客户端根上下文
     */
    function installWorkbench(ctx) {
      injectWorkbenchStyle();
      ctx.slots.inject("conversation", () =>
        ctx.slots.register({ name: "conversation", priority: -1 }, WorkbenchSeat),
      );
      ctx.slots.inject("shell.overlay", () => [
        ctx.slots.register(
          { name: "shell.overlay", id: "god-panes-workbench", order: 0, label: () => "窗格工作台" },
          WorkbenchOverlay,
        ),
      ]);
    }

    /**
     * 进窗格模式。
     *
     * @param {any} ctx 客户端根上下文
     * @param {{ column?: string, viewIndex?: number, hideHeader?: boolean,
     *           openDetails?: boolean, selfCheck?: boolean }} mode 这一格的取值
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
      if (mode.viewIndex !== undefined) {
        selectViewByIndex(mode.viewIndex);
        // 视图选择按会话存，换到没选过轨迹的会话就回落成对话——挂个常驻的盯守，
        // 页签一旦不是选中态就点回来
        installViewFollow(ctx, mode.viewIndex);
      }
    }

    /**
     * 客户端 cordis 对未声明的服务是**抛错**、不是给 undefined，所以要碰的服务必须列全。
     *
     * **`paneViews` 刻意不在这张表里。** 整插件级的 `inject` 是**等待语义**：panes 的
     * client 半没起来（没装、版本旧、attach 顺序在后）时整个 fiber 会静默 PENDING，
     * 连对话 / 轨迹那几格的裁切都不生效——为一个「有更好，没有也能用」的服务赔上全部
     * 能力，不划算。局部 `ctx.inject(["paneViews"], …)` 的语义正好：服务缺席时那段回调
     * 根本不跑，组件形态窗格只是不出现。
     */
    exports.inject = ["slots", "sessions", "layout"];

    /**
     * @param {any} ctx 客户端根上下文
     */
    exports.apply = (ctx) => {
      // 底栏的官方图标风样式，裸页面与工作台都用，无条件注入一次
      injectFooterBarStyle();

      const paneKind = new URLSearchParams(window.location.search).get("pane");

      // 组件形态窗格的镜子接上服务。**局部注入**：`paneViews` 不在场时这段回调根本不跑，
      // 镜子保持空清单——组件形态窗格只是不出现，别的能力一件不少
      ctx.inject(["paneViews"], (scoped) => {
        scoped.effect(
          () => viewHub.attach(scoped.paneViews),
          "god-pane-native-views: 跟住组件形态窗格清单",
        );
      });

      if (paneKind === WORKBENCH_KIND) {
        // 工作台页：左边就是原生侧栏本体，底栏挂模式切换钮（这一页它叫「标准界面」、
        // 切回 `/`）与全页唯一那枚「＋ 打开其他服务」
        registerFooterBar(ctx, true);
        installWorkbench(ctx);
        return;
      }
      if (paneKind === null) {
        registerFooterBar(ctx, false);
        // 普通界面把「第三方业务窗格」挂成「对话 / 轨迹」旁边的原生视图页签，
        // 优先组件形态、没有组件才 iframe。见 registerNativeViews
        registerNativeViews(ctx);
        return;
      }
      const paneMode = PANE_MODES[paneKind];
      if (paneMode !== undefined) installPaneMode(ctx, paneMode);
    };

    /**
     * 调试出口，同时也是门禁摸得到这些纯函数的**唯一**入口。
     *
     * 这个文件是手写的模块表条目：整份代码住在一个 factory 闭包里，除了 `exports` 那三样
     * 没有任何外部可见的符号。而工作台里最该单独测的恰恰是几段纯逻辑——两种形态怎么合并、
     * cwd 变了发几条消息、内容层的孩子怎么排序。把它们挂在这里，浏览器控制台里也能直接问
     * 「此刻合并出来的清单长什么样」，比翻编译产物快（同款做法见 god-slot-probe 的
     * `window.__slotProbe`）。
     *
     * 只挂**纯函数**：有状态的东西（布局树、iframe 登记处）住在 React 组件里，从这里够
     * 不着，也不该够得着。
     */
    window.__godPanesWorkbench = {
      mergeKinds,
      createWorkspaceSync,
      greetFrame,
      // 侧栏那枚「＋」跟画布之间的信号线：门禁靠它验「按下真的会开弹窗」
      workbenchBus,
      OPEN_PICKER,
      createViewHub,
      createTitleBoard,
      computeLayout,
      paneSrc,
      readLayout,
      orderTabs,
      pickWorkspace,
      hintStyle,
      stageInsets,
      GAP,
      // 「＋」弹窗那两段纯逻辑：过滤与 ↑↓ 回绕
      filterKinds,
      stepCurrent,
      KindPickerBody,
      ghostStyle,
      resolveIcon,
      passedThreshold,
      DRAG_THRESHOLD,
      routeSessionTitle,
      // 一个格子里画什么全在这一个组件里判（三类内容各走各的），而它**没有 hook**——
      // 门禁可以当普通函数直接调，验「组件形态拿到的 props 是不是那几样」
      PaneContent,
      // 同理：一枚标签也没有 hook，门禁直接调它验副标题渲不渲染
      PaneTab,
    };

    return module.exports;
  },
});
