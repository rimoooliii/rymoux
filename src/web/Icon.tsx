import type { SVGProps } from "react";
import {
  BookOpen, ArrowDown, ArrowUp, Check, ChevronLeft, ZoomOut, CircleCheck, Circle, ListChecks, ChevronDown, ChevronRight, ChevronUp, FileDiff, GitBranch, CodeXml, Copy, Download, Ellipsis, Eye, FilePen, Folder, FolderInput, FolderOpen, Hand, History,
  Info, Lock, Maximize2, MessageSquareQuote, Mic, PanelLeft, PanelRight, Play, Paperclip, Pencil, Pin, PinOff, Plus, Power, RotateCcw, Search, Settings, ShieldCheck,
  ScrollText, SquarePen, SquareTerminal, Square, Trash2, ChevronsLeft, ChevronsRight, Undo2, Redo2, Upload, UserRound, Wrench, X, Zap, ZoomIn,
} from "lucide-react";

/** Two robots, one behind the other: several agents at work. */
function Robots({ size, ...rest }: SVGProps<SVGSVGElement> & { size?: number }) {
  return <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" {...rest}>
    <rect x="2" y="9.5" width="13" height="10.5" rx="3" /><path d="M8.5 9.5v-3M6.3 14v1.6M10.7 14v1.6" />
    <path d="M11.8 6.4a2.8 2.8 0 0 1 2.6-1.9h4.8A2.8 2.8 0 0 1 22 7.3v5.4a2.8 2.8 0 0 1-2.8 2.8h-.8M16.8 4.5V2M18.2 9.2v1.6" />
  </svg>;
}

const icons = {
  book: BookOpen, arrowUp: ArrowUp, arrowDown: ArrowDown, circle: Circle, circleCheck: CircleCheck, select: ListChecks, check: Check, chevron: ChevronDown, chevronUp: ChevronUp, chevronRight: ChevronRight, chevronLeft: ChevronLeft, copy: Copy, dots: Ellipsis,
  edit: Pencil, folder: Folder, folderOpen: FolderOpen, move: FolderInput, gear: Settings, info: Info, lock: Lock, panel: PanelLeft,
  paperclip: Paperclip, persona: UserRound, pin: Pin, unpin: PinOff, plus: Plus, retry: RotateCcw, compose: SquarePen,
  search: Search, stop: Square, play: Play, terminal: SquareTerminal, foldMain: ChevronsLeft, showMain: ChevronsRight, undo: Undo2, redo: Redo2, trash: Trash2, wrench: Wrench, side: PanelRight, close: X, quote: MessageSquareQuote,
  mic: Mic, code: CodeXml, download: Download, zoom: ZoomIn, zoomOut: ZoomOut, larger: Maximize2, history: History, power: Power,
  readOnly: Eye, manual: Hand, edits: FilePen, auto: Zap, shield: ShieldCheck, diff: FileDiff, branch: GitBranch, agents: Robots, spec: ScrollText, upload: Upload,
};
export type IconName = keyof typeof icons;

export function Icon({ name, size = 16 }: { name: IconName; size?: number; inline?: boolean }) {
  const Glyph = icons[name];
  return <Glyph className="icon" size={size} strokeWidth={1.6} aria-hidden="true" />;
}
