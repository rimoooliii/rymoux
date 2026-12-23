import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Icon } from "./Icon.js";
import { ImageAttachment } from "./Figure.js";
import { say } from "../i18n/index.js";

function Preview({ file }: { file: File }) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    if (!file.type.startsWith("image/")) return;
    const preview = URL.createObjectURL(file);
    setUrl(preview);
    return () => URL.revokeObjectURL(preview);
  }, [file]);
  return url ? <ImageAttachment src={url} name={file.name} /> : <Icon name="paperclip" inline />;
}

export function Composer({ sessionId, quoted, draft, files, update, attach, removeFile, submit, stop, running, disabled, children, notice, context,
  leftControls, focusToken, placeholder = say("回复…") }: {
  sessionId?: string; quoted?: boolean; draft: string; files: File[]; update: (value: string) => void; attach: (files: File[]) => void;
  removeFile: (index: number) => void; submit: () => void; stop: () => void; running: boolean;
  disabled: boolean; children: ReactNode; notice?: ReactNode; context?: ReactNode;
  leftControls?: ReactNode; focusToken?: number; placeholder?: string;
}) {
  const chooser = useRef<HTMLInputElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const [adjustable, setAdjustable] = useState(false);
  const heightLimit = useRef<number | undefined>(undefined);
  const drag = useRef<{ y: number; height: number } | null>(null);
  const composing = useRef(false);
  const compositionEnd = useRef(-Infinity);
  useEffect(() => { input.current?.focus(); }, [sessionId]);
  useEffect(() => {
    if (!focusToken) return;
    const box = input.current;
    box?.focus();
    box?.setSelectionRange(box.value.length, box.value.length);
  }, [focusToken]);
  function resize(limit = heightLimit.current) {
    const box = input.current;
    if (!box?.clientWidth) return;
    const scroll = box.scrollTop;
    box.style.height = "auto";
    const minimum = box.offsetHeight;
    const height = box.scrollHeight;
    const maximum = Math.min(height, Math.round(window.innerHeight * 0.4));
    heightLimit.current = limit === undefined ? undefined : Math.max(minimum, Math.min(maximum, limit));
    box.style.height = (heightLimit.current ?? maximum) + "px";
    box.scrollTop = scroll;
    setAdjustable(height > minimum + 1);
  }
  useLayoutEffect(() => {
    if (!draft) heightLimit.current = undefined;
    resize();
  }, [draft]);
  useLayoutEffect(() => {
    const box = input.current!;
    let width = box.clientWidth;
    const adjust = () => resize();
    const observer = new ResizeObserver(() => {
      if (box.clientWidth !== width) { width = box.clientWidth; resize(); }
    });
    observer.observe(box.parentElement!);
    window.addEventListener("resize", adjust);
    return () => { observer.disconnect(); window.removeEventListener("resize", adjust); };
  }, []);
  function resetHeight() {
    heightLimit.current = undefined;
    resize();
  }
  return <footer className="composer-area" data-session-id={sessionId}>
    {notice}
    <form className={"composer" + (running ? " busy" : "")} onSubmit={(event) => { event.preventDefault(); if (!running && !disabled) submit(); }}
      onDragOver={(event) => { if (event.dataTransfer.types.includes("Files")) event.preventDefault(); }}
      onDrop={(event) => { if (event.dataTransfer.files.length) { event.preventDefault(); attach(Array.from(event.dataTransfer.files)); } }}>
      {adjustable && <div className="composer-resize" role="separator" aria-label={say("调整输入框高度")} tabIndex={0}
        title={say("上下拖动调整输入框，双击恢复自动高度")} onDoubleClick={resetHeight}
        onPointerDown={event => {
          if (event.button !== 0) return;
          event.preventDefault();
          event.currentTarget.setPointerCapture(event.pointerId);
          drag.current = { y: event.clientY, height: input.current!.offsetHeight };
        }}
        onPointerMove={event => { if (drag.current) resize(drag.current.height + drag.current.y - event.clientY); }}
        onLostPointerCapture={() => { drag.current = null; }}
        onKeyDown={event => {
          if (event.key === "Enter") resetHeight();
          if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
          event.preventDefault();
          const box = input.current!;
          resize(box.offsetHeight + parseFloat(getComputedStyle(box).lineHeight) * (event.key === "ArrowUp" ? 1 : -1));
        }} />}
      {context}
      {!!files.length && <div className="attachments">{files.map((file, index) => <div className="file" key={file.name + index}>
        <Preview file={file} /><span>{file.name}</span><button type="button" aria-label={say("移除 {name}", { name: file.name })} onClick={() => removeFile(index)}><Icon name="close" size={13} /></button>
      </div>)}</div>}
      <textarea ref={input} rows={1} aria-label={say("消息")} placeholder={running ? say("正在回复…") : placeholder} value={draft}
        onChange={(event) => update(event.target.value)}
        onCompositionStart={() => { composing.current = true; }}
        onCompositionEnd={(event) => { composing.current = false; compositionEnd.current = event.timeStamp; }}
        onKeyUp={() => { compositionEnd.current = -Infinity; }}
        onBlur={() => { composing.current = false; compositionEnd.current = -Infinity; }}
        onPaste={(event) => { if (event.clipboardData.files.length) { event.preventDefault(); attach(Array.from(event.clipboardData.files)); } }}
        onKeyDown={(event) => {
          if (event.key !== "Enter" || event.shiftKey) return;
          if (composing.current || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
          event.preventDefault();
          // WebKit can dispatch compositionend just before the confirming Enter, in the same keystroke.
          if (event.repeat || event.timeStamp - compositionEnd.current < 50) return;
          if (!running && !disabled) submit();
        }} />
      <div className="composer-bar">
        <input ref={chooser} type="file" hidden multiple onChange={(event) => {
          attach(Array.from(event.currentTarget.files ?? [])); event.currentTarget.value = "";
        }} />
        <div className="composer-tools">
          <button type="button" className="attach" title={say("添加附件或截图")} aria-label={say("添加附件")} disabled={running || disabled} onClick={() => chooser.current?.click()}><Icon name="plus" size={17} /></button>
          {leftControls}
        </div>
        <div className="composer-actions">
          {children}
          {running ? <button type="button" className="send stop" aria-label={say("停止")} title={say("停止")} onClick={stop}><Icon name="stop" size={14} /></button>
            : <button type="submit" className="send" aria-label={say("发送")} title={say("发送（Enter，Shift + Enter 换行）")} disabled={(!draft.trim() && !files.length && !quoted) || disabled}><Icon name="arrowUp" size={17} /></button>}
        </div>
      </div>
    </form>
  </footer>;
}
