// Glue between hand landmarks and the state machine. Pure logic -> unit-testable with synthetic hands.
import { classify, openness, pinched, PoseDebouncer, SnapDetector, GESTURE_PROFILES, STANDARD, NONE } from './gestures.js';
import { WonderState } from './state.js';

export class Controller {
  constructor(n, isMachine = () => false, holdFrames = 4) {
    this.state = new WonderState(n, isMachine);
    this.debounce = new PoseDebouncer(holdFrames);
    this.snap = new SnapDetector();
    this.gestureSensitivity = 'standard';
    this.gestureProfile = STANDARD;
    this.pose = NONE;
    this.effPose = NONE;
    this.rawPose = NONE;
    this.openness = 0;          // 0 fist .. 1 open (raw, per camera frame)
    this.smoothOpenness = 0;    // EMA-smoothed openness for hysteresis
    this.lastPrimarySwitchT = -1e9;
    this.handX = 0.5;           // palm centre in mirrored image coordinates
    this.handY = 0.5;
    this.lastHandT = -1e9;
    this.landmarks = null;
    this.aspect = 1;            // image width / height (landmark x and y are normalized separately)
    this.roll = 0;              // smoothed hand twist in the image plane, radians (0 = fingers up, + = clockwise)
    this.pinch = false; this.pinchStart = false; this._pinchN = 0;   // debounced pinch + rising edge
    this.second = null; this.secondT = -1e9; this.primaryWrist = null;   // optional second hand (two-hand zoom)
    this.swipe = null; this.lastSwipeT = -1e9; this.prevHandX = 0.5; this.prevHandY = 0.5; this.handVx = 0;
    this.swipeStartX = 0.5; this.swipeStartY = 0.5; this.swipeStartT = 0;
    this.twoHandRoll = 0; this.lastSpread = null; this.clap = false; this.lastClapT = -1e9;
    this.secondPose = NONE; this.twoHandFist = false; this.twoHandOpen = false;
  }

  /** Select one of the bounded static-pose profiles. Unknown names safely restore Standard. */
  setGestureSensitivity(name) {
    this.gestureSensitivity = Object.hasOwn(GESTURE_PROFILES, name) ? name : 'standard';
    this.gestureProfile = GESTURE_PROFILES[this.gestureSensitivity];
    return this.gestureSensitivity;
  }

  /** All hands of one camera frame. The primary hand (gestures) is the one nearest the previous primary. */
  onHands(hands, t) {
    let primary = hands[0] || null, second = null;
    if (hands.length >= 2) {
      const ref = this.primaryWrist, dist = (h) => (ref ? Math.hypot(h[0][0] - ref[0], h[0][1] - ref[1]) : 0);
      [primary, second] = dist(hands[0]) <= dist(hands[1]) ? [hands[0], hands[1]] : [hands[1], hands[0]];
    }
    if (primary) this.primaryWrist = primary[0];
    this.second = second;
    if (second) this.secondT = t;
    if (primary && second) {
      const a = primary[9], b = second[9];
      this.twoHandRoll = Math.atan2(b[1] - a[1], (b[0] - a[0]) * this.aspect);
      const spread = Math.hypot((a[0] - b[0]) * this.aspect, a[1] - b[1]);
      if (this.lastSpread !== null && this.lastSpread - spread > 0.12 && spread < 0.18 && t - this.lastClapT > 0.9) {
        this.clap = true;
        this.lastClapT = t;
      }
      this.lastSpread = spread;
      this.secondPose = classify(second, this.gestureProfile, this.aspect);
      this.twoHandFist = this.pose === 'fist' && this.secondPose === 'fist';
      this.twoHandOpen = this.pose === 'open' && this.secondPose === 'open';
    } else {
      this.lastSpread = null;
      this.secondPose = NONE;
      this.twoHandFist = false;
      this.twoHandOpen = false;
    }
    return this.onHand(primary, t);
  }
  secondVisible(t) { return !!this.second && t - this.secondT < 0.35; }

  /** Hand twist from the wrist -> middle-knuckle direction; unaffected by opening/closing the fingers. */
  static rollOf(lm, aspect = 1) {
    return Math.atan2((lm[9][0] - lm[0][0]) * aspect, -(lm[9][1] - lm[0][1]));
  }

  /** Call once per camera frame (lm = 21 [x, y] pairs or null). Returns true if a snap fired. */
  onHand(lm, t) {
    const raw = classify(lm, this.gestureProfile, this.aspect);
    const [stable, changed] = this.debounce.update(raw);
    const snapped = this.snap.update(lm, t);
    this.rawPose = raw;
    this._pinchN = pinched(lm, this.aspect) ? this._pinchN + 1 : 0;
    const was = this.pinch;
    this.pinch = this._pinchN >= 3;
    this.pinchStart = this.pinchStart || (!was && this.pinch);        // latched until the app consumes it
    this.pose = stable;
    this.landmarks = lm;
    const rawOpen = lm ? openness(lm, this.gestureProfile, this.aspect) : this.openness;
    let rapidMotion = false;
    if (lm) {
      const hx = (lm[0][0] + lm[9][0]) / 2, hy = (lm[0][1] + lm[9][1]) / 2;
      const dt = t - this.lastHandT;
      const stepDist = Math.hypot(hx - this.prevHandX, hy - this.prevHandY);
      if (dt > 0.35 || stepDist > 0.15 || this.lastHandT < 0) {
        this.swipeStartX = hx; this.swipeStartY = hy; this.swipeStartT = t;
        this.handVx = 0;
        this.smoothOpenness = rawOpen;
      } else if (dt > 0.005) {
        this.handVx = (hx - this.prevHandX) / dt;
        const dx = hx - this.swipeStartX, dy = hy - this.swipeStartY, dur = t - this.swipeStartT;
        if (dur < 0.45 && dur > 0.1 && Math.abs(dy) < 0.12 && t - this.lastSwipeT > 1.0) {
          if (dx > 0.28) { this.swipe = 'right'; this.lastSwipeT = t; this.swipeStartX = hx; this.swipeStartT = t; }
          else if (dx < -0.28) { this.swipe = 'left'; this.lastSwipeT = t; this.swipeStartX = hx; this.swipeStartT = t; }
        }
        if (dur >= 0.45) { this.swipeStartX = hx; this.swipeStartY = hy; this.swipeStartT = t; }
        this.smoothOpenness += (rawOpen - this.smoothOpenness) * 0.45;
      }
      this.prevHandX = hx; this.prevHandY = hy;
      const r = Controller.rollOf(lm, this.aspect);
      const dRoll = t - this.lastHandT > 0.5 ? 0 : Math.atan2(Math.sin(r - this.roll), Math.cos(r - this.roll));
      if (t - this.lastHandT > 0.5) this.roll = r;
      else this.roll += dRoll * 0.5;
      rapidMotion = Math.abs(this.handVx) > 1.4 || Math.abs(dRoll) > 0.38;
      this.openness = rawOpen;
      this.handX = hx;
      this.handY = hy;
      this.lastHandT = t;
    }
    let effPose = stable, effChanged = changed;
    if (this.second && (stable === 'open' || stable === 'fist')) {
      effPose = 'other'; effChanged = false;
    } else if (stable === 'open' || stable === 'fist') {
      const openMin = this.gestureSensitivity === 'forgiving' ? 0.55 : 0.62;
      const fistMax = this.gestureSensitivity === 'forgiving' ? 0.45 : 0.38;
      const passThreshold = (stable === 'open' && this.smoothOpenness >= openMin) || (stable === 'fist' && this.smoothOpenness <= fistMax);
      if (!passThreshold || rapidMotion || (changed && t - this.lastPrimarySwitchT < 0.22)) {
        effPose = 'other'; effChanged = false;
      } else if (changed) {
        this.lastPrimarySwitchT = t;
      }
    }
    this.effPose = effPose;
    this.state.update(effPose, effChanged, snapped, t);
    return snapped;
  }

  handVisible(t) { return t - this.lastHandT < 0.35; }

  // keyboard / UI fallbacks (also handy while tuning gestures)
  keySnap(t) { this.state.update(this.pose, false, true, t); }
  keyPose(pose, t) { this.state.update(pose, true, false, t); }
  tick(t) { this.state.update(this.second ? 'other' : this.effPose, false, false, t); }     // timers (DISSOLVE -> IDLE) without camera input
}
