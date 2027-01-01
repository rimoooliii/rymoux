// Where a recording is cut: at the speaker's pauses, so that what was said is written down while they go on. Runs beside
// the sound itself (recorder.worklet.ts), which a page in the background does not hold up.

/** Seconds. A pause ends a piece; after a while a short one is enough, and at the limit none is needed. */
const pause = 0.6, patience = 12, breath = 0.3, limit = 60;
/** Kept of what comes before the first word: whoever speaks at once is not told from the room until they first draw breath.
 * Less speech than `least` is a cough or a click. */
const before = 1.5, least = 0.2;
/** Louder than this, and three times as loud as the quietest moment of the last seconds, is speech. */
const quietest = 0.002, memory = 5;

const loudness = (frame: Float32Array) => Math.sqrt(frame.reduce((sum, value) => sum + value * value, 0) / frame.length);

export class Pieces {
  private frames: Float32Array[] = [];
  private levels: number[] = [];
  /** Seconds of speech in the piece, and of silence at its end. */
  private spoken = 0;
  private silent = 0;
  level = 0;
  /** Something has been said since the last cut. */
  get talking() { return this.spoken > 0; }
  constructor(private rate: number) {}

  /** Takes the next moment of sound (frames of one length); gives back the piece that ends with it. */
  add(frame: Float32Array) {
    const time = frame.length / this.rate;
    this.level = loudness(frame);
    this.levels.push(this.level);
    if (this.levels.length * time > memory) this.levels.shift();
    const speaking = this.level > Math.max(quietest, 3 * Math.min(...this.levels));
    this.frames.push(frame);
    if (speaking) { this.spoken += time; this.silent = 0; } else this.silent += time;
    if (!this.spoken) { while (this.frames.length * time > before) this.frames.shift(); return; }
    const length = this.frames.length * time;
    if (this.silent >= (length > patience ? breath : pause) || length >= limit) return this.rest();
  }
  /** What there is since the last cut, if anything was said. */
  rest() {
    const { frames, spoken } = this;
    this.frames = []; this.spoken = this.silent = 0;
    if (spoken < least) return;
    const piece = new Float32Array(frames.reduce((sum, { length }) => sum + length, 0));
    let at = 0;
    for (const frame of frames) { piece.set(frame, at); at += frame.length; }
    return piece;
  }
}
