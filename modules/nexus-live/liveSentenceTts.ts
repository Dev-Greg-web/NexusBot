export class SentenceTtsStreamer {
  private buffer = '';
  private queue: Promise<void> = Promise.resolve();
  private cancelled = false;
  private spokeAny = false;
  private readonly speakFn: (sentence: string) => Promise<unknown>;

  constructor(speakFn: (sentence: string) => Promise<unknown>) {
    this.speakFn = speakFn;
  }

  didSpeak(): boolean {
    return this.spokeAny;
  }

  push(delta: string): void {
    if (this.cancelled || !delta) return;
    this.buffer += delta;
    this.drainCompleteSentences();
  }

  async finish(): Promise<void> {
    if (!this.cancelled) {
      const rest = this.buffer.trim();
      this.buffer = '';
      if (rest.length >= 2) this.enqueueSentence(rest);
    }
    await this.queue;
  }

  cancel(): void {
    this.cancelled = true;
    this.buffer = '';
  }

  private drainCompleteSentences(): void {
    while (!this.cancelled) {
      const match = this.buffer.match(/^([\s\S]{18,}?[.!?])(?:\s+|$)/);
      if (!match) break;
      const sentence = match[1].trim();
      this.buffer = this.buffer.slice(match[0].length);
      if (sentence) this.enqueueSentence(sentence);
    }
  }

  private enqueueSentence(sentence: string): void {
    this.spokeAny = true;
    this.queue = this.queue
      .then(async () => {
        if (this.cancelled) return;
        await this.speakFn(sentence);
      })
      .catch(() => { /* ignore individual TTS chunk errors */ });
  }
}
