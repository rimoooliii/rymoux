interface MessageHandler<Input, Output> { postMessage(input: Input): Promise<Output> }

/** A line of text on a page: its box in points from the top left corner, and how far the page is turned (0, 90, 180, 270). */
export type PdfLine = [text: string, x: number, y: number, width: number, height: number, turned: number];

type DesktopWindow = Window & {
  webkit?: { messageHandlers?: {
    chooseWorkspace?: MessageHandler<string, string | null>;
    /** The paths of the files just dropped on the window (a web page only gets their contents). */
    droppedFiles?: MessageHandler<null, string[]>;
    /** PDF pages, drawn by the system. `open`: the file in base64. */
    pdf?: MessageHandler<{ open: string }, { id: string; pages: [width: number, height: number][] }>
      & MessageHandler<{ id: string; page: number; width: number }, string> & MessageHandler<{ id: string; text: number }, PdfLine[]> & MessageHandler<{ close: string }, null>;
    /** Dictation in other programs: whether it is switched on, and whether the system allows it. */
    dictationElsewhere?: MessageHandler<"status" | boolean, { on: boolean; allowed: boolean }>;
    /** Its small window (float.tsx), to the program that is written in. */
    float?: MessageHandler<Record<string, unknown>, unknown>;
    /** The interface language, for the menus and notifications. */
    language?: MessageHandler<"zh" | "en", null>;
  } };
};

export function desktopHandlers() {
  return typeof window === "undefined" ? undefined : (window as DesktopWindow).webkit?.messageHandlers;
}
