interface MessageHandler<Input, Output> { postMessage(input: Input): Promise<Output> }

type DesktopWindow = Window & {
  webkit?: { messageHandlers?: {
    chooseWorkspace?: MessageHandler<string, string | null>;
    deepseekKey?: MessageHandler<"status" | "unlock" | { key: string | null }, boolean>;
    /** The paths of the files just dropped on the window (a web page only gets their contents). */
    droppedFiles?: MessageHandler<null, string[]>;
    companion?: MessageHandler<"status" | boolean, boolean>;
    /** The interface language, for the menus and notifications. */
    language?: MessageHandler<"zh" | "en", null>;
  } };
};

export function desktopHandlers() {
  return typeof window === "undefined" ? undefined : (window as DesktopWindow).webkit?.messageHandlers;
}
