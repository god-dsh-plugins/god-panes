import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // 拆分初期成员还没搬入测试文件；空跑也要过门禁（vitest 默认无测试文件 exit 1）
    passWithNoTests: true,
  },
});
