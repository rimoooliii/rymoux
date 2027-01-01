// The microphone's side of dictation.ts: gathers the sound and hands over a piece at each pause, how loud it is now and
// whether someone is talking.
import { Pieces } from "./pauses.js";

declare const sampleRate: number;
declare class AudioWorkletProcessor { readonly port: MessagePort }
declare function registerProcessor(name: string, processor: new () => AudioWorkletProcessor): void;
export type Heard = { piece?: Float32Array<ArrayBuffer>; level: number; talking: boolean; last?: boolean };

registerProcessor("recorder", class extends AudioWorkletProcessor {
  private pieces = new Pieces(sampleRate);
  private frame = new Float32Array(1024);
  private filled = 0;
  private over = false;
  constructor() {
    super();
    // Asked to stop: what was said since the last pause is a piece too.
    this.port.onmessage = () => { this.over = true; this.port.postMessage({ piece: this.pieces.rest(), level: 0, talking: false, last: true } satisfies Heard); };
  }
  process([[channel]]: Float32Array[][]) {
    if (this.over || !channel) return !this.over;
    this.frame.set(channel, this.filled);
    this.filled += channel.length;
    if (this.filled === this.frame.length) {
      const piece = this.pieces.add(this.frame);
      this.port.postMessage({ piece, level: this.pieces.level, talking: this.pieces.talking } satisfies Heard);
      this.frame = new Float32Array(1024); this.filled = 0;
    }
    return true;
  }
});
