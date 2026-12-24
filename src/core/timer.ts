/** Zegary oparte wyłącznie o performance.now() — odporne na zmianę czasu systemowego. */
export class Deadline {
  private end = 0;
  set(ms: number): void {
    this.end = performance.now() + Math.max(0, ms);
  }
  remaining(): number {
    return Math.max(0, this.end - performance.now());
  }
}

/** Próbki PING/PONG: offset liczony z próbki o najniższym RTT. */
export class ClockSync {
  rtt = Number.POSITIVE_INFINITY;
  offset = 0;
  sample(clientSentAt: number, hostNow: number): void {
    const now = performance.now();
    const rtt = now - clientSentAt;
    if (rtt < this.rtt) {
      this.rtt = rtt;
      this.offset = hostNow - (clientSentAt + rtt / 2);
    }
  }
  /** Szacowane opóźnienie w jedną stronę. */
  latency(): number {
    return Number.isFinite(this.rtt) ? this.rtt / 2 : 0;
  }
}
