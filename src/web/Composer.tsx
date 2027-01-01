import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useVoice } from "./useVoice.js";
import { pageSystem } from "../system/page.js";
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

export function Composer({ voiceKey, visible = true, interject, sessionId, quoted, draft, files, update, attach, removeFile, submit, stop, running, queued, disabled, children, notice, context,
  leftControls, focusToken, placeholder = say("回复…") }: {
  voiceKey?: string; visible?: boolean; interject?: boolean; sessionId?: string; quoted?: boolean; draft: string; files: File[]; update: (value: string) => void; attach: (files: File[]) => void;
  removeFile: (index: number) => void; submit: () => void; stop: () => void; running: boolean; queued?: boolean;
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
  const voice = useVoice(voiceKey, visible, disabled, draft, update, input, composing);
  const micLabel = voice.recording ? say("停止录音（右 Ctrl）") : say("语音输入（右 Ctrl）");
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
    const automatic = Math.min(height, Math.round(window.innerHeight * 0.4));
    const maximum = pageSystem.composerFraction > .4 ? window.innerHeight * pageSystem.composerFraction : automatic;
    heightLimit.current = limit === undefined ? undefined : Math.max(minimum, Math.min(maximum, limit));
    box.parentElement!.toggleAttribute("data-manual", limit !== undefined);
    box.style.height = (heightLimit.current ?? automatic) + "px";
    box.scrollTop = scroll;
    setAdjustable(height > minimum + 1 || pageSystem.composerFraction > .4);
  }
  useLayoutEffect(() => {
    if (!draft && !drag.current) heightLimit.current = undefined;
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
  useLayoutEffect(() => { if (pageSystem.composerFraction > .4) resetHeight(); }, [sessionId]);
  function resetHeight() {
    heightLimit.current = undefined;
    resize();
  }
  return <footer className="composer-area" data-session-id={sessionId}>
    {pageSystem.composerFraction > .4 ? <div className="composer-notices">{notice}</div> : notice}
    <form className={"composer" + (running ? " busy" : "")} onSubmit={(event) => { event.preventDefault(); if (voice.submit() && (!running || pageSystem.command) && !queued && !disabled) submit(); }}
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
      {voiceKey && (voice.status || voice.failed || voice.restore || voice.error) && <div role="status" className="queued-note voice-note">
        {voice.recording && <span className="voice-dot" />}
        {voice.status && <span>{voice.status}</span>}
        {voice.failed ? <>
          <span>{voice.failed}</span>
          <button type="button" onClick={voice.retry}>{say("重试")}</button>
          <button type="button" onClick={voice.discard}>{say("丢弃")}</button>
        </> : voice.error || (voice.restore && <button type="button" onClick={voice.restore}>
          <Icon name={voice.restored ? "redo" : "undo"} inline /> {voice.restored ? say("取消还原") : say("还原")}
        </button>)}
      </div>}
      {context}
      {!!files.length && <div className="attachments">{files.map((file, index) => <div className="file" key={file.name + index}>
        <Preview file={file} /><span>{file.name}</span><button type="button" aria-label={say("移除 {name}", { name: file.name })} onClick={() => removeFile(index)}><Icon name="close" size={13} /></button>
      </div>)}</div>}
      <textarea ref={input} rows={1} aria-label={say("消息")} placeholder={running ? interject ? say("随时输入，按 Enter 插话…") : pageSystem.command ? say("继续输入，按 Enter 排队…") : say("正在回复…") : placeholder} value={draft}
        onChange={(event) => { voice.change(event.target.value); update(event.target.value); }}
        onCompositionStart={() => { composing.current = true; }}
        onCompositionEnd={(event) => { composing.current = false; voice.resume(); compositionEnd.current = event.timeStamp; }}
        onKeyUp={() => { compositionEnd.current = -Infinity; }}
        onBlur={() => { composing.current = false; voice.resume(); compositionEnd.current = -Infinity; }}
        onPaste={(event) => { if (event.clipboardData.files.length) { event.preventDefault(); attach(Array.from(event.clipboardData.files)); } }}
        onKeyDown={(event) => {
          if (event.key !== "Enter" || event.shiftKey) return;
          if (composing.current || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
          event.preventDefault();
          // WebKit can dispatch compositionend just before the confirming Enter, in the same keystroke.
          if (event.repeat || event.timeStamp - compositionEnd.current < 50) return;
          if (voice.submit() && (!running || pageSystem.command) && !queued && !disabled) submit();
        }} />
      <div className="composer-bar">
        <input ref={chooser} type="file" hidden multiple onChange={(event) => {
          attach(Array.from(event.currentTarget.files ?? [])); event.currentTarget.value = "";
        }} />
        <div className="composer-tools">
          <button type="button" className="attach" title={say("添加附件或截图")} aria-label={say("添加附件")} disabled={(running && !interject) || disabled} onClick={() => chooser.current?.click()}><Icon name="plus" size={17} /></button>
          {leftControls}
        </div>
        <div className="composer-actions">
          {children}
          {voiceKey && <button type="button" className="icon-button voice-button" aria-label={micLabel} title={micLabel}
            aria-pressed={voice.recording} disabled={voice.disabled} onMouseDown={event => event.preventDefault()} onClick={voice.toggle}>
            <Icon name={voice.recording ? "stop" : "mic"} size={16} />
          </button>}
          {pageSystem.command && running && !queued && (draft.trim() || files.length || quoted) && <button type="submit" className="queue-next" disabled={disabled || voice.locked}>{interject ? say("插话") : say("排队")}</button>}
          {running ? <button type="button" className="send stop" aria-label={say("停止")} title={say("停止")} onClick={stop}><Icon name="stop" size={14} /></button>
            : <button type="submit" className="send" aria-label={say("发送")} title={say("发送（Enter，Shift + Enter 换行）")} disabled={queued || voice.locked || (!draft.trim() && !files.length && !quoted) || disabled}><Icon name="arrowUp" size={17} /></button>}
        </div>
      </div>
    </form>
  </footer>;
}
