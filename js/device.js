// What we are running on, and how hard to push it.

// iPadOS Safari introduces itself as a Mac; the giveaway is that no Mac has a touch screen.
export function isTouchDevice(nav = typeof navigator !== 'undefined' ? navigator : null) {
  if (!nav) return false;
  const ua = nav.userAgent || '';
  if (/iPad|iPhone|iPod|Android/i.test(ua)) return true;
  return /Mac/i.test(nav.platform || ua) && (nav.maxTouchPoints || 0) > 1;
}

// Trades resolution for frame rate. Feed it every real frame time in ms; it answers with a new
// resolution level (1 = the preset's own) when one is due, otherwise null.
//   - drops hard when far off the pace, gently when close
//   - climbs back once frames are fast again, so a stutter while scenery loads is not permanent
//   - gives resolution back if lowering it bought nothing: then the GPU is not the limit
//     (Low Power Mode holds Safari at 30 fps whatever we draw)
const WINDOW = 1500, SLOW = 25, FAST = 18.5, FLOOR = 0.45;
export class FrameGovernor {
  constructor() { this.reset(); }
  reset() {
    this.level = 1; this.ceiling = 1;
    this.calm = 0; this.lock = 0; this.lockFor = 60000;
    this.trial = null;          // { from, avg } while waiting to see what a drop bought
    this.climbed = false;
    this.clear();
  }
  clear() { this.sum = 0; this.count = 0; }
  // the first window after a change holds the reallocation hitch
  set(level) { this.level = level; this.settling = true; this.clear(); return level; }

  frame(ms) {
    if (!(ms > 0) || ms > 1000) return null;   // tab was hidden
    this.lock = Math.max(0, this.lock - ms);
    this.sum += ms; this.count++;
    if (this.sum < WINDOW || this.count < 3) return null;
    const avg = this.sum / this.count;
    this.clear();
    if (this.settling) { this.settling = false; return null; }
    if (this.lock > 0) return null;

    if (avg > SLOW) {
      this.calm = 0;
      if (this.climbed) { this.climbed = false; this.ceiling = this.level / 1.12; }
      if (this.trial && this.level <= this.trial.from * 0.75 && avg > this.trial.avg * 0.92) {
        const back = this.trial.from;
        this.trial = null; this.lock = this.lockFor; this.lockFor *= 2;
        return this.set(back);
      }
      if (this.level <= FLOOR) return null;
      if (!this.trial || avg < this.trial.avg * 0.92) this.trial = { from: this.level, avg };
      const step = Math.min(0.9, Math.max(0.6, Math.sqrt(17 / avg)));
      return this.set(Math.max(FLOOR, this.level * step));
    }
    this.trial = null;
    if (avg < FAST && this.level < this.ceiling) {
      if (this.calm >= 2) this.climbed = false;   // the last climb held; later stutters are not its fault
      if (++this.calm >= 5) { this.calm = 0; this.climbed = true; return this.set(Math.min(this.ceiling, this.level * 1.12)); }
    } else this.calm = 0;
    return null;
  }
}
