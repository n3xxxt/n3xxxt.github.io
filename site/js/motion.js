const MS_PER_SECOND = 1000;
const SPRING_TOLERANCE = 1e-3;
const CUBIC_ERROR = 1e-3;

const SLOP = { mouse: 1, touch: 18 };

const TRACKER = {
  sampleCount: 20,
  horizonMs: 100,
  stationaryMs: 40,
  minSamples: 3,
  fitDegree: 2,
  fitTolerance: 1e-10,
  minVelocity: 50,
  maxVelocity: 8000,
};

const CSS_CURVES = {
  ease: [0.25, 0.1, 0.25, 1],
  'ease-in': [0.42, 0, 1, 1],
  'ease-out': [0, 0, 0.58, 1],
  'ease-in-out': [0.42, 0, 0.58, 1],
};

const NUMBER = '[-+]?(?:\\d+\\.?\\d*|\\.\\d+)';
const CUBIC_BEZIER = new RegExp(`^cubic-bezier\\(\\s*(${NUMBER})\\s*,\\s*(${NUMBER})\\s*,\\s*(${NUMBER})\\s*,\\s*(${NUMBER})\\s*\\)$`);
const DURATION = new RegExp(`^(${NUMBER})(ms|s)$`);

export function springDescription(stiffness, ratio, mass = 1) {
  for (const [name, value] of Object.entries({ stiffness, ratio, mass })) {
    if (!(value > 0) || !Number.isFinite(value)) {
      throw new RangeError(`springDescription: ${name} должен быть положительным числом, получено ${value}`);
    }
  }
  return { mass, stiffness, damping: 2 * ratio * Math.sqrt(stiffness * mass) };
}

function solveSpring({ mass, stiffness, damping }, distance, velocity) {
  const cmk = damping * damping - 4 * mass * stiffness;
  if (cmk === 0) {
    const r = -damping / (2 * mass);
    const c1 = distance;
    const c2 = velocity - r * distance;
    return {
      x: (t) => (c1 + c2 * t) * Math.exp(r * t),
      dx: (t) => {
        const power = Math.exp(r * t);
        return r * (c1 + c2 * t) * power + c2 * power;
      },
    };
  }
  if (cmk > 0) {
    const r1 = (-damping - Math.sqrt(cmk)) / (2 * mass);
    const r2 = (-damping + Math.sqrt(cmk)) / (2 * mass);
    const c2 = (velocity - r1 * distance) / (r2 - r1);
    const c1 = distance - c2;
    return {
      x: (t) => c1 * Math.exp(r1 * t) + c2 * Math.exp(r2 * t),
      dx: (t) => c1 * r1 * Math.exp(r1 * t) + c2 * r2 * Math.exp(r2 * t),
    };
  }
  const w = Math.sqrt(4 * mass * stiffness - damping * damping) / (2 * mass);
  const r = -(damping / 2 / mass);
  const c1 = distance;
  const c2 = (velocity - r * distance) / w;
  return {
    x: (t) => Math.exp(r * t) * (c1 * Math.cos(w * t) + c2 * Math.sin(w * t)),
    dx: (t) => {
      const power = Math.exp(r * t);
      const cosine = Math.cos(w * t);
      const sine = Math.sin(w * t);
      return power * (c2 * w * cosine - c1 * w * sine) + r * power * (c1 * cosine + c2 * sine);
    },
  };
}

export class SpringSimulation {
  #end;
  #solution;

  constructor(description, start, end, velocity) {
    this.#end = end;
    this.#solution = solveSpring(description, start - end, velocity);
  }

  x(t) {
    return this.#end + this.#solution.x(t);
  }

  dx(t) {
    return this.#solution.dx(t);
  }

  isDone(t) {
    return Math.abs(this.#solution.x(t)) < SPRING_TOLERANCE && Math.abs(this.#solution.dx(t)) < SPRING_TOLERANCE;
  }
}

function checkControlPoints(x1, y1, x2, y2) {
  if (![x1, y1, x2, y2].every(Number.isFinite) || x1 < 0 || x1 > 1 || x2 < 0 || x2 > 1) {
    throw new RangeError(`cubic: x1 и x2 должны лежать в [0, 1], все числа конечны, получено ${x1}, ${y1}, ${x2}, ${y2}`);
  }
}

export function cubic(x1, y1, x2, y2) {
  checkControlPoints(x1, y1, x2, y2);
  const evaluate = (a, b, m) => 3 * a * (1 - m) * (1 - m) * m + 3 * b * (1 - m) * m * m + m * m * m;
  return (t) => {
    if (Number.isNaN(t)) throw new RangeError('cubic: t не число');
    if (t <= 0) return 0;
    if (t >= 1) return 1;
    let start = 0;
    let end = 1;
    for (;;) {
      const midpoint = (start + end) / 2;
      const estimate = evaluate(x1, x2, midpoint);
      if (Math.abs(t - estimate) < CUBIC_ERROR) return evaluate(y1, y2, midpoint);
      if (estimate < t) start = midpoint;
      else end = midpoint;
    }
  };
}

export function curve(value) {
  const text = String(value).trim();
  if (text === 'linear') return (t) => Math.min(Math.max(t, 0), 1);
  if (Object.hasOwn(CSS_CURVES, text)) return cubic(...CSS_CURVES[text]);
  const match = CUBIC_BEZIER.exec(text);
  if (match) return cubic(...match.slice(1).map(Number));
  throw new Error(`motion.js: неизвестная кривая «${value}»`);
}

export function durationMs(value) {
  const match = DURATION.exec(String(value).trim());
  if (!match) throw new Error(`motion.js: неизвестная длительность «${value}»`);
  const amount = Number(match[1]);
  return match[2] === 's' ? amount * MS_PER_SECOND : amount;
}

const ticker = { steps: new Set(), listeners: new Set(), handle: 0 };

function scheduleFrame() {
  if (ticker.handle) return;
  ticker.handle = requestAnimationFrame(runFrame);
}

function runFrame(now) {
  ticker.handle = 0;
  try {
    for (const step of [...ticker.steps]) step(now);
    for (const listener of [...ticker.listeners]) listener();
  } finally {
    if (ticker.steps.size) scheduleFrame();
  }
}

export function requestFrame() {
  scheduleFrame();
}

export function onFrame(listener) {
  ticker.listeners.add(listener);
  return () => ticker.listeners.delete(listener);
}

export class Controller {
  #lower;
  #upper;
  #value;
  #run = null;
  #completeListeners = new Set();

  constructor({ lower = -Infinity, upper = Infinity } = {}) {
    if (!(lower <= upper)) throw new RangeError(`Controller: lower ${lower} больше upper ${upper}`);
    this.#lower = lower;
    this.#upper = upper;
    this.#value = this.#clamp(0);
  }

  get value() {
    return this.#value;
  }

  get isAnimating() {
    return this.#run !== null;
  }

  set(value) {
    if (Number.isNaN(value)) throw new RangeError('Controller.set: значение не число');
    this.stop();
    this.#value = this.#clamp(value);
    scheduleFrame();
  }

  animateTo(target, ms, curveFn) {
    if (Number.isNaN(target)) throw new RangeError('Controller.animateTo: цель не число');
    if (!(ms >= 0) || !Number.isFinite(ms)) throw new RangeError(`Controller.animateTo: длительность ${ms} мс`);
    if (typeof curveFn !== 'function') throw new TypeError('Controller.animateTo: нужна функция кривой');
    this.stop();
    if (ms === 0 || this.#clamp(target) === this.#value) {
      this.#value = this.#clamp(target);
      scheduleFrame();
      this.#notifyComplete();
      return;
    }
    const begin = this.#value;
    const seconds = ms / MS_PER_SECOND;
    this.#start({
      x: (t) => {
        const progress = Math.min(t / seconds, 1);
        if (progress <= 0) return begin;
        if (progress >= 1) return target;
        return begin + (target - begin) * curveFn(progress);
      },
      isDone: (t) => t > seconds,
    });
  }

  animateWith(simulation) {
    if (typeof simulation?.x !== 'function' || typeof simulation?.isDone !== 'function') {
      throw new TypeError('Controller.animateWith: нужна симуляция с x(t) и isDone(t)');
    }
    this.stop();
    this.#start(simulation);
  }

  stop() {
    if (!this.#run) return;
    this.#run = null;
    ticker.steps.delete(this.#step);
  }

  onComplete(listener) {
    this.#completeListeners.add(listener);
    return () => this.#completeListeners.delete(listener);
  }

  #clamp(value) {
    return Math.min(Math.max(value, this.#lower), this.#upper);
  }

  #start(simulation) {
    this.#run = { simulation, startedAt: null };
    this.#value = this.#clamp(simulation.x(0));
    ticker.steps.add(this.#step);
    scheduleFrame();
  }

  #step = (now) => {
    const run = this.#run;
    if (!run) return;
    if (run.startedAt === null) run.startedAt = now;
    const elapsed = (now - run.startedAt) / MS_PER_SECOND;
    this.#value = this.#clamp(run.simulation.x(elapsed));
    if (!run.simulation.isDone(elapsed)) return;
    this.stop();
    this.#notifyComplete();
  };

  #notifyComplete() {
    for (const listener of [...this.#completeListeners]) listener();
  }
}

function fitPolynomial(times, values, degree) {
  const m = times.length;
  const n = degree + 1;
  if (n > m) return null;
  const columns = [];
  for (let j = 0; j < n; j++) columns.push(times.map((t) => t ** j));
  const dot = (a, b) => a.reduce((sum, item, h) => sum + item * b[h], 0);
  const q = [];
  const r = Array.from({ length: n }, () => new Array(n).fill(0));
  for (let j = 0; j < n; j++) {
    const vector = columns[j].slice();
    for (let i = 0; i < j; i++) {
      const projection = dot(vector, q[i]);
      for (let h = 0; h < m; h++) vector[h] -= projection * q[i][h];
    }
    const norm = Math.sqrt(dot(vector, vector));
    if (norm < TRACKER.fitTolerance) return null;
    for (let h = 0; h < m; h++) vector[h] /= norm;
    q.push(vector);
    for (let i = j; i < n; i++) r[j][i] = dot(vector, columns[i]);
  }
  const coefficients = new Array(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    coefficients[i] = dot(q[i], values);
    for (let j = n - 1; j > i; j--) coefficients[i] -= r[i][j] * coefficients[j];
    coefficients[i] /= r[i][i];
  }
  return coefficients;
}

export class VelocityTracker {
  #samples = [];

  add(timeMs, y) {
    this.#samples.push({ time: timeMs, y });
    if (this.#samples.length > TRACKER.sampleCount) this.#samples.shift();
  }

  velocity(nowMs) {
    const samples = this.#samples;
    if (!samples.length) return 0;
    const newest = samples[samples.length - 1];
    if (nowMs - newest.time > TRACKER.stationaryMs) return 0;
    const times = [];
    const values = [];
    let previous = newest;
    for (let i = samples.length - 1; i >= 0; i--) {
      const sample = samples[i];
      const age = newest.time - sample.time;
      const gap = Math.abs(previous.time - sample.time);
      if (age > TRACKER.horizonMs || gap > TRACKER.stationaryMs) break;
      times.push(-age);
      values.push(sample.y);
      previous = sample;
    }
    if (times.length < TRACKER.minSamples) return 0;
    const degree = times.length > TRACKER.minSamples ? TRACKER.fitDegree : 1;
    const coefficients = fitPolynomial(times, values, degree);
    if (!coefficients) return 0;
    const speed = coefficients[1] * MS_PER_SECOND;
    if (Math.abs(speed) < TRACKER.minVelocity) return 0;
    return Math.min(Math.max(speed, -TRACKER.maxVelocity), TRACKER.maxVelocity);
  }
}

export function verticalDrag(element, { scale, onStart, onUpdate, onEnd }) {
  let gesture = null;
  let clickSuppressed = false;

  function unit() {
    const value = scale();
    if (!(value > 0) || !Number.isFinite(value)) throw new RangeError(`verticalDrag: scale() вернул ${value}`);
    return value;
  }

  function finish(velocityOf) {
    const done = gesture;
    gesture = null;
    clickSuppressed = done.accepted || done.distance > SLOP.touch;
    if (done.accepted) onEnd(velocityOf(done.tracker));
  }

  function begin(event) {
    if (!event.isPrimary) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if (gesture) finish(() => 0);
    const k = unit();
    element.setPointerCapture(event.pointerId);
    const tracker = new VelocityTracker();
    tracker.add(event.timeStamp, event.clientY / k);
    gesture = {
      id: event.pointerId,
      slop: event.pointerType === 'mouse' ? SLOP.mouse : SLOP.touch,
      startX: event.clientX / k,
      startY: event.clientY / k,
      lastY: event.clientY / k,
      distance: 0,
      accepted: false,
      tracker,
    };
    clickSuppressed = false;
  }

  function move(event) {
    if (!gesture || event.pointerId !== gesture.id) return;
    const k = unit();
    const coalesced = event.getCoalescedEvents?.() ?? [];
    for (const sample of coalesced.length ? coalesced : [event]) {
      gesture.tracker.add(sample.timeStamp, sample.clientY / k);
      const distance = Math.hypot(sample.clientX / k - gesture.startX, sample.clientY / k - gesture.startY);
      gesture.distance = Math.max(gesture.distance, distance);
    }
    const y = event.clientY / k;
    if (!gesture.accepted) {
      if (Math.abs(y - gesture.startY) <= gesture.slop) return;
      gesture.accepted = true;
      gesture.lastY = y;
      onStart();
      return;
    }
    const dy = y - gesture.lastY;
    gesture.lastY = y;
    onUpdate(dy);
  }

  function up(event) {
    if (!gesture || event.pointerId !== gesture.id) return;
    finish((tracker) => tracker.velocity(event.timeStamp));
  }

  function cancel(event) {
    if (!gesture || event.pointerId !== gesture.id) return;
    finish(() => 0);
  }

  element.addEventListener('pointerdown', begin);
  element.addEventListener('pointermove', move);
  element.addEventListener('pointerup', up);
  element.addEventListener('pointercancel', cancel);
  element.addEventListener('lostpointercapture', cancel);

  return {
    consumeClickSuppression() {
      const suppressed = clickSuppressed;
      clickSuppressed = false;
      return suppressed;
    },
  };
}
