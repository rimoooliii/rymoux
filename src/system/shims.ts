// Programs that npm and the like install on Windows are small .cmd files that start the real one. Windows runs such a file
// only through cmd, which would read the arguments a second time; so Rymoux starts what the file points at.

/** The script or program a .cmd starts, relative to the folder the .cmd is in. The formats of npm, pnpm, yarn and npm's
 * own npm.cmd all name it after %~dp0 or %dp0%, last. */
export function shimTarget(text: string): string | undefined {
  return [...text.matchAll(/%(?:~dp0|dp0%)\\?([^"%*\r\n]+?\.(?:[cm]?js|exe))(?=")/gi)].map(([, path]) => path)
    .filter((path) => !/(?:^|\\)node\.exe$/i.test(path)).at(-1);
}
