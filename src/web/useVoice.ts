import { useEffect, useLayoutEffect, useReducer, useRef, type RefObject } from "react";
import { inLanguage, say } from "../i18n/index.js";
import { api } from "./api.js";
import { beforeQuit } from "./desktop.js";
import { loadDraft, saveDraft, type VoiceDraft } from "./drafts.js";
import { useStable } from "./hooks.js";
import { covered } from "./shortcuts.js";
import { Microphone, rightControl } from "./voiceCapture.js";
import { voiceStyles } from "./voiceStyles.js";

function encode(buffer: ArrayBuffer) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = reject;
    reader.readAsDataURL(new Blob([buffer], { type: "audio/wav" }));
  });
}
let openMic: Microphone | undefined;
interface Session {
  key: string;
  data: VoiceDraft;
  opening?: boolean;
  mic?: Microphone;
  request?: AbortController;
  failed?: string;
  polish?: boolean;
  saved?: Promise<boolean | undefined>;
  resume?: () => void;
}

export function useVoice(key: string | undefined, visible: boolean, disabled: boolean, draft: string, update: (text: string) => void,
  input: RefObject<HTMLTextAreaElement | null>, composing: RefObject<boolean>) {
  const [, render] = useReducer(n => n + 1, 0);
  const session = useRef<Session | undefined>(undefined);
  const original = useRef<{ raw: string; polished: string; restored: boolean } | undefined>(undefined);
  const selection = useRef<[number, number, "forward" | "backward" | "none"] | undefined>(undefined);
  const text = useRef(draft);
  const ready = useRef(false);
  const error = useRef("");
  const write = useStable((next: string) => {
    const el = input.current;
    if (el && (el.selectionStart < el.value.length || el.selectionEnd < el.value.length))
      selection.current = [el.selectionStart, el.selectionEnd, el.selectionDirection];
    text.current = next;
    update(next);
  });
  function finish(s: Session) {
    if (s !== session.current) return;
    session.current = undefined;
    s.request?.abort();
    s.resume?.();
    void saveDraft(s.key, { voice: undefined, text: text.current });
    void api("/voice/" + s.data.id, "POST", { close: true }).catch(() => {});
    render();
  }
  function change(value: string) {
    text.current = value;
    original.current = undefined;
    const s = session.current;
    if (s?.polish) finish(s);
  }
  useLayoutEffect(() => {
    if (text.current !== draft) change(draft);
    if (selection.current && input.current) input.current.setSelectionRange(...selection.current);
    selection.current = undefined;
  }, [draft]);

  // Save pending audio before upload. Replace it with the text in one draft transaction.
  function save(s: Session) {
    return s.saved = saveDraft(s.key, { text: text.current, voice: { ...s.data, audio: [...s.data.audio] } });
  }
  async function processNext(s: Session) {
    if (s !== session.current || s.request || s.failed) return;
    const { data } = s;
    const audio = data.audio[0];
    if (!audio && s.mic) return;
    if (!audio && (!data.raw || !text.current.endsWith(data.raw))) { finish(s); return; }
    s.polish = !audio;
    const request = s.request = new AbortController();
    const timeout = setTimeout(() => request.abort(), 35_000);
    render();
    try {
      if (!await save(s)) throw new Error(say("草稿未能保存，请先复制输入框里的内容"));
      const payload = audio ? { audio: await encode(audio) } : { text: data.raw, style: data.style };
      const result = await api<{ text: string }>("/voice/" + data.id, "POST", payload, request.signal);
      clearTimeout(timeout);
      if (composing.current && s === session.current) await new Promise<void>(resolve => { s.resume = resolve; });
      if (s !== session.current) return;
      const next = result.text.trim();
      if (audio) {
        data.audio.shift();
        if (next) {
          // Edits inside an earlier segment take precedence. Never rewrite typed text.
          if (!text.current.endsWith(data.raw)) data.raw = "";
          const addition = (/[a-z0-9]$/i.test(text.current) && /^[a-z0-9]/i.test(next) ? " " : "") + next;
          data.raw += addition;
          write(text.current + addition);
        }
        await save(s);
      } else {
        const raw = text.current;
        if (next && next !== data.raw && raw.endsWith(data.raw)) {
          const polished = raw.slice(0, -data.raw.length) + next;
          original.current = { raw, polished, restored: false };
          write(polished);
        }
        finish(s);
        return;
      }
    } catch (reason) {
      if (s !== session.current) return;
      s.failed = request.signal.aborted ? say("语音处理超时") : reason instanceof Error && !(reason instanceof TypeError)
        ? inLanguage(reason.message) : say("连接失败，录音已保留");
    } finally {
      clearTimeout(timeout);
      s.request = undefined;
    }
    if (session.current === s) { render(); void processNext(s); }
  }
  function stop(s: Session) {
    if (!s.mic) return;
    s.mic.close();
    if (openMic === s.mic) openMic = undefined;
    s.opening = false;
    s.mic = undefined;
    render();
    void processNext(s);
  }
  const toggle = useStable(() => {
    const active = session.current;
    if (active?.mic) { stop(active); return; }
    if (!key || active || !ready.current || disabled || !visible || composing.current || openMic) return;
    error.current = "";
    original.current = undefined;
    const styles = voiceStyles();
    const data: VoiceDraft = { id: crypto.randomUUID(), raw: "", audio: [], style: styles.items.find(item => item.id === styles.selected)?.text };
    const s: Session = { key, data, opening: true };
    session.current = s;
    const mic = new Microphone(blob => {
      data.audio.push(blob);
      void save(s);
      void processNext(s);
    }, () => stop(s));
    openMic = s.mic = mic;
    input.current?.focus({ preventScroll: true });
    render();
    void mic.start().then(() => {
      if (s.mic === mic) { s.opening = false; render(); }
    }).catch(() => {
      if (s.mic !== mic) return;
      error.current = say("无法使用麦克风，请检查麦克风权限");
      stop(s);
    });
  });
  useEffect(() => {
    if (!key) return;
    let live = true;
    void loadDraft(key).then(saved => {
      if (!live) return;
      ready.current = true;
      if (saved?.voice) {
        session.current = { key, data: saved.voice, failed: say("上次的语音尚未处理完"), polish: !saved.voice.audio.length };
      }
      render();
    });
    const close = () => {
      const s = session.current;
      if (s?.mic) stop(s);
      return s?.saved;
    };
    const off = beforeQuit(async () => {
      if (await close() === false) throw new Error(say("草稿未能保存，请先复制输入框里的内容"));
    });
    window.addEventListener("pagehide", close);
    return () => {
      live = ready.current = false;
      off();
      window.removeEventListener("pagehide", close);
      close();
      const s = session.current;
      session.current = undefined;
      s?.request?.abort();
      s?.resume?.();
      original.current = undefined;
    };
  }, [key]);
  useEffect(() => {
    if (!visible || !key) {
      if (session.current?.mic) stop(session.current);
      return;
    }
    return rightControl(() => {
      const box = input.current;
      if (!box?.clientWidth || box.closest("[inert]") || covered()) return;
      const current = document.activeElement;
      const targeted = current?.closest(".composer-area");
      if (openMic ? session.current?.mic === openMic : targeted ? targeted.contains(box) :
        !box.closest(".side-pane") && !current?.matches("input, textarea, [contenteditable=true]")) toggle();
    });
  }, [key, visible, toggle]);

  const active = session.current;
  const previous = original.current;
  const recording = !!active?.mic;
  const failed = active?.failed;
  const locked = Boolean(active && !active.polish);
  return {
    recording, locked, failed, error: error.current, toggle,
    status: active?.opening ? say("正在打开麦克风…") : recording ? active?.request ? say("录音中 · 转写中") : say("录音中") :
      active?.request ? active.polish ? say("润色中") : say("转写中") : "",
    disabled: !ready.current || (!recording && (disabled || !!active)),
    resume() { const s = session.current; if (s?.resume) { s.resume(); s.resume = undefined; } },
    change,
    submit() {
      const s = session.current;
      if (s?.mic) { stop(s); return false; }
      if (s && !s.polish) return false;
      if (s) finish(s);
      return true;
    },
    retry() {
      if (!active) return;
      active.failed = undefined;
      void processNext(active);
    },
    discard() {
      if (!active) return;
      if (active.polish) { finish(active); return; }
      active.data.audio.shift();
      active.failed = undefined;
      void save(active);
      render();
      void processNext(active);
    },
    restore: previous && !active ? () => {
      previous.restored = !previous.restored;
      write(previous.restored ? previous.raw : previous.polished);
    } : undefined,
    restored: previous?.restored,
  };
}
