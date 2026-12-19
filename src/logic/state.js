// App state machine. Pure logic: feed (stable pose, poseChanged, snapped, t); read sim parameters.
//
//   IDLE --snap--> SPHERE (burst from centre)
//   SPHERE / DISSOLVE --fist--> FORMED (particles fly into the current model)
//   SPHERE / FORMED --open--> DISSOLVE (particles disperse organically; reversible via fist)
//   SPHERE / FORMED / DISSOLVE --peace ✌--> SPHERE + next model
//   SPHERE / FORMED / DISSOLVE --snap--> DISSOLVE (fade) --(1.2 s)--> IDLE
import { OPEN, FIST, PEACE } from './gestures.js';

export const IDLE = 'idle', SPHERE = 'sphere', FORMED = 'formed', DISSOLVE = 'dissolve';
export const SIM = { idle: 0, sphere: 1, formed: 2, dissolve: 3 };
export const DISSOLVE_S = 1.2, FADE_IN_S = 0.35;

export class WonderState {
  constructor(n, isMachine = () => false, start = 0) {
    this.n = n; this.isMachine = isMachine; this.index = start;
    this.state = IDLE; this.tState = 0; this.kick = false; this.fadeIn = false;
    this.dissolveFade = false;
    this.targetDirty = true;
    this.events = [];
  }
  go(s, t) { this.state = s; this.tState = t; }
  emit(e) { this.events.push(e); }

  consumeKick() { const k = this.kick; this.kick = false; return k; }

  advance(step) {
    this.index = (((this.index + step) % this.n) + this.n) % this.n;
    this.targetDirty = true;
  }

  update(pose, changed, snapped, t) {
    if (snapped) {
      if (this.state === IDLE) { this.dissolveFade = false; this.go(SPHERE, t); this.kick = true; this.fadeIn = true; this.emit('snap'); }
      else if (this.state === SPHERE || this.state === FORMED || this.state === DISSOLVE) { this.dissolveFade = true; this.go(DISSOLVE, t); this.emit('dissolve'); }
    } else if (changed && pose === PEACE && (this.state === SPHERE || this.state === FORMED || this.state === DISSOLVE)) {
      this.dissolveFade = false; this.advance(1); this.go(SPHERE, t); this.fadeIn = false; this.emit('next');
    } else if (pose === FIST && ((this.state === SPHERE && (changed || t - this.tState > 0.35)) || (this.state === DISSOLVE && !this.dissolveFade && (changed || t - this.tState > 0.25)))) {
      this.dissolveFade = false; this.go(FORMED, t); this.fadeIn = false; this.emit('form');
    } else if (pose === OPEN && ((this.state === FORMED && (changed || t - this.tState > 0.25)) || (changed && this.state === SPHERE))) {
      this.dissolveFade = false; this.go(DISSOLVE, t); this.fadeIn = false; this.emit('dissolve');
    }
    if (this.state === DISSOLVE && this.dissolveFade && t - this.tState >= DISSOLVE_S) this.go(IDLE, t);
  }

  select(i, t) {
    if (i === this.index && this.state !== IDLE && this.state !== DISSOLVE) return;
    this.index = ((i % this.n) + this.n) % this.n; this.targetDirty = true;
    this.dissolveFade = false;
    if (this.state === IDLE || this.state === DISSOLVE) { this.go(SPHERE, t); this.kick = true; this.fadeIn = true; }
    else this.go(SPHERE, t);
    this.emit('select');
  }

  simMode() { return SIM[this.state]; }
  formT(t) { return this.state === FORMED ? t - this.tState : 0; }
  alpha(t) {
    const dt = t - this.tState;
    if (this.state === IDLE) return 0;
    if (this.state === DISSOLVE) {
      if (this.dissolveFade) return Math.max(0, 1 - dt / DISSOLVE_S);
      return Math.max(0.75, 1 - 0.25 * Math.min(1, dt / 0.8));
    }
    if (this.state === SPHERE && this.fadeIn) return Math.min(1, 0.15 + dt / FADE_IN_S);
    return 1;
  }
}
