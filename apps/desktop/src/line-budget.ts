/** At most `perMinute` lines a minute from one source (the pages' console and error ring). */
export class LineBudget {
  private readonly recent: number[] = [];
  private dropped = 0;

  constructor(
    private readonly perMinute = 50,
    private readonly now: () => number = Date.now,
  ) {}

  /** Whether one more line may be written now; counts it when it may. */
  take(): boolean {
    const now = this.now();
    while (this.recent.length > 0 && now - this.recent[0]! >= 60_000) this.recent.shift();
    if (this.recent.length >= this.perMinute) {
      this.dropped += 1;
      return false;
    }
    this.recent.push(now);
    return true;
  }

  /** How many were refused since the last call (to say so once in the log). */
  takeDropped(): number {
    const dropped = this.dropped;
    this.dropped = 0;
    return dropped;
  }
}
