import type { PlayerModel } from './renderer';

export function idleEntries(model: PlayerModel) {
  return model.spec.motions.find((group: { name: string }) => /^idle$/i.test(group.name))?.entries ?? [];
}

export class MotionOrder {
  mode = '0';
  private remaining: number[] = [];
  private last = -1;

  reset(mode: string) {
    this.mode = mode;
    this.remaining = [];
    this.last = -1;
  }

  next(count: number) {
    if (this.mode === 'sequence') this.last = (this.last + 1) % count;
    else if (this.mode === 'random') this.last = Math.floor(Math.random() * count);
    else if (this.mode === 'shuffle') {
      if (!this.remaining.length) {
        this.remaining = Array.from({ length: count }, (_, i) => i);
        for (let i = count - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [this.remaining[i], this.remaining[j]] = [this.remaining[j], this.remaining[i]];
        }
        if (count > 1 && this.remaining.at(-1) === this.last) this.remaining.reverse();
      }
      this.last = this.remaining.pop()!;
    } else this.last = Number(this.mode);
    return this.last;
  }
}
