// Paths as the page meets them: the conversation's folder is absolute as its system writes it, files in it are relative
// with "/". What a path is follows from its form ("/…", "C:\\…", "\\\\server\\…"), never from the system the page runs on.
const drive = /^(?:[A-Za-z]:[\\/]|\\\\)/;
export const isAbsolutePath = (path: string) => path.startsWith("/") || drive.test(path);
const bare = (folder: string) => folder.replace(drive.test(folder) ? /[\\/]+$/ : /\/+$/, "");

/** `path` relative to the folder `cwd`, when it lies in it; a relative path is one already. */
export function insideFolder(cwd: string | undefined, path: string): string | undefined {
  const root = bare(cwd ?? "");
  if (!drive.test(cwd ?? "")) return isAbsolutePath(path) ? root && path.startsWith(root + "/") ? path.slice(root.length + 1) : undefined : path;
  const [folder, file] = [root, path].map((text) => text.replaceAll("\\", "/"));
  if (!isAbsolutePath(path)) return file;
  return file.toLowerCase().startsWith(folder.toLowerCase() + "/") ? file.slice(folder.length + 1) : undefined;
}
/** The whole path of a file of the folder `cwd`, as its system writes it. */
export function fullPath(cwd: string | undefined, path: string) {
  if (isAbsolutePath(path) || !cwd) return path;
  return drive.test(cwd) ? bare(cwd) + "\\" + path.replaceAll("/", "\\") : bare(cwd) + "/" + path;
}
/** The folder as the path of an address: "/C:/Users/…". */
export const urlPath = (cwd: string | undefined) => { const root = bare(cwd ?? ""); return drive.test(cwd ?? "") ? "/" + root.replaceAll("\\", "/") : root; };
/** The last part of a path: a file's or a folder's name. */
export const nameOf = (path: string) => path.split(drive.test(path) ? /[\\/]/ : "/").filter(Boolean).at(-1) ?? path;
/** A link to "C:\\…" in the folder, as one relative to it: in an address "C:" would be a scheme. Others stay as they are. */
export function linkTarget(cwd: string | undefined, url: string) {
  try {
    const path = decodeURIComponent(url), inside = drive.test(path) ? insideFolder(cwd, path) : undefined;
    return inside === undefined ? url : encodeURI(inside);
  } catch { return url; }
}
