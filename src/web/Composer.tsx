import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Icon } from "./Icon.js";
import { flushSync } from "react-dom";
import { joined, useDictation } from "./dictation.js";
import { api } from "./api.js";
import { ImageAttachment } from "./Figure.js";
import { builtIn, inLanguage, say } from "../i18n/index.js";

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

/** A pasted picture comes without a name of its own. */
const named = (file: File) => /^image\.\w+$/i.test(file.name)
  ? new File([file], "screenshot-" + new Date().toTimeString().slice(0, 8).replaceAll(":", "") + file.name.slice(5).toLowerCase(), { type: file.type }) : file;
export function Composer({ sessionId, quoted, draft, files, update, attach, removeFile, submit, stop, running, waiting, disabled, children, notice, context,
  leftControls, focusToken, placeholder = say("回复…"), speech }: {
  sessionId?: string; quoted?: boolean; draft: string; files: File[]; update: (value: string) => void; attach: (files: File[]) => void;
  removeFile: (index: number) => void; submit: () => void; stop: () => void; running: boolean;
  /** Submitted during a reply: goes out when the tool at work has ended. */
  waiting?: boolean;
  disabled: boolean; children: ReactNode; notice?: ReactNode; context?: ReactNode;
  leftControls?: ReactNode; focusToken?: number; placeholder?: string;
  /** Speaking instead of typing, where the agent can write it down (`on`), worded in the end as `polish` says. */
  speech: { draft?: string; unwritten?: ArrayBuffer[]; polish?: { id: string; name: string }; on: boolean; visible: boolean; report: (reason: unknown) => void };
}) {
  const chooser = useRef<HTMLInputElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const [long, setLong] = useState(false);
  /** The height the user pulled the box to; without one it grows with its text, up to two fifths of the window. */
  const pulled = useRef<number | undefined>(undefined);
  const drag = useRef<{ y: number; height: number } | null>(null);
  const composing = useRef(false);
  const compositionEnd = useRef(-Infinity);
  const held = useRef<[text: string, said: string][]>([]);
  useEffect(() => { input.current?.focus(); }, [sessionId]);
  useEffect(() => {
    if (!focusToken) return;
    const box = input.current;
    box?.focus();
    box?.setSelectionRange(box.value.length, box.value.length);
  }, [focusToken]);
  function resize(wanted = pulled.current) {
    const box = input.current;
    if (!box?.clientWidth) return;
    const scroll = box.scrollTop;
    box.style.height = "auto";
    const one = box.offsetHeight, height = box.scrollHeight;
    pulled.current = wanted === undefined ? undefined : Math.round(Math.max(one, Math.min(window.innerHeight * 0.75, wanted)));
    box.style.height = (pulled.current ?? Math.min(height, Math.round(window.innerHeight * 0.4))) + "px";
    box.scrollTop = scroll;
    setLong(height > one + 1 || pulled.current !== undefined);
  }
  useLayoutEffect(() => {
    if (!draft) pulled.current = undefined;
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
  /** What was written down goes to the end; whoever is changing the text before it keeps their place. */
  function write(text: string, said: string) {
    // With text marked, what is said is how to change that.
    if (marked.current) { setRequest(asked.current = joined(asked.current, text)); return; }
    // An input method in the middle of a word would lose it.
    if (composing.current) { held.current.push([text, said]); return; }
    recorded.current = { text: joined(recorded.current.text, text), said: joined(recorded.current.said, said) };
    const box = input.current!, { selectionStart, selectionEnd, scrollTop, value } = box, atEnd = selectionStart === value.length;
    flushSync(() => update(joined(value, text)));
    if (atEnd) box.scrollTop = box.scrollHeight;
    else if (document.activeElement === box) { box.setSelectionRange(selectionStart, selectionEnd); box.scrollTop = scrollTop; }
  }
  /** The whole text with this recording at its end: as it was written down, and word for word. */
  const recorded = useRef({ text: "", said: "" });
  /** Where the text of this recording begins; unknown once a change has gone across it. */
  const from = useRef<number | undefined>(undefined);
  function change(value: string) {
    const start = from.current;
    if (start !== undefined && !value.startsWith(draft.slice(0, start))) from.current = value.endsWith(draft.slice(start)) ? value.length - draft.length + start : undefined;
    update(value);
  }
  /** What was said, read over as a whole, takes the place of its pieces, unless the text has moved on by then. Either of
   * the two can be had back from the other, until the text is changed. */
  const [polished, setPolished] = useState<{ before: string; after: string; by?: string }>();
  const [polishing, setPolishing] = useState<AbortController>();
  /** The last thing said, word for word unless it has been edited since: another polish chosen afterwards words that anew. */
  const spoken = useRef<{ whole: string; start: number } | undefined>(undefined);
  async function polish({ whole, start }: { whole: string; start: number }) {
    const shown = input.current!.value, by = speech.polish, work = new AbortController();
    polishing?.abort();
    setPolishing(work);
    try {
      const { text } = await api<{ text: string }>("/dictation/polish", "POST", { text: whole.slice(start).trim(), polish: by?.id }, work.signal);
      const after = joined(whole.slice(0, start), text);
      if (work.signal.aborted || !text || after === shown || input.current?.value !== shown || composing.current) return;
      setPolished(after === whole ? undefined : { before: whole, after, by: by && builtIn(by.name) });
      update(after);
    } catch { /* The text as it was said is there. */ } finally { setPolishing((now) => now === work ? undefined : now); }
  }
  /** Text that was marked as the microphone was switched on, and how it is to be changed, in the user's words. */
  const marked = useRef<{ text: string; start: number } | undefined>(undefined), asked = useRef("");
  const [request, setRequest] = useState<string>();
  async function amend({ text: selection, start }: { text: string; start: number }) {
    const work = new AbortController();
    setPolishing(work);
    try {
      const { text } = await api<{ text: string | null }>("/dictation/edit", "POST", { selection, request: asked.current }, work.signal);
      const box = input.current!, before = box.value;
      if (work.signal.aborted) return;
      if (text === null || text === selection) { speech.report(say("听起来不是修改要求，没有改动")); return; }
      // Where it was, or wherever it is by now, if only once.
      const first = before.indexOf(selection), at = before.startsWith(selection, start) ? start : first === before.lastIndexOf(selection) ? first : -1;
      if (at < 0 || composing.current) { speech.report(say("选中的文字已经改过，没有动它")); return; }
      const after = before.slice(0, at) + text + before.slice(at + selection.length);
      setPolished({ before, after });
      flushSync(() => update(after));
      box.setSelectionRange(at + text.length, at + text.length);
    } catch (reason) { if (!work.signal.aborted) speech.report(reason); }
    finally { setPolishing((now) => now === work ? undefined : now); setRequest(undefined); }
  }
  function finish(pieces: number) {
    const change = marked.current, start = from.current;
    marked.current = undefined;
    if (change) { void amend(change); return; }
    spoken.current = undefined;
    if (start === undefined) return;
    const after = input.current!.value, whole = after === recorded.current.text ? recorded.current.said : after;
    spoken.current = { whole, start };
    if (whole !== after) setPolished({ before: whole, after });
    // A single piece was tidied as it was written down.
    if (pieces > 1 || speech.polish) void polish(spoken.current);
  }
  useEffect(() => {
    if (spoken.current && draft && (draft === spoken.current.whole || draft === polished?.after)) void polish(spoken.current);
  }, [speech.polish?.id]);
  const dictation = useDictation({ draft: speech.draft, unwritten: speech.unwritten, allowed: speech.on && speech.visible, write, finish, report: speech.report });
  function speak() {
    const box = input.current!;
    box.focus();
    if (dictation.recording) { void dictation.stop(); return; }
    polishing?.abort();
    const { selectionStart: start, selectionEnd: end, value } = box;
    marked.current = end > start ? { text: value.slice(start, end), start } : undefined;
    asked.current = "";
    setRequest(marked.current && "");
    from.current = marked.current ? undefined : value.length;
    recorded.current = { text: value, said: value };
    void dictation.start().then((listens) => { if (!listens) { marked.current = undefined; setRequest(undefined); } });
  }
  const { recording, waiting: unwritten, failed } = dictation;
  /** The other of the two texts is one click away. */
  const reverted = polished?.before === draft;
  const other = polished && (reverted ? polished.after : polished.after === draft ? polished.before : undefined);
  const empty = !draft.trim() && !files.length && !quoted;
  /** Something said is on its way into the box, or being read over there. */
  const busy = (unwritten > 0 && failed === undefined) || polishing !== undefined;
  // Nothing goes out while a part of it is still on its way into the box.
  const ready = !disabled && !empty && !recording && !unwritten && request === undefined;
  // Ended without a word, or never begun: what was marked is only text again.
  const was = useRef(false);
  useEffect(() => {
    if (was.current && !recording && !unwritten && marked.current) { marked.current = undefined; setRequest(undefined); }
    was.current = recording || unwritten > 0;
  }, [recording, unwritten]);
  const send = () => { if (recording) void dictation.stop(); else if (ready) { polishing?.abort(); submit(); } };
  function resetHeight() {
    pulled.current = undefined;
    resize();
  }
  return <footer className="composer-area" data-session-id={sessionId}>
    {notice}
    <form className={"composer" + (running ? " busy" : "")} onSubmit={(event) => { event.preventDefault(); send(); }}
      onDragOver={(event) => { if (event.dataTransfer.types.includes("Files")) event.preventDefault(); }}
      onDrop={(event) => { if (event.dataTransfer.files.length) { event.preventDefault(); attach(Array.from(event.dataTransfer.files)); } }}>
      <div className={"composer-resize" + (long ? " shown" : "")} role="separator" aria-label={say("调整输入框高度")} tabIndex={0}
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
        }} />
      {context}
      {request !== undefined && (recording || busy) && <div className="shared-context asking" role="status"><Icon name="mic" size={13} /><span><b>{say("修改选中")}</b>{request || say("说说怎么改")}</span></div>}
      {failed !== undefined && <div className="shared-context unwritten" role="alert"><Icon name="mic" size={13} /><span title={inLanguage(failed)}>{say("{count} 段录音没能转成文字：{reason}", { count: unwritten, reason: inLanguage(failed) })}</span>
        <button type="button" onClick={dictation.retry}>{say("重试")}</button><button type="button" onClick={dictation.drop}>{say("丢弃")}</button></div>}
      {!!files.length && <div className="attachments">{files.map((file, index) => <div className="file" key={file.name + index}>
        <Preview file={file} /><span>{file.name}</span><button type="button" aria-label={say("移除 {name}", { name: file.name })} onClick={() => removeFile(index)}><Icon name="close" size={13} /></button>
      </div>)}</div>}
      <textarea ref={input} rows={1} aria-label={say("消息")} placeholder={recording ? say("正在听，停顿一下就出字") : running ? say("正在回复，随时可以插话…") : placeholder} value={draft}
        onChange={(event) => change(event.target.value)}
        onCompositionStart={() => { composing.current = true; }}
        onCompositionEnd={(event) => { composing.current = false; compositionEnd.current = event.timeStamp; if (held.current.length) setTimeout(() => held.current.splice(0).forEach((piece) => write(...piece))); }}
        onKeyUp={() => { compositionEnd.current = -Infinity; }}
        onBlur={() => { composing.current = false; compositionEnd.current = -Infinity; }}
        onPaste={(event) => { if (event.clipboardData.files.length) { event.preventDefault(); attach(Array.from(event.clipboardData.files, named)); } }}
        onKeyDown={(event) => {
          // Calls the recording off, and only that.
          if (event.key === "Escape" && recording) { event.preventDefault(); event.nativeEvent.stopImmediatePropagation(); marked.current = undefined; setRequest(undefined); dictation.cancel(); return; }
          if (event.key !== "Enter" || event.shiftKey) return;
          if (composing.current || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
          event.preventDefault();
          // WebKit can dispatch compositionend just before the confirming Enter, in the same keystroke.
          if (event.repeat || event.timeStamp - compositionEnd.current < 50) return;
          send();
        }} />
      <div className="composer-bar">
        <input ref={chooser} type="file" hidden multiple onChange={(event) => {
          attach(Array.from(event.currentTarget.files ?? [])); event.currentTarget.value = "";
        }} />
        <div className="composer-tools">
          <button type="button" className="attach" data-key="attach" title={say("添加附件或截图（⌘U）")} aria-label={say("添加附件")} disabled={disabled} onClick={() => chooser.current?.click()}><Icon name="plus" size={17} /></button>
          {leftControls}
          {other !== undefined && <button type="button" className="pill unpolish" aria-label={reverted ? say("取消还原") : say("还原")}
            title={reverted ? say("换回润色后的文字") : polished!.by ? say("已按“{name}”润色，点这里换回原来的话", { name: polished!.by }) : say("已润色，点这里换回原来的话")}
            onClick={() => { update(other); input.current?.focus(); }}><Icon name={reverted ? "redo" : "undo"} size={14} /><span>{reverted ? say("取消还原") : say("还原")}</span></button>}
        </div>
        <div className="composer-actions">
          {children}
          {speech.on && <button ref={dictation.button} type="button" className={"mic" + (recording ? " on" : "")} data-key="dictate" aria-pressed={recording} aria-busy={busy} aria-label={say("语音输入")}
            title={recording ? say("停止录音（单按右边的 ⌥，或 Enter），Esc 取消") : busy ? unwritten ? say("正在转成文字") : say("正在润色") : speech.polish ? say("语音输入（单按右边的 ⌥），说完按“{name}”润色", { name: builtIn(speech.polish.name) }) : say("语音输入（单按右边的 ⌥）")} onClick={speak}>
            {recording ? <span className="voice-bars"><i /><i /><i /><i /></span> : busy ? <span className="spark" /> : <Icon name="mic" size={17} />}</button>}
          {running && !waiting && !empty && <button type="submit" className="send" aria-label={say("马上告诉它")} title={say("马上告诉它，它会停下来先看这条（Enter）")} disabled={!ready}><Icon name="arrowUp" size={17} /></button>}
          {running ? <button type="button" className="send stop" aria-label={say("停止")} title={say("停止")} onClick={stop}><Icon name="stop" size={14} /></button>
            : <button type="submit" className="send" aria-label={say("发送")} title={say("发送（Enter，Shift + Enter 换行）")} disabled={!ready}><Icon name="arrowUp" size={17} /></button>}
        </div>
      </div>
    </form>
  </footer>;
}
