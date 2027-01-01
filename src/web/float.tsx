// The small window of dictation in other programs (DictationFloat.swift). What is said goes straight to where the caret
// is, piece by piece; here one only sees that the microphone is on and, for a moment afterwards, can take the polishing
// back, copy, or have it worded another way. With text marked when the key is pressed, what is said is how to change it.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { api } from "./api.js";
import { joined, useDictation } from "./dictation.js";
import { desktopHandlers } from "./desktop.js";
import { Icon } from "./Icon.js";
import { applyLanguage, useLanguage } from "./language.js";
import { applyPreferences } from "./preferences.js";
import { inOrder, rulesOf } from "../server/polishes.js";
import { choosePolish, usePolish, useSpecs } from "./specStore.js";
import { builtIn, inLanguage, say } from "../i18n/index.js";
import "./styles.css";

/** `selection`: what was marked. `writable`: text can go in there. `secret`: a password field. */
type Place = { secret?: true; selection?: string | null; writable?: boolean };
type Told = { do: "key"; now: Place } | { do: "cancel" } | { do: "outside" };
/** The two texts of what was done; `placed`: the one that is in the field now, undefined when it could not go there. */
type Done = { before: string; after: string; placed?: "before" | "after" };
const mac = <Answer,>(message: Record<string, unknown>) => desktopHandlers()!.float!.postMessage(message) as Promise<Answer>;
/** Milliseconds that what can be done afterwards, or a remark, stays. */
const lingering = 6000;

function Float() {
  useLanguage();
  const polishes = inOrder(useSpecs()), polish = usePolish("floatPolish");
  const [task, setTask] = useState<Place>();
  /** What was said, shown only where it does not go into the field: a request, or nowhere to write. */
  const [shown, setShown] = useState("");
  const [done, setDone] = useState<Done>();
  const [note, setNote] = useState("");
  const [working, setWorking] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const [copied, setCopied] = useState(false);
  const said = useRef(""), nowhere = useRef(false), busy = useRef(false), turn = useRef(0);
  const inserting = useRef<Promise<unknown>>(Promise.resolve());

  function write(text: string) {
    const next = joined(said.current, text), piece = next.slice(said.current.length);
    said.current = next;
    if (task?.selection || nowhere.current) { setShown(next); return; }
    inserting.current = inserting.current.then(async () => {
      // Another program is in front by now: the rest is kept for the clipboard.
      if (!nowhere.current && !await mac<boolean>({ do: "insert", text: piece })) { nowhere.current = true; setShown(said.current); }
    });
  }
  const copy = (text: string) => mac<boolean>({ do: "copy", text });
  const word = async (text: string, by?: string) => (await api<{ text: string }>("/dictation/polish", "POST", { text, polish: by })).text || text;
  /** Work that takes a moment, unless it is called off meanwhile. */
  async function during(work: (current: () => boolean) => Promise<void>) {
    const mine = ++turn.current;
    busy.current = true; setWorking(true);
    try { await work(() => mine === turn.current); }
    catch (reason) { if (mine === turn.current) setNote(reason instanceof Error ? reason.message : String(reason)); }
    finally { if (mine === turn.current) { busy.current = false; setWorking(false); void mac({ do: "end" }); } }
  }
  const finish = (pieces: number) => void during(async (current) => {
    await inserting.current;
    if (task?.selection) {
      const { text } = await api<{ text: string | null }>("/dictation/edit", "POST", { selection: task.selection, request: said.current });
      if (!current()) return;
      if (text === null || text === task.selection) { setNote(say("听起来不是修改要求，没有改动")); return; }
      const placed = !nowhere.current && await mac<boolean>({ do: "exchange", text });
      if (!placed && !text) { setNote(say("这里删不了")); return; }
      if (!placed) await copy(text);
      setShown(placed ? "" : text);
      setDone({ before: task.selection, after: text, placed: placed ? "after" : undefined });
      return;
    }
    const before = said.current, after = pieces > 1 || rulesOf(polish) ? await word(before, polish?.id).catch(() => before) : before;
    if (!current()) return;
    // Where it cannot take the place of what is there, that stays, and the polished text is on the clipboard.
    const placed = !nowhere.current && (after === before || await mac<boolean>({ do: "exchange", text: after }));
    if (!placed) await copy(after);
    setShown(nowhere.current ? after : "");
    setDone({ before, after, placed: placed ? "after" : undefined });
  });
  const dictation = useDictation({ allowed: true, write, finish, report: (reason) => setNote(reason instanceof Error ? reason.message : String(reason)) });
  const { recording, waiting, failed } = dictation;

  const hide = () => { setChoosing(false); setTask(undefined); setDone(undefined); setNote(""); setShown(""); void mac({ do: "hide" }); };
  const told = useRef((_: Told) => {});
  told.current = (message) => {
    if (message.do === "cancel") { turn.current++; busy.current = false; setWorking(false); dictation.cancel(); hide(); return; }
    // Done with it. While something is still being said or written down, a click elsewhere means nothing.
    if (message.do === "outside") { if ((done || note) && !recording && !waiting && !busy.current) hide(); return; }
    if (recording) { void dictation.stop(); return; }
    if (waiting || busy.current) return;
    applyPreferences(); applyLanguage();
    setDone(undefined); setShown(""); setNote(""); setChoosing(false);
    if (message.now.secret) { setTask(undefined); setNote(say("密码框里不能用语音输入")); return; }
    said.current = ""; inserting.current = Promise.resolve();
    nowhere.current = !message.now.writable;
    setTask(message.now);
    void mac({ do: "begin" });
    void dictation.start();
  };
  useEffect(() => {
    const tell = (event: Event) => told.current((event as CustomEvent<Told>).detail);
    window.addEventListener("rymoux:float", tell);
    return () => window.removeEventListener("rymoux:float", tell);
  }, []);
  // Ended without a word: nothing to stay for.
  const was = useRef(false);
  useEffect(() => {
    if (was.current && !recording && !waiting && !busy.current && !done && !note) hide();
    was.current = recording || waiting > 0;
  }, [recording, waiting]);
  // It goes by itself. The pointer keeps it only by moving over it: one that merely rests where it came up does not.
  useEffect(() => {
    if ((!done && !note) || working || recording) return;
    let timer: ReturnType<typeof setTimeout> | undefined, over = false;
    const pointer = async () => (await mac<number[] | null>({ do: "pointer" }))?.join();
    const wait = (before?: string) => {
      timer = setTimeout(async () => {
        const now = await pointer();
        if (over) return;
        if (now && now !== before) wait(now); else hide();
      }, lingering);
    };
    void pointer().then((at) => { if (!over) wait(at); });
    return () => { over = true; clearTimeout(timer); };
  }, [done, note, working, recording, choosing, copied]);

  const other = done?.placed === "before" ? "after" : "before";
  /** One of the two texts for the other, or a third one in the place of both. */
  const exchange = (next: Done) => during(async () => {
    const old = done![done!.placed!], text = next[next.placed!];
    if (old === text || await mac<boolean>({ do: "exchange", text })) setDone(next);
    else { if (text) await copy(text); setDone(undefined); setNote(say("这段文字已经改过，没有动它；另一版已复制")); }
  });
  const reword = (id: string) => {
    choosePolish(id, "floatPolish"); setChoosing(false);
    if (!done) return;
    void (async () => {
      let after = done.before;
      await during(async () => { after = await word(done.before, id); });
      if (done.placed) await exchange({ before: done.before, after, placed: "after" });
      else { await copy(after); setShown(nowhere.current ? after : ""); setDone({ before: done.before, after }); setCopied(true); }
    })();
  };
  useEffect(() => { if (!copied) return; const timer = setTimeout(() => setCopied(false), 1500); return () => clearTimeout(timer); }, [copied]);

  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const tell = () => void mac({ do: "size", width: Math.ceil(box.current!.offsetWidth), height: Math.ceil(box.current!.offsetHeight) });
    const observer = new ResizeObserver(tell);
    observer.observe(box.current!);
    return () => observer.disconnect();
  }, []);
  const spinning = working || (!recording && waiting > 0 && failed === undefined);
  const failing = task?.selection ? say("这里换不了，改好的版本已复制") : say("这里换不了，润色后的版本已复制");
  return <div ref={box} className="float-room">
    {choosing && done && !working && <div className="float-menu" role="menu" aria-label={say("换一种润色")}>{polishes.map(({ id, name }) =>
      <button key={id} type="button" role="menuitemradio" aria-checked={id === polish?.id} onClick={() => reword(id)}><span>{builtIn(name)}</span>{id === polish?.id && <Icon name="check" size={13} />}</button>)}</div>}
    <div className="float" role="status">
      {recording && <button ref={dictation.button} type="button" className="float-voice" aria-label={say("停止录音")} title={say("停止（单按右边的 ⌥），Esc 取消")} onClick={() => void dictation.stop()}><span className="voice-bars"><i /><i /><i /><i /></span></button>}
      {spinning && <span className="spark" aria-label={say("正在转成文字")} />}
      {task?.selection && !done && !note && <span className="float-text"><b>{say("修改选中")}</b>{shown || say("说说怎么改")}</span>}
      {!task?.selection && shown && !done && !note && <span className="float-text">{shown}</span>}
      {failed !== undefined && <><span className="float-text error" title={inLanguage(failed)}>{say("没能转成文字")}</span><button type="button" onClick={dictation.retry}>{say("重试")}</button><button type="button" onClick={dictation.drop}>{say("丢弃")}</button></>}
      {note && <span className="float-text">{inLanguage(note)}</span>}
      {done && !working && <>
        {!done.placed && <span className="float-text">{shown ? <><b>{say("已复制")}</b>{shown}</> : failing}</span>}
        {done.placed && !done[done.placed] && <span className="float-text">{say("已删除")}</span>}
        {done.placed && done.before !== done.after && <button type="button" onClick={() => void exchange({ ...done, placed: other })}><Icon name={other === "before" ? "undo" : "redo"} size={12} />{other === "before" ? say("还原") : say("取消还原")}</button>}
        {done[done.placed ?? "after"] && <button type="button" className="float-icon" title={copied ? say("已复制") : say("复制")} aria-label={say("复制")} onClick={() => void copy(done[done.placed ?? "after"]).then(() => setCopied(true))}><Icon name={copied ? "check" : "copy"} size={12} /></button>}
        {!task?.selection && <button type="button" aria-haspopup="menu" aria-expanded={choosing} title={say("换一种润色")} onClick={() => setChoosing(!choosing)}>{builtIn(polish?.name ?? "")}<Icon name={choosing ? "chevron" : "chevronUp"} size={11} /></button>}
      </>}
    </div>
  </div>;
}

document.documentElement.classList.add("floating");
applyPreferences();
applyLanguage();
createRoot(document.getElementById("root")!).render(<Float />);
