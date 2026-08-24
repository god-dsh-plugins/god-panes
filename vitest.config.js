import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // DSH 沙箱（Windows 受限令牌）禁命名管道，Node 子进程默认 stdio:"pipe" 的 spawn 必撞
    // EPERM。两层防护（缺一不可，改 script 或 pool 前先读这段）：
    // 1. 跑法必须带 `--configLoader=native`（见 package.json test script）：vite 8 默认
    //    bundle config 时 Windows 上无条件 exec("net use") 探测网络驱动器，受限令牌下
    //    同步抛 EPERM、config 都加载不起来；native 走 Node 原生 import，绕开该探测。
    // 2. `pool: "threads"`：vitest 默认 forks pool 硬编码 stdio:"pipe" fork worker，受限
    //    令牌下同样 EPERM；threads pool 走 worker_threads、不 spawn 进程。别改回 forks。
    pool: "threads",
    // 拆分初期成员还没搬入测试文件；空跑也要过门禁（vitest 默认无测试文件 exit 1）
    passWithNoTests: true,
  },
});
