interface MessageHandler<Input, Output> { postMessage(input: Input): Promise<Output> }

type DesktopWindow = Window & {
  webkit?: { messageHandlers?: {
    chooseWorkspace?: MessageHandler<string, string | null>;
    deepseekKey?: MessageHandler<"status" | "unlock" | { key: string | null }, boolean>;
    /** The paths of the files just dropped on the window (a web page only gets their contents). */
    droppedFiles?: MessageHandler<null, string[]>;
    /** The interface language, for the menus and notifications. */
    language?: MessageHandler<"zh" | "en", null>;
  } };
};

export function desktopHandlers() {
  return typeof window === "undefined" ? undefined : (window as DesktopWindow).webkit?.messageHandlers;
}

/** Register work the desktop window must wait for before it closes. */
export function beforeQuit(save: (signal: AbortSignal) => Promise<void>) {
  const listener = (event: Event) => {
    const { wait, signal } = (event as CustomEvent<{ wait: Promise<void>[]; signal: AbortSignal }>).detail;
    wait.push(save(signal));
  };
  window.addEventListener("rymoux:before-quit", listener);
  return () => window.removeEventListener("rymoux:before-quit", listener);
}
