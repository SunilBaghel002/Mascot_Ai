/**
 * Lightweight high-resolution stage timing utility for /api/mascot/* routes.
 * Emits standard HTTP `Server-Timing` headers for real Chrome DevTools & curl profiling.
 */

export interface PerfStageSnapshot {
  [stageName: string]: number;
}

export class PerfTimer {
  private readonly originMs: number;
  private readonly activeStarts = new Map<string, number>();
  private readonly durationsMs = new Map<string, number>();

  constructor(originMs = performance.now()) {
    this.originMs = originMs;
  }

  start(stage: string): void {
    this.activeStarts.set(stage, performance.now());
  }

  end(stage: string): number {
    const started = this.activeStarts.get(stage);
    if (started === undefined) return 0;
    this.activeStarts.delete(stage);
    const elapsed = Math.max(0, Math.round((performance.now() - started) * 10) / 10);
    this.durationsMs.set(stage, elapsed);
    return elapsed;
  }

  record(stage: string, durationMs: number): void {
    if (!Number.isFinite(durationMs) || durationMs < 0) return;
    this.durationsMs.set(stage, Math.round(durationMs * 10) / 10);
  }

  async measure<T>(stage: string, fn: () => Promise<T>): Promise<T> {
    this.start(stage);
    try {
      return await fn();
    } finally {
      this.end(stage);
    }
  }

  totalMs(): number {
    return Math.max(0, Math.round((performance.now() - this.originMs) * 10) / 10);
  }

  toObject(): PerfStageSnapshot {
    const out: PerfStageSnapshot = {};
    for (const [k, v] of this.durationsMs.entries()) {
      out[k] = v;
    }
    if (out.total === undefined) {
      out.total = this.totalMs();
    }
    return out;
  }

  toServerTimingHeader(): string {
    const entries: string[] = [];
    for (const [stage, dur] of this.durationsMs.entries()) {
      const safeToken = stage.replace(/[^a-zA-Z0-9_-]/g, "_");
      entries.push(`${safeToken};dur=${dur.toFixed(1)}`);
    }
    if (!this.durationsMs.has("total")) {
      entries.push(`total;dur=${this.totalMs().toFixed(1)}`);
    }
    return entries.join(", ");
  }
}

export function createPerfTimer(): PerfTimer {
  return new PerfTimer();
}
