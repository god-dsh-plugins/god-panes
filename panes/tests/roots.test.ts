/**
 * 文件类窗格合法根集合（多根白名单）的门禁。
 *
 * 这是「跟随会话」的安全地基：文件类窗格的服务端路由收到 root 参数后在这里查，
 * 合法与否**以这份集合为准、不是请求自证**（威胁模型见 roots.ts 头部）。
 */

import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createKnownRoots } from "../node/panes/roots.ts";

let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "panes-roots-test-"));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("初始根", () => {
  it("构造时传入的根一进来就是合法的", () => {
    const roots = createKnownRoots([root]);
    expect(roots.isKnown(root)).toBe(true);
  });

  it("构造时传不存在的目录会被静默丢掉——白名单里不该有死根", () => {
    const roots = createKnownRoots([join(root, "no-such-dir")]);
    expect(roots.list()).toEqual([]);
  });
});

describe("admit 登记", () => {
  it("登记一个存在的目录后，它就是合法根", () => {
    const child = join(root, "child");
    mkdirSync(child);
    const roots = createKnownRoots([]);
    const canon = roots.admit(child);
    expect(canon).not.toBeNull();
    expect(roots.isKnown(child)).toBe(true);
  });

  it("admit 不存在的目录返回 null、且不进白名单", () => {
    const roots = createKnownRoots([]);
    expect(roots.admit(join(root, "missing"))).toBeNull();
    expect(roots.list()).toEqual([]);
  });

  it("空串与空白一律拒绝", () => {
    const roots = createKnownRoots([]);
    expect(roots.admit("")).toBeNull();
    expect(roots.admit("   ")).toBeNull();
  });

  it("重复登记幂等——同一个根只占一格", () => {
    const roots = createKnownRoots([]);
    roots.admit(root);
    roots.admit(root);
    expect(roots.list()).toHaveLength(1);
  });
});

describe("isKnown 校验", () => {
  it("没登记过的根不是合法根", () => {
    const roots = createKnownRoots([]);
    expect(roots.isKnown(join(root, "whatever"))).toBe(false);
  });

  it("存在但没登记的目录照样不是合法根——合法由登记决定，不由存在决定", () => {
    const dir = join(root, "exists-but-not-admitted");
    mkdirSync(dir);
    const roots = createKnownRoots([]);
    expect(roots.isKnown(dir)).toBe(false);
  });

  it("前缀相同的兄弟目录不算同一根——work 与 work-other 是两个根", () => {
    const a = join(root, "work");
    const b = join(root, "work-other");
    mkdirSync(a);
    mkdirSync(b);
    const roots = createKnownRoots([a]);
    expect(roots.isKnown(a)).toBe(true);
    expect(roots.isKnown(b)).toBe(false);
  });

  it("list 只列登记过的根", () => {
    const child = join(root, "c");
    mkdirSync(child);
    const roots = createKnownRoots([root]);
    roots.admit(child);
    expect(roots.list().sort()).toEqual([resolve(root), child].sort());
  });
});
