// Capture 20 ms of mono audio at a time. The output stays silent.
class VoiceFrames extends AudioWorkletProcessor {
  frame = new Float32Array(sampleRate / 50);
  offset = 0;
  process(inputs) {
    const channel = inputs[0]?.[0];
    if (channel) for (const sample of channel) {
      this.frame[this.offset++] = sample;
      if (this.offset === this.frame.length) {
        this.port.postMessage(this.frame, [this.frame.buffer]);
        this.frame = new Float32Array(sampleRate / 50);
        this.offset = 0;
      }
    }
    return true;
  }
}
registerProcessor("voice-frames", VoiceFrames);
