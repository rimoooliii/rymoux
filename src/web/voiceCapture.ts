import processor from "./voiceFrames.js?url";

export function wav(frames: Float32Array[], sampleRate: number) {
  const bytes = frames.reduce((size, frame) => size + frame.length * 2, 0);
  const view = new DataView(new ArrayBuffer(44 + bytes));
  const put = (offset: number, tag: string) => [...tag].forEach((c, i) => view.setUint8(offset + i, c.charCodeAt(0)));
  put(0, "RIFF"); view.setUint32(4, 36 + bytes, true);
  put(8, "WAVEfmt "); view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true); view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  put(36, "data"); view.setUint32(40, bytes, true);
  let at = 44;
  for (const frame of frames) for (const sample of frame) {
    view.setInt16(at, Math.max(-32768, Math.min(32767, Math.round(sample * 32768))), true);
    at += 2;
  }
  return view.buffer;
}

// Keep 200 ms before each onset. Ignore isolated clicks and broadband hiss.
// Noise suppression runs on the input device. The transcriber also rejects non-speech.
export class Segments {
  private frames: Float32Array[] = [];
  private quiet = 0;
  private voiced = 0;
  private floor = .002;
  constructor(private rate: number, private emit: (audio: ArrayBuffer) => void) {}

  push(frame: Float32Array) {
    let power = 0, crossings = 0;
    for (let i = 0; i < frame.length; i++) {
      power += frame[i] ** 2;
      if (i && (frame[i] >= 0) !== (frame[i - 1] >= 0)) crossings++;
    }
    const level = Math.sqrt(power / frame.length);
    const voice = level > Math.max(.006, this.floor * 2.8) && crossings > 1 && crossings < frame.length * .36;
    if (!voice && !this.voiced) this.floor = Math.min(.018, this.floor * .96 + level * .04);
    this.frames.push(frame);
    if (voice) { this.voiced++; this.quiet = 0; }
    else if (!this.voiced) { if (this.frames.length > 10) this.frames.shift(); }
    else this.quiet++;
    const speech = voice && this.voiced >= 5;
    if (this.quiet >= 40 || this.frames.length >= 1250) this.flush();
    return speech;
  }
  flush() {
    if (this.voiced >= 5) this.emit(wav(this.frames.slice(0, this.frames.length - Math.max(0, this.quiet - 8)), this.rate));
    this.frames = [];
    this.quiet = this.voiced = 0;
  }
}

export class Microphone {
  private stream?: MediaStream;
  private context?: AudioContext;
  private source?: MediaStreamAudioSourceNode;
  private processor?: AudioWorkletNode;
  private segments?: Segments;
  private timer?: number;
  private closed = false;
  constructor(private emit: (audio: ArrayBuffer) => void, private stop: () => void) {}

  async start() {
    const reset = () => {
      clearTimeout(this.timer);
      this.timer = window.setTimeout(this.stop, 30_000);
    };
    reset();
    const stream = await navigator.mediaDevices.getUserMedia({ audio: {
      channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true,
    } });
    if (this.closed) { stream.getTracks().forEach(track => track.stop()); return; }
    this.stream = stream;
    stream.getAudioTracks()[0].onended = this.stop;
    const ctx = this.context = new AudioContext({ sampleRate: 24000 });
    await ctx.audioWorklet.addModule(processor);
    if (this.closed) return;
    const segments = this.segments = new Segments(ctx.sampleRate, this.emit);
    const node = this.processor = new AudioWorkletNode(ctx, "voice-frames");
    node.port.onmessage = ({ data }) => { if (!this.closed && segments.push(data)) reset(); };
    node.onprocessorerror = this.stop;
    this.source = ctx.createMediaStreamSource(stream);
    this.source.connect(node).connect(ctx.destination);
    await ctx.resume();
  }

  close() {
    this.closed = true;
    clearTimeout(this.timer);
    this.stream?.getTracks().forEach(track => track.stop());
    this.source?.disconnect();
    this.processor?.port.close();
    this.processor?.disconnect();
    void this.context?.close();
    this.segments?.flush();
  }
}

// Both edges must belong to a single, short tap in the same focused window.
export function rightControl(toggle: () => void) {
  const held = new Set<string>();
  let pointer = false, start: number | undefined;
  function down(e: KeyboardEvent) {
    start = !held.size && !pointer && !e.repeat && !e.isComposing && e.code === "ControlRight" &&
      !e.metaKey && !e.altKey && !e.shiftKey ? e.timeStamp : undefined;
    held.add(e.code);
  }
  function up(e: KeyboardEvent) {
    held.delete(e.code);
    const tap = start !== undefined && e.code === "ControlRight" && e.timeStamp - start <= 500 && !e.isComposing && !e.ctrlKey;
    start = undefined;
    if (tap) toggle();
  }
  function mouse(e: PointerEvent) { start = undefined; pointer = !!e.buttons; }
  function clear() { held.clear(); start = undefined; pointer = false; }
  window.addEventListener("keydown", down, true);
  window.addEventListener("keyup", up, true);
  window.addEventListener("pointerdown", mouse, true);
  window.addEventListener("pointerup", mouse, true);
  window.addEventListener("pointercancel", clear, true);
  window.addEventListener("blur", clear);
  return () => {
    window.removeEventListener("keydown", down, true);
    window.removeEventListener("keyup", up, true);
    window.removeEventListener("pointerdown", mouse, true);
    window.removeEventListener("pointerup", mouse, true);
    window.removeEventListener("pointercancel", clear, true);
    window.removeEventListener("blur", clear);
  };
}
