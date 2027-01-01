// Speaking instead of typing. While the microphone is on, each pause ends a piece; the pieces are written down one after
// the other and arrive in the composer. Until then they are kept with its draft: a lost connection, another conversation
// or the end of the app costs none of what was said before the last pause.
import { useEffect, useRef, useState } from "react";
import { api } from "./api.js";
import { saveDraft } from "./drafts.js";
import type { Heard } from "./recorder.worklet.js";
import worklet from "./recorder.worklet.ts?worker&url";
import { say } from "../i18n/index.js";

const rate = 24000;
/** As a WAV file: 16 bits, one channel. */
export function wav(samples: Float32Array) {
  const view = new DataView(new ArrayBuffer(44 + samples.length * 2)), size = samples.length * 2;
  const word = (at: number, text: string) => { for (let i = 0; i < 4; i++) view.setUint8(at + i, text.charCodeAt(i)); };
  word(0, "RIFF"); view.setUint32(4, 36 + size, true); word(8, "WAVE");
  word(12, "fmt "); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  word(36, "data"); view.setUint32(40, size, true);
  samples.forEach((value, i) => view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, value)) * 32767, true));
  return view.buffer;
}

/** Several recordings as one. */
function together(pieces: ArrayBuffer[]) {
  const sounds = pieces.map((piece) => new Int16Array(piece, 44)), all = new Float32Array(sounds.reduce((sum, { length }) => sum + length, 0));
  let at = 0;
  for (const sound of sounds) { sound.forEach((value, i) => { all[at + i] = value / 32767; }); at += sound.length; }
  return wav(all);
}
/** In bytes, what goes in one request: a minute and a half. */
const most = 90 * rate * 2;

/** The draft with the next piece at its end. */
export const joined = (before: string, text: string) => before + (/[!-~]$/.test(before) && /^[!-~]/.test(text) ? " " : "") + text;

/** The recorder's program, fetched before it is needed. */
let program: Promise<string> | undefined;
export const prepare = () => program ??= fetch(worklet).then((response) => response.blob()).then((code) => URL.createObjectURL(code)).catch((error) => { program = undefined; throw error; });
/** Milliseconds to wait for a microphone that gives nothing at all: one that is muted never will. */
const deaf = 1500;

/** Listens until the returned function is called, which gives back what was said since the last pause. Resolves once sound
 * comes in: from then on, and not before, every word is heard. */
async function listen(hear: (heard: Heard) => void, lost: () => void) {
  const context = new AudioContext({ sampleRate: rate });
  let stream: MediaStream | undefined;
  const end = () => { for (const track of stream?.getTracks() ?? []) track.stop(); void context.close(); };
  try {
    // At the same time: neither waits for the other.
    const opening = navigator.mediaDevices.getUserMedia({ audio: true }).then((opened) => stream = opened);
    const loading = prepare().then((url) => context.audioWorklet.addModule(url));
    await Promise.allSettled([opening, loading]);
    await opening; await loading;
    const node = new AudioWorkletNode(context, "recorder", { channelCount: 1, channelCountMode: "explicit" });
    stream!.getAudioTracks()[0].onended = lost;
    let last: (heard: Heard) => void;
    const sound = new Promise<void>((resolve) => {
      setTimeout(resolve, deaf);
      node.port.onmessage = ({ data }: MessageEvent<Heard>) => { if (data.level > 0) resolve(); if (data.last) last(data); else hear(data); };
    });
    context.createMediaStreamSource(stream!).connect(node).connect(context.destination);
    await sound;
    return () => new Promise<Heard>((resolve) => { last = resolve; node.port.postMessage(null); }).finally(end);
  } catch (error) { end(); throw error; }
}

const refusal = (reason: unknown) => {
  const name = reason instanceof DOMException ? reason.name : "";
  return name === "NotAllowedError" ? say("Rymoux 不能使用麦克风。请在系统设置 → 隐私与安全性 → 麦克风里打开，再试一次。")
    : name === "NotFoundError" ? say("没有找到麦克风。") : reason;
};

/** One microphone: starting in one composer stops the other. */
let current: (() => void) | undefined;
/** Counts what was asked for: a microphone that opens after its composer has changed its mind, or gone, closes at once. */
let asked = 0;
/** Milliseconds without a word after which it goes off by itself, as the Mac's own dictation does. */
const unattended = 30_000;

/** `write`: the next piece, tidied, and as it was spoken. `draft`: the key of the composer's draft; `unwritten`: what it still held, once it is loaded. `allowed`: its agent can write down speech, and it is on screen. `finish`: a
 * recording has ended and all of it, so many pieces, is written down. */
export function useDictation({ draft, unwritten, allowed, write, finish, report }: { draft?: string; unwritten?: ArrayBuffer[]; allowed: boolean; write: (text: string, said: string) => void; finish: (pieces: number) => void; report: (reason: unknown) => void }) {
  const [recording, setRecording] = useState(false);
  /** Stopped, and what was said since the last pause has not been handed over yet. */
  const [closing, setClosing] = useState(false);
  /** What was said and is not written down yet, the oldest first. */
  const [waiting, setWaiting] = useState<ArrayBuffer[]>([]);
  const [failed, setFailed] = useState<string>();
  const button = useRef<HTMLButtonElement>(null);
  const stopListening = useRef<(() => Promise<Heard>) | undefined>(undefined);
  const starting = useRef(false), heard = useRef(false);
  /** When the last words came, and how many pieces of this recording had any. */
  const words = useRef(0), written = useRef(0);
  const latest = useRef({ waiting, failed, write, finish, report });
  latest.current = { waiting, failed, write, finish, report };

  const keep = (piece?: Float32Array) => { if (piece) { heard.current = true; setWaiting((before) => [...before, wav(piece)]); } };
  async function stop() {
    if (starting.current) asked++;
    const ending = stopListening.current;
    if (!ending) return;
    stopListening.current = undefined; current = undefined;
    setRecording(false); setClosing(true);
    keep((await ending()).piece);
    setClosing(false);
  }
  /** Says whether it listens now. */
  async function start() {
    if (starting.current) { asked++; return false; }
    starting.current = true;
    const mine = ++asked;
    current?.();
    try {
      heard.current = false; written.current = 0; words.current = performance.now();
      const ending = await listen(({ piece, level, talking }) => {
        keep(piece);
        button.current?.style.setProperty("--level", String(Math.min(1, Math.sqrt(level * 4))));
        const { waiting, failed } = latest.current, settled = !talking && (!waiting.length || failed !== undefined);
        if (settled && performance.now() - words.current > unattended) void stop();
      }, () => void stop());
      if (mine !== asked) { void ending(); return false; }
      stopListening.current = ending;
      words.current = performance.now();
      current = () => void stop();
      setRecording(true);
      setFailed(undefined);
      api("/dictation/open", "POST").catch((reason) => { void stop(); latest.current.report(reason); });
      return true;
    } catch (reason) { latest.current.report(refusal(reason)); return false; } finally { starting.current = false; }
  }

  useEffect(() => { if (allowed) void prepare().catch(() => undefined); else void stop(); }, [allowed]);
  useEffect(() => {
    if (!draft) return;
    return () => {
      if (starting.current) asked++;
      setRecording(false);
      const ending = stopListening.current, { waiting } = latest.current;
      stopListening.current = undefined;
      if (ending) { current = undefined; void ending().then(({ piece }) => piece && saveDraft(draft, { speech: [...waiting, wav(piece)] })); }
    };
  }, [draft]);
  useEffect(() => { if (unwritten?.length) setWaiting((since) => [...unwritten, ...since]); }, [unwritten]);
  useEffect(() => { if (draft && unwritten) void saveDraft(draft, { speech: waiting }); }, [waiting]);
  useEffect(() => {
    if (!waiting.length || failed !== undefined) return;
    const leaving = new AbortController();
    // Whoever speaks faster than it is written down is caught up with: all that waits goes at once.
    let count = 1, size = waiting[0].byteLength;
    while (count < waiting.length && size + waiting[count].byteLength <= most) size += waiting[count++].byteLength;
    api<{ text: string; said?: string }>("/dictation", "POST", new Blob([count > 1 ? together(waiting.slice(0, count)) : waiting[0]], { type: "audio/wav" }), leaving.signal).then(({ text, said = text }) => {
      if (text) { words.current = performance.now(); written.current += count; latest.current.write(text, said); }
      setWaiting((all) => all.slice(count));
    }).catch((reason: Error) => { if (!leaving.signal.aborted) setFailed(reason.message); });
    return () => leaving.abort();
  }, [waiting[0], failed]);

  useEffect(() => {
    if (recording || closing || waiting.length || !written.current) return;
    latest.current.finish(written.current);
    written.current = 0;
  }, [recording, closing, waiting.length]);

  return { recording, waiting: waiting.length + Number(closing), failed, button, start,
    async stop() { await stop(); if (!heard.current) report(say("没有听到说话声，请检查麦克风。")); },
    /** Called off: what is not written down yet is forgotten. */
    cancel() {
      if (starting.current) asked++;
      const ending = stopListening.current;
      stopListening.current = undefined;
      if (ending) { current = undefined; void ending(); }
      written.current = 0;
      setRecording(false); setWaiting([]); setFailed(undefined);
    },
    retry: () => setFailed(undefined), drop: () => { setWaiting([]); setFailed(undefined); } };
}
