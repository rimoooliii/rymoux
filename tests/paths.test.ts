import { posix, win32 } from "node:path";
import { describe, expect, test } from "vitest";
import { fullPath, insideFolder, isAbsolutePath, linkTarget, nameOf, urlPath } from "../src/web/paths.js";

describe("the page's paths follow their own form", () => {
  test("a Mac folder", () => {
    const cwd = "/Users/me/book/";
    expect(insideFolder(cwd, "/Users/me/book/a b/c.py")).toBe("a b/c.py");
    expect(insideFolder(cwd, "/Users/me/bookshelf/c.py")).toBeUndefined();
    expect(insideFolder(cwd, "src/c.py")).toBe("src/c.py");
    expect(insideFolder(cwd, "odd\\name.py")).toBe("odd\\name.py");
    expect(insideFolder(undefined, "/x/c.py")).toBeUndefined();
    expect(fullPath(cwd, "src/c.py")).toBe("/Users/me/book/src/c.py");
    expect(urlPath(cwd)).toBe("/Users/me/book");
    expect(linkTarget(cwd, "/Users/me/book/c.py")).toBe("/Users/me/book/c.py");
    expect([nameOf("/Users/me/book"), nameOf("/")]).toEqual(["book", "/"]);
  });
  test("a Windows folder: either slash, any case, a drive, a share, Chinese and spaces", () => {
    const cwd = "C:\\Users\\me\\我的 书";
    for (const path of ["C:\\Users\\me\\我的 书\\src\\a.py", "c:/users/ME/我的 书/src/a.py", "src\\a.py", "src/a.py"]) expect(insideFolder(cwd, path)).toBe("src/a.py");
    expect(insideFolder(cwd, "D:\\Users\\me\\我的 书\\a.py")).toBeUndefined();
    expect(insideFolder(cwd, "C:\\Users\\me\\我的 书架\\a.py")).toBeUndefined();
    expect(insideFolder("\\\\server\\share\\book", "\\\\server\\share\\book\\a.py")).toBe("a.py");
    expect(insideFolder("C:\\", "C:\\a.py")).toBe("a.py");
    expect(fullPath(cwd, "src/a.py")).toBe("C:\\Users\\me\\我的 书\\src\\a.py");
    expect(fullPath(cwd, "D:/x.pdf")).toBe("D:/x.pdf");
    expect(urlPath("C:\\Users\\me\\book")).toBe("/C:/Users/me/book");
    expect(linkTarget(cwd, "C:%5CUsers%5Cme%5C%E6%88%91%E7%9A%84%20%E4%B9%A6%5Csrc%5Ca.py:12")).toBe("src/a.py:12");
    expect(linkTarget(cwd, "https://example.com/C:/x")).toBe("https://example.com/C:/x");
    expect([nameOf(cwd), nameOf("C:/x/a.py")]).toEqual(["我的 书", "a.py"]);
  });
  test("what counts as absolute agrees with Node on both systems", () => {
    for (const path of ["/a", "a/b", "./a", "../a"]) expect(isAbsolutePath(path)).toBe(posix.isAbsolute(path));
    for (const path of ["C:\\a", "C:/a", "\\\\server\\share", "a\\b", "C:a"]) expect(isAbsolutePath(path)).toBe(win32.isAbsolute(path));
  });
});
