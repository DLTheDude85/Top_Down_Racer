/* =====================================================================
   TOP DOWN RACER — script.js
   ---------------------------------------------------------------------
   What this file does (top to bottom):
     1. Settings + small helpers (storage, sound, vibration)
     2. The tracks: a few hand-placed points that are smoothed into a loop
     3. Game state (your car, the three rival cars, the race clock)
     4. Car physics + the rival drivers ("AI") + one step(dt) that moves the race forward
     5. Drawing everything on the <canvas> (all the art is drawn with code)
     6. Input: keyboard, and touch / mouse "hold left, middle or right"
     7. Overlay card, HUD, scoreboard, buttons, and start-up

   Coordinates: the play area is a fixed "logical" size of 600 x 600 units.
   The canvas is scaled to fit the screen, so the same numbers work on a
   phone and on a desktop. You see the WHOLE track from above (no scrolling).

   How the race works: your car speeds up by itself. You steer left and
   right and can brake. Staying on the grey road is fastest; the grass slows
   you down. Yellow arrows on the road give a short speed boost. Finish
   3 laps before the rival cars do.

   How "progress" is measured: the track is a loop of 240 points (the
   "centreline"). Every car remembers which point it is nearest to, and a
   running total "prog" (points travelled). One lap = 240 points, so
   prog / 240 is the number of laps done. Because it only counts small steps
   along the road, there is no way to win by cutting across the grass.
   ===================================================================== */
(() => {
  'use strict';

  /* ---------------------------------------------------------------
     1. SETTINGS
     --------------------------------------------------------------- */
  const W = 600, H = 600;            // logical play-area size
  const HW = 40;                     // half the width of the road (road is 80 units wide)
  const M = 240;                     // number of points around the track loop
  const LAPS = 3;                    // laps in a race
  const CAR_L = 26, CAR_W = 14;      // car size (for drawing)
  const CAR_R = 10;                  // car "bump" radius
  const MAX_SPEED = 175;             // your top speed on the road (units/second)
  const ACCEL = 210;                 // how fast the car speeds up
  const BRAKE = 420;                 // how hard the brake is
  const TURN = 2.7;                  // how sharply the car turns (radians/second at moderate speed)
  const GRIP_ROAD = 7, GRIP_GRASS = 3.5;   // sideways grip: higher = sticks to the road, lower = slides more
  const GRASS_SLOW = 0.5;            // top speed on grass is half the normal top speed
  const BOOST_TIME = 1.1;            // seconds a boost lasts
  const BOOST_MULT = 1.35;           // top speed while boosting
  const COUNTDOWN = 3;               // seconds of "3, 2, 1" before the start

  // Difficulty: ai = how fast the rival cars' top speed is compared with yours.
  const DIFFS = {
    easy:   { ai: 0.80, label: 'Easy' },
    normal: { ai: 0.91, label: 'Normal' },
    hard:   { ai: 0.99, label: 'Hard' }
  };

  // The tracks. "pts" are points the road passes through (smoothed into curves). "pads" are where the
  // boost arrows go, as a fraction (0 to 1) of the way around the lap. Point 1 is where the start line is.
  const TRACKS = [
    { name: 'Sunny Loop', pts: [[300,95],[470,105],[520,200],[470,290],[520,390],[460,490],[320,510],[250,440],[170,500],[85,440],[95,320],[150,230],[90,160],[170,100]], pads: [0.18, 0.5, 0.8] },
    { name: 'Twisty Ridge', pts: [[110,110],[300,80],[500,120],[510,250],[380,300],[290,230],[210,310],[300,400],[500,420],[500,520],[300,530],[110,500],[80,350],[130,230]], pads: [0.12, 0.45, 0.78] },
    { name: 'Zig Zag Hill', pts: [[90,300],[90,140],[200,80],[300,160],[400,80],[510,140],[510,300],[420,360],[510,440],[480,520],[360,540],[300,460],[220,540],[110,500]], pads: [0.15, 0.5, 0.85] }
  ];

  // Colours for the canvas art.
  const COL = {
    grass: '#2e7d3a', grassLite: '#34883f', tree: '#1f5c2a', treeLite: '#2f8a3c',
    kerbRed: '#e63946', kerbWhite: '#f1f5f9', road: '#3a3e46', roadLine: 'rgba(255,255,255,.5)',
    pad: '#ffd60a', skid: 'rgba(15,15,18,.35)'
  };
  // The four cars: you are red, the rivals are blue, white and purple.
  const CAR_COLORS = ['#ff3b30', '#3b82f6', '#e5e7eb', '#a855f7'];

  /* ---------------------------------------------------------------
     Tiny helpers
     --------------------------------------------------------------- */
  const $ = id => document.getElementById(id);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const rnd = (a, b) => a + Math.random() * (b - a);
  // Turn any angle into the range -PI..PI (so "how far do I need to turn" is always the short way round).
  const wrapAngle = a => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };

  // Safe localStorage wrapper: private browsing or blocked storage must never break the game.
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* ignore */ } }
  };

  // Build a DOM element in one line: el('div','cls','text').
  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  }
  // Seconds -> "12.3" or "1:05.2" for the clock and results.
  function fmt(t) {
    if (t === null || t === undefined || !isFinite(t)) return '—';
    const m = Math.floor(t / 60), s = t - m * 60;
    return m ? m + ':' + (s < 10 ? '0' : '') + s.toFixed(1) : s.toFixed(1);
  }
  const ordinal = n => n + (n === 1 ? 'st' : n === 2 ? 'nd' : n === 3 ? 'rd' : 'th');

  /* ---------------------------------------------------------------
     SOUND — made with the Web Audio API (no sound files needed).
     The AudioContext is created lazily on the first tap/click, because
     browsers only allow audio after a user gesture.
     --------------------------------------------------------------- */
  let actx = null;
  let soundOn = true;
  function audio() {
    if (!actx) {
      try { actx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { actx = null; }
    }
    if (actx && actx.state === 'suspended') actx.resume();
    return actx;
  }
  // Play one short beep: freq (Hz), dur (s), options for wave type, volume, delay and pitch slide.
  function tone(freq, dur, o = {}) {
    if (!soundOn) return;
    const a = audio(); if (!a) return;
    const t0 = a.currentTime + (o.delay || 0);
    const osc = a.createOscillator(), g = a.createGain();
    osc.type = o.type || 'square';
    osc.frequency.setValueAtTime(freq, t0);
    if (o.slide) osc.frequency.exponentialRampToValueAtTime(Math.max(30, o.slide), t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(o.vol || 0.08, t0 + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g); g.connect(a.destination);
    osc.start(t0); osc.stop(t0 + dur + 0.02);
  }
  const sfx = {
    beep()  { tone(440, 0.18, { type: 'square', vol: 0.07 }); },                                       // "3, 2, 1"
    go()    { tone(880, 0.4, { type: 'square', vol: 0.08 }); },                                        // "GO!"
    boost() { tone(300, 0.35, { type: 'sawtooth', vol: 0.06, slide: 1100 }); },
    bump()  { tone(120, 0.12, { type: 'square', vol: 0.07, slide: 60 }); },
    lap()   { tone(660, 0.1, { type: 'triangle', vol: 0.09 }); tone(990, 0.14, { type: 'triangle', vol: 0.09, delay: 0.09 }); },
    win()   { [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.16, { type: 'triangle', delay: i * 0.11, vol: 0.1 })); },
    lose()  { tone(330, 0.2, { type: 'triangle', vol: 0.08 }); tone(247, 0.35, { type: 'triangle', vol: 0.08, delay: 0.18 }); }
  };
  // The engine hum: one steady oscillator whose pitch follows your speed. Started when the race starts, stopped on pause/finish.
  const engine = {
    osc: null, gain: null,
    update(frac) {
      if (!soundOn) { this.stop(); return; }
      const a = audio(); if (!a) return;
      if (!this.osc) {
        try {
          this.osc = a.createOscillator(); this.gain = a.createGain();
          this.osc.type = 'sawtooth'; this.gain.gain.value = 0.02;
          this.osc.connect(this.gain); this.gain.connect(a.destination); this.osc.start();
        } catch (e) { this.osc = null; return; }
      }
      this.osc.frequency.setTargetAtTime(55 + clamp(frac, 0, 1.4) * 110, a.currentTime, 0.05);
    },
    stop() {
      if (this.osc) { try { this.osc.stop(); } catch (e) { /* ignore */ } try { this.osc.disconnect(); this.gain.disconnect(); } catch (e) { /* ignore */ } }
      this.osc = this.gain = null;
    }
  };
  // Short vibration on phones that support it (ignored elsewhere).
  const buzz = ms => { try { if (navigator.vibrate) navigator.vibrate(ms); } catch (e) { /* ignore */ } };
  // Unlock audio on the very first touch/click.
  document.addEventListener('pointerdown', () => audio(), { once: true });

  /* ---------------------------------------------------------------
     Saved data: your choices (difficulty, track, sound) and the scoreboard.
     Best race times are kept separately for each difficulty + track.
     --------------------------------------------------------------- */
  const prefs = Object.assign({ diff: 'normal', track: 0, sound: true }, store.get('racer-prefs', {}));
  const data  = Object.assign({ best: {}, races: 0, wins: 0 }, store.get('racer-data', {}));
  if (!DIFFS[prefs.diff]) prefs.diff = 'normal';
  if (!(prefs.track >= 0 && prefs.track < TRACKS.length)) prefs.track = 0;
  soundOn = prefs.sound !== false;
  const savePrefs = () => store.set('racer-prefs', prefs);
  const saveData  = () => store.set('racer-data', data);
  const diff = () => DIFFS[prefs.diff];
  const bestKey = () => prefs.diff + '-' + prefs.track;

  /* ---------------------------------------------------------------
     2. THE TRACKS
     We only store ~14 points per track. buildTrack() smooths them into a loop
     (a "Catmull-Rom spline", a standard curve that passes through every point),
     then spaces exactly M = 240 points evenly around it. Those are the "centreline".
     --------------------------------------------------------------- */
  function buildTrack(def) {
    const c = def.pts, n = c.length, dense = [];
    for (let i = 0; i < n; i++) {
      const p0 = c[(i + n - 1) % n], p1 = c[i], p2 = c[(i + 1) % n], p3 = c[(i + 2) % n];
      for (let s = 0; s < 24; s++) {
        const t = s / 24, t2 = t * t, t3 = t2 * t;
        const f = (a, b, cc, d) => 0.5 * ((2 * b) + (-a + cc) * t + (2 * a - 5 * b + 4 * cc - d) * t2 + (-a + 3 * b - 3 * cc + d) * t3);
        dense.push({ x: f(p0[0], p1[0], p2[0], p3[0]), y: f(p0[1], p1[1], p2[1], p3[1]) });
      }
    }
    // Total length of the dense loop, then pick M evenly spaced points along it.
    const cum = [0];
    for (let i = 1; i <= dense.length; i++) {
      const a = dense[i - 1], b = dense[i % dense.length];
      cum.push(cum[i - 1] + Math.hypot(b.x - a.x, b.y - a.y));
    }
    const total = cum[cum.length - 1], P = [];
    let k = 0;
    for (let j = 0; j < M; j++) {
      const target = j * total / M;
      while (cum[k + 1] < target) k++;
      const a = dense[k], b = dense[(k + 1) % dense.length], f = (target - cum[k]) / ((cum[k + 1] - cum[k]) || 1);
      P.push({ x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f });
    }
    // Direction the road points at each place (angle of the line from the previous point to the next).
    const ang = P.map((p, i) => { const a = P[(i + M - 1) % M], b = P[(i + 1) % M]; return Math.atan2(b.y - a.y, b.x - a.x); });
    // Boost pads sit on the centreline.
    const pads = def.pads.map(f => { const i = Math.round(f * M) % M; return { i, x: P[i].x, y: P[i].y, a: ang[i] }; });
    // Scenery: little trees scattered on the grass, never near the road (the pattern is fixed, so it looks the same every time).
    const trees = [];
    for (let i = 0; i < 90 && trees.length < 34; i++) {
      const x = (i * 97 + 31) % W, y = (i * 173 + 57) % H;
      let near = 1e9;
      for (let j = 0; j < M; j += 3) near = Math.min(near, Math.hypot(P[j].x - x, P[j].y - y));
      if (near > HW + 34) trees.push({ x, y, r: 9 + (i * 7) % 8 });
    }
    return { name: def.name, P, ang, pads, trees, length: total };
  }
  const TRACK_DATA = TRACKS.map(buildTrack);
  let track = TRACK_DATA[prefs.track];

  /* ---------------------------------------------------------------
     3. GAME STATE
     status: 'ready' (menu) → 'countdown' (3-2-1) → 'playing' → 'over' (results). 'paused' can happen during the last two.
     --------------------------------------------------------------- */
  const S = {
    status: 'ready', resumeTo: 'playing',
    cars: [],              // cars[0] is YOU; the rest are rivals
    t: 0,                  // race clock (seconds)
    cd: 0, cdShown: 0,     // countdown seconds left / last number beeped
    goT: 0,                // how long the "GO!" text stays on screen
    steer: 0,              // your smoothed steering (-1 left … +1 right)
    lapStart: 0, lapTimes: [], bestLap: null,
    place: 1, wrong: false, newBest: false, lastBump: 0,
    parts: [], popups: []
  };
  const keys = { left: false, right: false, brake: false };   // keyboard
  const touch = { dir: 0, brake: false };                      // touch / mouse: -1 left, 1 right, brake for the middle

  // Total laps' worth of points, and how many laps a car has completed.
  const lapsDone = c => Math.floor(c.prog / M);

  // Make one car sitting on the start grid. slot 0..3: slot 0/1 are the front row, 2/3 the second row.
  function makeCar(slot, isPlayer) {
    const row = slot >> 1, side = (slot & 1) ? 1 : -1;
    const idx = (M - 3 - row * 4 + M) % M;
    const p = track.P[idx], a = track.ang[idx];
    const lane = side * 16;
    return {
      isPlayer, slot, color: CAR_COLORS[0],
      x: p.x + Math.cos(a + Math.PI / 2) * lane, y: p.y + Math.sin(a + Math.PI / 2) * lane, a,
      vx: 0, vy: 0, speed: 0, idx, prog: idx - M, dist: lane, prevLaps: -1,
      boost: 0, padCool: {}, finishT: null,
      lane: side * 14, skill: 1, stuck: 0
    };
  }

  /* ---------------------------------------------------------------
     4. PHYSICS + RIVAL DRIVERS
     --------------------------------------------------------------- */
  // Find which centreline point a car is nearest to (only looking a little behind and ahead of where it was),
  // add the step it moved to its running "prog" total, and remember how far from the road centre it is.
  function locate(c) {
    let best = 1e12, bi = c.idx;
    for (let k = -6; k <= 14; k++) {
      const i = (c.idx + k + M) % M, p = track.P[i];
      const d2 = (p.x - c.x) * (p.x - c.x) + (p.y - c.y) * (p.y - c.y);
      if (d2 < best) { best = d2; bi = i; }
    }
    const delta = ((((bi - c.idx) % M) + M + M / 2) % M) - M / 2;
    c.prog += delta; c.idx = bi; c.dist = Math.sqrt(best);
  }

  // Move one car forward in time. ctl = { steer: -1..1, brake: true/false }. The car always "wants" to go forward (auto-gas).
  function moveCar(c, ctl, dt, topSpeed) {
    const onRoad = c.dist <= HW;
    // 1) Turn the car (turning needs speed — a parked car can't spin on the spot).
    const fwdNow = c.vx * Math.cos(c.a) + c.vy * Math.sin(c.a);
    const turnPower = clamp(Math.abs(fwdNow) / 70, 0, 1) * (fwdNow < 0 ? -1 : 1) / (1 + Math.abs(fwdNow) / 450);
    c.a = wrapAngle(c.a + ctl.steer * TURN * turnPower * dt);
    // 2) Split the velocity into "forward" and "sideways" parts relative to where the car now points.
    const fx = Math.cos(c.a), fy = Math.sin(c.a), lx = -fy, ly = fx;
    let vf = c.vx * fx + c.vy * fy, vl = c.vx * lx + c.vy * ly;
    // 3) Engine, brake, grass and boost.
    const cap = topSpeed * (onRoad ? 1 : GRASS_SLOW) * (c.boost > 0 ? BOOST_MULT : 1);
    if (ctl.brake) { vf -= BRAKE * dt; if (vf < -50) vf = -50; }
    else if (vf < cap) vf = Math.min(cap, vf + ACCEL * (c.boost > 0 ? 1.8 : 1) * dt);
    if (vf > cap) vf -= (vf - cap) * Math.min(1, 3 * dt);         // too fast for this surface: ease back down
    if (!onRoad) vf -= vf * 0.8 * dt;                              // extra grass drag
    // 4) Sideways grip: the sideways part fades away, so the car slides a little in corners before gripping.
    vl *= Math.exp(-(onRoad ? GRIP_ROAD : GRIP_GRASS) * dt);
    c.vx = fx * vf + lx * vl; c.vy = fy * vf + ly * vl;
    c.speed = vf; c.slide = Math.abs(vl);
    c.x += c.vx * dt; c.y += c.vy * dt;
    // 5) The edge of the play area is a soft wall.
    const m = 12;
    if (c.x < m) { c.x = m; c.vx = Math.abs(c.vx) * 0.4; }
    if (c.x > W - m) { c.x = W - m; c.vx = -Math.abs(c.vx) * 0.4; }
    if (c.y < m) { c.y = m; c.vy = Math.abs(c.vy) * 0.4; }
    if (c.y > H - m) { c.y = H - m; c.vy = -Math.abs(c.vy) * 0.4; }
    if (c.boost > 0) c.boost = Math.max(0, c.boost - dt);
  }

  // The rival driver: look a little way ahead along the road, steer toward that spot, and ease off in sharp corners.
  function aiControl(c) {
    const look = 9 + Math.round(clamp(c.speed / 40, 0, 4));         // points ahead to aim at (faster = look further)
    const ti = (c.idx + look) % M, tp = track.P[ti], ta = track.ang[ti];
    const tx = tp.x + Math.cos(ta + Math.PI / 2) * c.lane, ty = tp.y + Math.sin(ta + Math.PI / 2) * c.lane;
    const want = Math.atan2(ty - c.y, tx - c.x);
    const steer = clamp(wrapAngle(want - c.a) * 2.6, -1, 1);
    const curve = Math.abs(wrapAngle(track.ang[(c.idx + 16) % M] - track.ang[c.idx]));   // how sharp the road ahead bends
    const targetSpeed = MAX_SPEED * c.topFrac * clamp(1 - curve * 0.5, 0.58, 1);
    return { steer, brake: c.speed > targetSpeed + 22, top: c.topFrac };
  }

  // Bounce two touching cars apart a little, and slow them down a touch.
  function collide(a, b) {
    const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy), min = CAR_R * 2;
    if (d >= min || d === 0) return;
    const nx = dx / d, ny = dy / d, push = (min - d) / 2;
    a.x -= nx * push; a.y -= ny * push; b.x += nx * push; b.y += ny * push;
    const rel = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;           // closing speed
    if (rel < 0) { a.vx += nx * rel * 0.5; a.vy += ny * rel * 0.5; b.vx -= nx * rel * 0.5; b.vy -= ny * rel * 0.5; }
    a.vx *= 0.97; a.vy *= 0.97; b.vx *= 0.97; b.vy *= 0.97;
    if ((a.isPlayer || b.isPlayer) && S.t - S.lastBump > 0.25) {
      S.lastBump = S.t; sfx.bump(); buzz(25);
      spark((a.x + b.x) / 2, (a.y + b.y) / 2, 6);
    }
  }

  // Dust, sparks and boost flames.
  function spark(x, y, n) { for (let i = 0; i < n; i++) S.parts.push({ x, y, vx: rnd(-60, 60), vy: rnd(-60, 60), life: rnd(0.2, 0.4), max: 0.4, r: rnd(1.5, 2.5), color: '#ffd60a' }); }
  function puff(x, y, color, r) { S.parts.push({ x, y, vx: rnd(-15, 15), vy: rnd(-15, 15), life: rnd(0.3, 0.55), max: 0.55, r: r || rnd(2, 4), color }); }

  // One step of the race clock. dt = seconds since the last step.
  function step(dt) {
    if (S.status === 'countdown') {
      S.cd -= dt;
      const n = Math.ceil(S.cd);
      if (n >= 1 && n !== S.cdShown) { S.cdShown = n; sfx.beep(); }
      if (S.cd <= 0) { S.status = 'playing'; S.goT = 0.8; sfx.go(); updateButtons(); }
      return;
    }
    if (S.status !== 'playing') return;
    S.t += dt; S.goT = Math.max(0, S.goT - dt);
    const me = S.cars[0];
    // Your controls: keyboard first, then touch/mouse. Steering eases in so it feels smooth, not twitchy.
    const want = (keys.right ? 1 : 0) - (keys.left ? 1 : 0) || touch.dir;
    S.steer += clamp(want - S.steer, -dt * 7, dt * 7);
    // Rubber band: a rival far ahead of you eases off a little and one far behind speeds up a little, so races stay close.
    for (const c of S.cars) {
      let ctl;
      if (c.isPlayer) ctl = { steer: S.steer, brake: keys.brake || touch.brake };
      else {
        const gap = clamp((c.prog - me.prog) / M, -1, 1);          // laps ahead of you (+) or behind (-)
        c.topFrac = diff().ai * c.skill * clamp(1 - gap * 0.35, 0.9, 1.1);
        ctl = aiControl(c);
      }
      moveCar(c, ctl, dt, MAX_SPEED * (c.isPlayer ? 1 : c.topFrac));
      locate(c);
      // Boost pads.
      for (let pi = 0; pi < track.pads.length; pi++) {
        const p = track.pads[pi];
        if (c.padCool[pi] > 0) { c.padCool[pi] -= dt; continue; }
        if (Math.hypot(c.x - p.x, c.y - p.y) < 22) {
          c.padCool[pi] = 2; c.boost = BOOST_TIME;
          c.vx += Math.cos(c.a) * 50; c.vy += Math.sin(c.a) * 50;
          if (c.isPlayer) { sfx.boost(); buzz(40); popup('BOOST!', c.x, c.y - 24, '#ffd60a'); }
        }
      }
      // Rival stuck (spun round, jammed against the edge)? After 2 seconds, put it back on the road facing the right way.
      if (!c.isPlayer) {
        c.stuck = Math.abs(c.speed) < 15 ? c.stuck + dt : 0;
        if (c.stuck > 2) {
          const p = track.P[c.idx]; c.x = p.x; c.y = p.y; c.a = track.ang[c.idx]; c.vx = c.vy = 0; c.stuck = 0;
        }
      }
      // Particles: dust off the road, boost flames, and skid marks when sliding.
      if (c.dist > HW && Math.abs(c.speed) > 40 && Math.random() < 0.5) puff(c.x - Math.cos(c.a) * 10, c.y - Math.sin(c.a) * 10, 'rgba(150,120,70,.7)');
      if (c.boost > 0 && Math.random() < 0.8) puff(c.x - Math.cos(c.a) * 14, c.y - Math.sin(c.a) * 14, Math.random() < 0.5 ? '#ffd60a' : '#ff7b00', 3);
      if (c.isPlayer && c.slide > 55 && c.dist <= HW + 6) skid(c);
      // Laps.
      const L = lapsDone(c);
      if (L > c.prevLaps) {
        if (c.isPlayer) {
          if (L >= 1 && L < LAPS) {                                // finished a lap (not the last one)
            S.lapTimes.push(S.t - S.lapStart);
            S.bestLap = S.bestLap === null ? S.lapTimes[S.lapTimes.length - 1] : Math.min(S.bestLap, S.lapTimes[S.lapTimes.length - 1]);
            S.lapStart = S.t; sfx.lap(); popup('LAP ' + (L + 1), W / 2, H / 2 - 40, '#ffffff', 1.1);
          } else if (L === 0) S.lapStart = S.t;                    // crossed the start line for the first time
        }
        c.prevLaps = L;
      }
      if (L >= LAPS && c.finishT === null) {
        c.finishT = S.t;
        if (c.isPlayer) { finishRace(); return; }
      }
    }
    // Bumping.
    for (let i = 0; i < S.cars.length; i++) for (let j = i + 1; j < S.cars.length; j++) collide(S.cars[i], S.cars[j]);
    // Wrong-way warning: moving fast against the direction of the road.
    const tang = track.ang[me.idx];
    S.wrong = (me.vx * Math.cos(tang) + me.vy * Math.sin(tang)) < -35;
    engine.update(Math.abs(me.speed) / MAX_SPEED);
    updateHud();
  }

  // Dust/sparks/popup text drift and fade. Runs every frame, even when the race has stopped, so the last effects finish nicely.
  function stepFx(dt) {
    for (const p of S.parts) { p.x += p.vx * dt; p.y += p.vy * dt; p.life -= dt; }
    S.parts = S.parts.filter(p => p.life > 0);
    for (const p of S.popups) { p.y -= 22 * dt; p.life -= dt; }
    S.popups = S.popups.filter(p => p.life > 0);
  }
  function popup(text, x, y, color, life) { S.popups.push({ text, x, y, color: color || '#fff', life: life || 0.9, max: life || 0.9 }); }

  // Your position right now: 1 + the number of cars ahead of you (cars that already finished count as ahead).
  function myPlace() {
    const me = S.cars[0];
    return 1 + S.cars.filter(c => c !== me && (c.finishT !== null || c.prog > me.prog)).length;
  }

  // You crossed the finish line.
  function finishRace() {
    S.status = 'over';
    engine.stop();
    keys.left = keys.right = keys.brake = false; touch.dir = 0; touch.brake = false;
    S.place = 1 + S.cars.filter(c => !c.isPlayer && c.finishT !== null).length;
    const time = S.cars[0].finishT;
    S.lapTimes.push(time - S.lapStart);                              // the final lap
    S.bestLap = S.bestLap === null ? S.lapTimes[S.lapTimes.length - 1] : Math.min(S.bestLap, S.lapTimes[S.lapTimes.length - 1]);
    data.races++;
    if (S.place === 1) data.wins++;
    const prev = data.best[bestKey()];
    S.newBest = !(prev > 0) || time < prev;
    if (S.newBest) data.best[bestKey()] = Math.round(time * 100) / 100;
    saveData();
    if (S.place === 1) { sfx.win(); setTimeout(() => { if (S.place === 1) buzz(80); }, 0); } else sfx.lose();
    updateHud(); updateStats(); updateButtons();
    const titles = ['', 'You win! 🏆', 'Second place!', 'Third place!', 'Last place — try again!'];
    showOverlay(titles[S.place], [
      ordinal(S.place) + ' of ' + S.cars.length + ' · Time ' + fmt(time) + (S.newBest ? ' — new best! 🎉' : ''),
      'Fastest lap ' + fmt(S.bestLap) + ' · Best (' + diff().label + ', ' + track.name + '): ' + fmt(data.best[bestKey()])
    ], [
      { label: 'Race again', fn: () => newRace(true) },
      { label: 'Change track', fn: () => newRace(false), alt: true }
    ]);
  }

  /* ---------------------------------------------------------------
     5. DRAWING
     The canvas is resized to fit its wrapper, and scaled by devicePixelRatio
     so lines stay crisp on retina/phone screens. In tests (no canvas support) ctx is null and we skip drawing.
     The road and scenery never change during a race, so they are painted once onto a hidden
     "layer" canvas and just copied each frame (much faster, saves phone battery).
     --------------------------------------------------------------- */
  const canvas = $('board');
  const ctx = canvas && canvas.getContext ? canvas.getContext('2d') : null;
  const trackLayer = document.createElement('canvas');     // road + grass
  const skidLayer = document.createElement('canvas');      // tyre marks (grow as you slide)
  let scale = 1;       // canvas pixels per logical unit

  function resize() {
    const wrap = $('boardWrap');
    const cssW = wrap.clientWidth || 400;
    const cssH = Math.round(cssW * H / W);
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    canvas.style.height = cssH + 'px';
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
    scale = canvas.width / W;
    buildLayers();
    draw();
  }

  // Draw the track path (a closed loop through the centreline) into g.
  function trackPath(g) {
    g.beginPath();
    track.P.forEach((p, i) => i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y));
    g.closePath();
  }
  // Paint grass, trees, kerbs, road, centre line and the start/finish line onto the hidden layer; reset the tyre marks.
  function buildLayers() {
    trackLayer.width = skidLayer.width = canvas.width;
    trackLayer.height = skidLayer.height = canvas.height;
    const g = trackLayer.getContext && trackLayer.getContext('2d');
    if (!g) return;
    g.setTransform(scale, 0, 0, scale, 0, 0);
    g.fillStyle = COL.grass; g.fillRect(0, 0, W, H);
    g.fillStyle = COL.grassLite;                                    // mowed-lawn stripes
    for (let x = 0; x < W; x += 80) g.fillRect(x, 0, 40, H);
    for (const t of track.trees) {
      g.fillStyle = 'rgba(0,0,0,.18)'; g.beginPath(); g.arc(t.x + 3, t.y + 4, t.r, 0, 7); g.fill();
      g.fillStyle = COL.tree; g.beginPath(); g.arc(t.x, t.y, t.r, 0, 7); g.fill();
      g.fillStyle = COL.treeLite; g.beginPath(); g.arc(t.x - t.r * 0.25, t.y - t.r * 0.25, t.r * 0.6, 0, 7); g.fill();
    }
    g.lineJoin = 'round'; g.lineCap = 'butt';
    trackPath(g);
    g.lineWidth = HW * 2 + 20; g.strokeStyle = 'rgba(0,0,0,.2)'; g.stroke();         // soft shadow
    g.lineWidth = HW * 2 + 12; g.strokeStyle = COL.kerbWhite; g.stroke();            // kerbs: white…
    g.setLineDash([14, 14]); g.strokeStyle = COL.kerbRed; g.stroke(); g.setLineDash([]);   // …with red dashes on top
    g.lineWidth = HW * 2; g.strokeStyle = COL.road; g.stroke();                       // asphalt
    g.lineWidth = 2; g.setLineDash([10, 14]); g.strokeStyle = COL.roadLine; g.stroke(); g.setLineDash([]);   // dashed centre line
    // Start / finish line: a chequered strip straight across the road at point 0.
    const p = track.P[0], a = track.ang[0];
    g.save(); g.translate(p.x, p.y); g.rotate(a);
    const sq = HW * 2 / 8;
    for (let r = 0; r < 2; r++) for (let i = 0; i < 8; i++) {
      g.fillStyle = (i + r) % 2 ? '#111' : '#fff';
      g.fillRect(-sq + r * sq, -HW + i * sq, sq, sq);
    }
    g.restore();
  }

  // Leave a short tyre mark behind your two rear wheels.
  let lastSkid = null;
  function skid(c) {
    const g = skidLayer.getContext && skidLayer.getContext('2d');
    if (!g) return;
    g.setTransform(scale, 0, 0, scale, 0, 0);
    g.strokeStyle = COL.skid; g.lineWidth = 2.2; g.lineCap = 'round';
    const bx = -Math.cos(c.a) * 8, by = -Math.sin(c.a) * 8, ox = -Math.sin(c.a) * 5, oy = Math.cos(c.a) * 5;
    const now = [c.x + bx + ox, c.y + by + oy, c.x + bx - ox, c.y + by - oy];
    if (lastSkid) {
      g.beginPath(); g.moveTo(lastSkid[0], lastSkid[1]); g.lineTo(now[0], now[1]); g.stroke();
      g.beginPath(); g.moveTo(lastSkid[2], lastSkid[3]); g.lineTo(now[2], now[3]); g.stroke();
    }
    lastSkid = now;
  }

  function roundRect(g, x, y, w, h, r) {
    g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
  }

  // A car seen from above, facing right (angle 0) and then rotated.
  function drawCar(c) {
    ctx.save(); ctx.translate(c.x, c.y);
    ctx.fillStyle = 'rgba(0,0,0,.25)'; roundRect(ctx, -CAR_L / 2 + 2, -CAR_W / 2 + 3, CAR_L, CAR_W, 4); ctx.fill();       // shadow
    ctx.rotate(c.a);
    ctx.fillStyle = '#15171b';                                                                                          // four wheels
    [[-8, -CAR_W / 2 - 1], [-8, CAR_W / 2 - 2], [7, -CAR_W / 2 - 1], [7, CAR_W / 2 - 2]].forEach(([x, y]) => ctx.fillRect(x - 3, y, 7, 3));
    ctx.fillStyle = c.color; roundRect(ctx, -CAR_L / 2, -CAR_W / 2, CAR_L, CAR_W, 4); ctx.fill();                        // body
    ctx.fillStyle = 'rgba(255,255,255,.5)'; ctx.fillRect(-CAR_L / 2 + 3, -1, CAR_L - 10, 2);                             // racing stripe
    ctx.fillStyle = '#1b2735'; roundRect(ctx, -3, -CAR_W / 2 + 2, 9, CAR_W - 4, 2); ctx.fill();                          // windscreen
    ctx.fillStyle = '#ffe9a0'; ctx.fillRect(CAR_L / 2 - 2, -CAR_W / 2 + 1, 2, 3); ctx.fillRect(CAR_L / 2 - 2, CAR_W / 2 - 4, 2, 3);   // headlights
    ctx.restore();
  }

  function draw() {
    if (!ctx) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (trackLayer.width) { ctx.drawImage(trackLayer, 0, 0); ctx.drawImage(skidLayer, 0, 0); }
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    // Boost pads: three yellow chevrons pointing along the road.
    for (const p of track.pads) {
      ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.a);
      ctx.fillStyle = 'rgba(0,0,0,.25)'; roundRect(ctx, -17, -20, 34, 40, 6); ctx.fill();
      ctx.strokeStyle = COL.pad; ctx.lineWidth = 4; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      for (let k = -1; k <= 1; k++) { ctx.beginPath(); ctx.moveTo(k * 9 - 3, -10); ctx.lineTo(k * 9 + 3, 0); ctx.lineTo(k * 9 - 3, 10); ctx.stroke(); }
      ctx.restore();
    }
    // Particles, then cars (rivals first so you are drawn on top).
    for (const p of S.parts) { ctx.globalAlpha = clamp(p.life / p.max, 0, 1); ctx.fillStyle = p.color; ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 7); ctx.fill(); }
    ctx.globalAlpha = 1;
    for (let i = S.cars.length - 1; i >= 0; i--) drawCar(S.cars[i]);
    // A little white arrow above your car so you can always find it.
    const me = S.cars[0];
    if (me) { ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.moveTo(me.x, me.y - 22); ctx.lineTo(me.x - 5, me.y - 29); ctx.lineTo(me.x + 5, me.y - 29); ctx.closePath(); ctx.fill(); }
    // Big text in the middle of the screen.
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const big = (t, y, size, color) => {
      ctx.font = '900 italic ' + size + 'px Impact, "Arial Black", system-ui, sans-serif';
      ctx.lineWidth = 8; ctx.strokeStyle = 'rgba(0,0,0,.6)'; ctx.lineJoin = 'round'; ctx.strokeText(t, W / 2, y);
      ctx.fillStyle = color; ctx.fillText(t, W / 2, y);
    };
    if (S.status === 'countdown' || (S.status === 'paused' && S.resumeTo === 'countdown')) {
      big(String(Math.max(1, Math.ceil(S.cd))), H / 2, 120, '#ffd60a');
      ctx.font = '700 15px system-ui, sans-serif'; ctx.fillStyle = 'rgba(255,255,255,.85)';      // where to touch
      ctx.fillText('◀ steer left', W * 0.17, H - 22); ctx.fillText('brake', W / 2, H - 22); ctx.fillText('steer right ▶', W * 0.83, H - 22);
    } else if (S.status === 'playing' && S.goT > 0) big('GO!', H / 2, 110, '#4ade80');
    if (S.status === 'playing' && S.wrong) big('WRONG WAY', H * 0.2, 44, '#ff5a4f');
    for (const p of S.popups) {
      ctx.globalAlpha = clamp(p.life / (p.max * 0.5), 0, 1);
      ctx.font = '900 italic 26px Impact, "Arial Black", system-ui, sans-serif';
      ctx.lineWidth = 5; ctx.strokeStyle = 'rgba(0,0,0,.6)'; ctx.strokeText(p.text, p.x, p.y);
      ctx.fillStyle = p.color; ctx.fillText(p.text, p.x, p.y);
    }
    ctx.globalAlpha = 1;
  }

  /* ---------------------------------------------------------------
     Animation loop. It only runs while something is moving, so the page uses no battery on a menu or when paused.
     --------------------------------------------------------------- */
  let raf = 0, lastT = 0;
  function frame(t) {
    raf = 0;
    const dt = Math.min(0.033, (t - lastT) / 1000 || 0);   // cap dt so a lag spike can't teleport a car
    lastT = t;
    step(dt);
    stepFx(dt);
    draw();
    if (S.status === 'playing' || S.status === 'countdown' || S.parts.length || S.popups.length) raf = requestAnimationFrame(frame);
  }
  function startLoop() {
    if (raf || !window.requestAnimationFrame) return;
    lastT = performance.now();
    raf = requestAnimationFrame(frame);
  }

  /* ---------------------------------------------------------------
     6. INPUT
     --------------------------------------------------------------- */
  // Touch / mouse: press and HOLD on the track. Left third = steer left, right third = steer right, middle = brake.
  function pointerSet(e) {
    const r = canvas.getBoundingClientRect(), x = (e.clientX - r.left) / r.width;
    touch.dir = x < 0.38 ? -1 : x > 0.62 ? 1 : 0;
    touch.brake = x >= 0.38 && x <= 0.62;
  }
  function pointerClear() { touch.dir = 0; touch.brake = false; }
  canvas.addEventListener('pointerdown', e => {
    try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    pointerSet(e);
  });
  canvas.addEventListener('pointermove', e => { if (e.buttons || e.pointerType === 'touch') pointerSet(e); });
  ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(n => canvas.addEventListener(n, pointerClear));

  // Keyboard: ← → or A / D steer; ↓ / S / Space brake; P pauses; Space/Enter starts from the menu.
  const KEYMAP = { arrowleft: 'left', a: 'left', arrowright: 'right', d: 'right', arrowdown: 'brake', s: 'brake', ' ': 'brake' };
  document.addEventListener('keydown', e => {
    const k = e.key.toLowerCase();
    if ((k === ' ' || k === 'enter') && e.target.tagName === 'BUTTON') return;   // let a focused button handle its own press
    if (k === ' ' || k === 'enter') { e.preventDefault(); if (S.status === 'ready') { startRace(); return; } }
    if (k === 'p') { e.preventDefault(); if (!e.repeat) togglePause(); return; }
    if (k in KEYMAP) { e.preventDefault(); keys[KEYMAP[k]] = true; }
    else if (k.startsWith('arrow')) e.preventDefault();                           // up arrow etc.: don't scroll the page
  });
  document.addEventListener('keyup', e => {
    const k = e.key.toLowerCase();
    if (k in KEYMAP) keys[KEYMAP[k]] = false;
  });
  // Pause automatically if the tab is hidden, so a phone call never ruins a race.
  document.addEventListener('visibilitychange', () => { if (document.hidden) pauseGame(); });
  window.addEventListener('blur', () => { keys.left = keys.right = keys.brake = false; pointerClear(); });

  /* ---------------------------------------------------------------
     7. OVERLAY, HUD, SCOREBOARD, BUTTONS
     --------------------------------------------------------------- */
  const overlay = $('overlay');
  function hideOverlay() { overlay.hidden = true; overlay.textContent = ''; }
  // Show a card over the play area. buttons: [{label, fn, alt}]
  function showOverlay(title, lines, buttons) {
    overlay.textContent = '';
    overlay.appendChild(el('h3', '', title));
    lines.forEach(l => overlay.appendChild(el('p', '', l)));
    const row = el('div', 'row');
    buttons.forEach(b => {
      const btn = el('button', 'btn' + (b.alt ? ' alt' : ''), b.label);
      btn.addEventListener('click', b.fn);
      row.appendChild(btn);
    });
    overlay.appendChild(row);
    overlay.hidden = false;
  }

  // The start card: pick a track, then Start.
  function showReady() {
    showOverlay('Ready to race?', ['3 laps against 3 rival cars. Your car speeds up by itself — steer, brake for sharp corners, and hit the yellow arrows for a boost!'], [{ label: 'Start race', fn: startRace }]);
    const picker = el('div', 'chips');
    picker.setAttribute('role', 'group'); picker.setAttribute('aria-label', 'Track');
    TRACKS.forEach((t, i) => {
      const b = el('button', 'chip-btn', t.name);
      b.setAttribute('aria-pressed', String(i === prefs.track));
      b.addEventListener('click', () => { prefs.track = i; savePrefs(); newRace(false); updateStats(); });
      picker.appendChild(b);
    });
    overlay.insertBefore(picker, overlay.querySelector('.row'));
  }
  function showPaused() {
    showOverlay('Paused', ['Engines idling — take a breath.'], [
      { label: 'Resume', fn: resumeGame },
      { label: 'New race', fn: () => newRace(false), alt: true }
    ]);
  }

  // Top tiles: position, lap, clock.
  function updateHud() {
    const me = S.cars[0];
    $('pos').textContent = (S.status === 'over' ? S.place : S.status === 'ready' ? 1 : myPlace()) + '/' + (S.cars.length || 4);
    $('lap').textContent = clamp(me ? lapsDone(me) + 1 : 1, 1, LAPS) + '/' + LAPS;
    $('time').textContent = fmt(S.t);
  }
  // Saved scoreboard tiles.
  function updateStats() {
    const box = $('stats'); box.textContent = '';
    [['Best (' + diff().label + ')', fmt(data.best[bestKey()])], ['Races', data.races], ['Wins', data.wins]].forEach(([label, val]) => {
      const t = el('div', 'stat'); t.appendChild(el('span', '', label)); t.appendChild(el('b', '', String(val))); box.appendChild(t);
    });
  }
  // Button labels and the pressed state of the pickers.
  function updateButtons() {
    const labels = { ready: 'Start', countdown: 'Pause', playing: 'Pause', paused: 'Resume', over: 'Start' };
    $('startBtn').textContent = labels[S.status] || 'Start';
    $('hintText').textContent = 'Keyboard: ← → or A / D steer, ↓ / S / Space brake (the car speeds up by itself). Touch or mouse: hold the left side to turn left, the right side to turn right, the middle to brake. P = pause.';
    $('soundBtn').setAttribute('aria-pressed', String(soundOn));
    $('soundBtn').textContent = soundOn ? '🔊 Sound' : '🔇 Muted';
    document.querySelectorAll('#diffSeg button').forEach(x => x.setAttribute('aria-pressed', String(x.dataset.diff === prefs.diff)));
  }

  /* ---------------------------------------------------------------
     Game flow
     --------------------------------------------------------------- */
  // Reset everything for a fresh race on the chosen track. If autoStart is true, go straight to the countdown; otherwise show the start card.
  function newRace(autoStart) {
    engine.stop();
    track = TRACK_DATA[prefs.track];
    // You start in the third grid slot (the back row, left); the rivals fill the other three.
    const slots = [2, 0, 1, 3];
    S.cars = slots.map((slot, i) => makeCar(slot, i === 0));
    S.cars.forEach((c, i) => { c.color = CAR_COLORS[i]; c.skill = [1, 1.03, 0.97, 1][i]; c.topFrac = diff().ai * c.skill; });
    S.t = 0; S.cd = COUNTDOWN; S.cdShown = 0; S.goT = 0; S.steer = 0;
    S.lapStart = 0; S.lapTimes = []; S.bestLap = null; S.place = 1; S.wrong = false; S.newBest = false; S.lastBump = -1;
    S.parts.length = 0; S.popups.length = 0; lastSkid = null;
    keys.left = keys.right = keys.brake = false; pointerClear();
    S.status = 'ready';
    buildLayers();
    updateHud(); updateButtons(); draw();
    if (autoStart) startRace(); else showReady();
  }
  function startRace() {
    audio(); hideOverlay();
    S.status = 'countdown'; S.cd = COUNTDOWN; S.cdShown = 0;
    updateButtons(); startLoop();
  }
  function pauseGame() {
    if (S.status !== 'playing' && S.status !== 'countdown') return;
    S.resumeTo = S.status; S.status = 'paused';
    keys.left = keys.right = keys.brake = false; pointerClear();
    engine.stop();
    updateButtons(); showPaused(); draw();
  }
  function resumeGame() {
    if (S.status !== 'paused') return;
    S.status = S.resumeTo;
    hideOverlay(); updateButtons(); startLoop();
  }
  function togglePause() {
    if (S.status === 'paused') resumeGame();
    else pauseGame();
  }

  /* ---------------------------------------------------------------
     Button wiring
     --------------------------------------------------------------- */
  $('startBtn').addEventListener('click', () => {
    if (S.status === 'ready') startRace();
    else if (S.status === 'over') newRace(true);
    else togglePause();
  });
  $('newBtn').addEventListener('click', () => newRace(false));
  $('soundBtn').addEventListener('click', () => {
    soundOn = !soundOn; prefs.sound = soundOn; savePrefs(); updateButtons();
    if (soundOn) sfx.beep(); else engine.stop();
  });
  // Difficulty picker: changing it starts a fresh race (rival speeds are set when the race begins).
  $('diffSeg').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    prefs.diff = b.dataset.diff; savePrefs(); newRace(false); updateStats();
  });
  // Reset scoreboard (asks first so a stray tap can't wipe your record).
  $('resetScores').addEventListener('click', () => {
    if (!window.confirm('Reset your best times, races and wins?')) return;
    data.best = {}; data.races = data.wins = 0; saveData(); updateStats();
  });
  window.addEventListener('resize', resize);

  /* ---------------------------------------------------------------
     START-UP
     --------------------------------------------------------------- */
  updateStats();
  newRace(false);
  resize();
})();
