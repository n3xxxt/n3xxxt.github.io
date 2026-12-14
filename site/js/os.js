import {
  Controller,
  SpringSimulation,
  curve,
  durationMs,
  onFrame,
  requestFrame,
  springDescription,
  verticalDrag,
} from './motion.js';
import { mountApp, unmountApp } from './apps.js';

const WEEKDAYS = ['понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота', 'воскресенье'];
const MONTHS_GENITIVE = [
  'января', 'февраля', 'марта', 'апреля', 'мая', 'июня',
  'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря',
];
const UNLOCK_HINT = 'Смахните вверх, чтобы открыть';
const UNLOCK_HINT_POINTER = 'Нажмите или смахните вверх, чтобы открыть';

const WALLPAPER = {
  bottomGlow: { x: 0.5, y: 1, radius: 0.7 },
  topGlow: { x: 0.1, y: 0.05, radius: 0.4 },
  rings: { x: 0.5, y: 0.86, step: 0.18, count: 6 },
};

const UNLOCK = {
  distance: 80,
  flingVelocity: -700,
  lockFade: 1.3,
  revealStart: 0.1,
  homeFadeSpan: 0.5,
  revealStagger: 0.04,
  revealSpan: 0.35,
  revealScaleFrom: 1.08,
  revealScaleDrop: 0.08,
};
const UNLOCK_KEYS = new Set(['Enter', ' ', 'ArrowUp']);

const WINDOW = {
  dragShrinkSpan: 0.6,
  dragShrink: 0.5,
  dragLift: 0.25,
  glyphFadeEnd: 0.12,
  homeShrink: 0.08,
  scrimAlpha: 0.25,
  labelFrom: 0.5,
  labelGain: 4,
  closeDistance: 60,
  flingVelocity: -700,
  closeVelocityMin: -4,
  coveredDrag: 0.5,
  pressSlop: 18,
};

function required(selector, parent = document) {
  const element = parent.querySelector(selector);
  if (!element) throw new Error(`os.js: не найден элемент ${selector}`);
  return element;
}

const root = document.documentElement;
const device = required('#device');
const screen = required('.screen');
const canvas = { scale: 0, width: 0, height: 0 };
const wallpaper = required('#wallpaper', device);
const lock = required('#lock', device);
const hint = required('.lock-hint', lock);
const dateLabel = required('.lock-date', lock);
const timeLabels = [required('.lock-time', lock), ...device.querySelectorAll('.sb-time')];
const colorScheme = window.matchMedia('(prefers-color-scheme: dark)');

function token(name) {
  const value = getComputedStyle(root).getPropertyValue(name).trim();
  if (!value) throw new Error(`os.js: нет токена ${name}`);
  return value;
}

function pad(value) {
  return String(value).padStart(2, '0');
}

function paintWallpaper(width, height, pixelWidth, pixelHeight) {
  const context = wallpaper.getContext('2d');
  if (!context) {
    console.error('os.js: canvas 2d недоступен, обои остаются CSS-градиентом');
    return;
  }
  wallpaper.width = pixelWidth;
  wallpaper.height = pixelHeight;
  context.setTransform(pixelWidth / width, 0, 0, pixelHeight / height, 0, 0);

  const base = context.createLinearGradient(0, 0, 0, height);
  base.addColorStop(0, token('--wp-stop-1'));
  base.addColorStop(0.5, token('--wp-stop-2'));
  base.addColorStop(1, token('--wp-stop-3'));
  context.fillStyle = base;
  context.fillRect(0, 0, width, height);

  const glow = ({ x, y, radius }, from) => {
    const cx = width * x;
    const cy = height * y;
    const r = height * radius;
    const gradient = context.createRadialGradient(cx, cy, 0, cx, cy, r);
    gradient.addColorStop(0, token(from));
    gradient.addColorStop(1, token('--wp-glow-clear'));
    context.fillStyle = gradient;
    context.fillRect(cx - r, cy - r, r * 2, r * 2);
  };
  glow(WALLPAPER.bottomGlow, '--wp-glow-bottom');
  glow(WALLPAPER.topGlow, '--wp-glow-top');

  context.lineWidth = parseFloat(token('--wp-ring-width'));
  context.strokeStyle = token('--wp-ring');
  const { x, y, step, count } = WALLPAPER.rings;
  for (let i = 1; i <= count; i++) {
    context.beginPath();
    context.arc(width * x, height * y, width * step * i, 0, Math.PI * 2);
    context.stroke();
  }
}

function syncHint() {
  const text = document.body.classList.contains('framed') ? UNLOCK_HINT_POINTER : UNLOCK_HINT;
  if (hint.textContent !== text) hint.textContent = text;
  lock.setAttribute('aria-label', text);
}

function fit() {
  const rect = screen.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  const canvasWidth = parseFloat(token('--canvas-w'));
  const k = rect.width / canvasWidth;
  const height = rect.height / k;
  device.style.setProperty('--k', String(k));
  device.style.setProperty('--device-h', `${height}px`);
  const dpr = Math.min(window.devicePixelRatio, parseFloat(token('--max-dpr')));
  device.style.setProperty('--hairline', `${1 / (k * dpr)}px`);
  canvas.scale = k;
  canvas.width = canvasWidth;
  canvas.height = height;
  syncHint();
  paintWallpaper(canvasWidth, height, Math.round(rect.width * dpr), Math.round(rect.height * dpr));
  requestFrame();
}

let clockTimer = 0;

function tickClock() {
  window.clearTimeout(clockTimer);
  const now = new Date();
  dateLabel.textContent = `${WEEKDAYS[(now.getDay() + 6) % 7]}, ${now.getDate()} ${MONTHS_GENITIVE[now.getMonth()]}`;
  const time = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
  for (const label of timeLabels) label.textContent = time;
  const nextMinute = new Date(now.getFullYear(), now.getMonth(), now.getDate(), now.getHours(), now.getMinutes() + 1);
  clockTimer = window.setTimeout(tickClock, nextMinute - now);
}

function dropBrokenPhotos() {
  for (const photo of device.querySelectorAll('.widget-photo')) {
    const drop = () => {
      console.error(`os.js: фото не загрузилось: ${photo.getAttribute('src')}`);
      photo.remove();
    };
    if (photo.complete && photo.naturalWidth === 0) drop();
    else photo.addEventListener('error', drop, { once: true });
  }
}

new ResizeObserver(fit).observe(screen);
colorScheme.addEventListener('change', () => window.requestAnimationFrame(fit));
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) tickClock();
});
window.addEventListener('pageshow', tickClock);

fit();
tickClock();
dropBrokenPhotos();

const home = required('#home', device);
const revealed = [
  required('.widget', home),
  ...home.querySelectorAll('.app-grid > .app'),
  required('.dock', home),
];
const layers = [
  { element: lock, willChange: 'transform, opacity' },
  { element: home, willChange: 'opacity' },
  ...revealed.map((element) => ({ element, willChange: 'transform' })),
];
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

const unlock = new Controller({ lower: 0, upper: 1 });
const unlockTiming = { duration: durationMs(token('--dur-unlock')), curve: curve(token('--ease-out-cubic')) };
const relockTiming = { duration: durationMs(token('--dur-relock')), curve: curve(token('--ease-out-cubic')) };
const easeOut = curve(token('--ease-out'));
let unlockTarget = 0;
let lockDrag = 0;
let layersPromoted = false;

function clamp01(value) {
  return Math.min(Math.max(value, 0), 1);
}

function animateUnlock(target, timing) {
  if (reducedMotion.matches) {
    unlock.set(target);
    return;
  }
  unlockTarget = target;
  unlock.animateTo(target, timing.duration, timing.curve);
}

function unlockNow() {
  if (unlock.value >= 1 || (unlock.isAnimating && unlockTarget === 1)) return;
  animateUnlock(1, unlockTiming);
}

function setLayersPromoted(promoted) {
  if (layersPromoted === promoted) return;
  layersPromoted = promoted;
  for (const { element, willChange } of layers) element.style.willChange = promoted ? willChange : '';
}

function clearInlineStyles() {
  for (const { element } of layers) {
    element.style.removeProperty('transform');
    element.style.removeProperty('opacity');
  }
  setLayersPromoted(false);
}

function finishUnlock() {
  if (device.getAttribute('data-lock') === 'unlocked') return;
  const focusWasOnLock = lock.contains(document.activeElement);
  device.setAttribute('data-lock', 'unlocked');
  lock.hidden = true;
  lock.inert = true;
  home.inert = false;
  clearInlineStyles();
  if (focusWasOnLock) required('.app-grid [data-launch]', home).focus({ preventScroll: true });
}

function renderUnlock() {
  const v = unlock.value;
  if (v >= 1) {
    finishUnlock();
    return;
  }
  if (v <= 0 && !unlock.isAnimating) {
    clearInlineStyles();
    return;
  }
  setLayersPromoted(true);
  lock.style.transform = `translate3d(0, ${-v * canvas.height}px, 0)`;
  lock.style.opacity = String(clamp01(1 - UNLOCK.lockFade * v));
  home.style.opacity = String(clamp01((v - UNLOCK.revealStart) / UNLOCK.homeFadeSpan));
  revealed.forEach((element, index) => {
    const progress = clamp01((v - UNLOCK.revealStart - UNLOCK.revealStagger * index) / UNLOCK.revealSpan);
    element.style.transform = `scale(${UNLOCK.revealScaleFrom - UNLOCK.revealScaleDrop * easeOut(progress)})`;
  });
}

const lockGesture = verticalDrag(lock, {
  scale: () => canvas.scale,
  onStart: () => {
    lockDrag = 0;
  },
  onUpdate: (dy) => {
    if (unlock.value >= 1) return;
    lockDrag = Math.max(0, lockDrag - dy);
    unlock.set(lockDrag / canvas.height);
  },
  onEnd: (velocity) => {
    if (unlock.value >= 1) return;
    const go = lockDrag > UNLOCK.distance || velocity < UNLOCK.flingVelocity;
    lockDrag = 0;
    if (go) unlockNow();
    else animateUnlock(0, relockTiming);
  },
});

function keyTargetsPhone(target) {
  return target === document.body || target === root || (target instanceof Node && device.contains(target));
}

lock.addEventListener('click', () => {
  if (lockGesture.consumeClickSuppression()) return;
  unlockNow();
});

document.addEventListener('keydown', (event) => {
  if (unlock.value >= 1 || event.defaultPrevented) return;
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  if (!UNLOCK_KEYS.has(event.key) || !keyTargetsPhone(event.target)) return;
  event.preventDefault();
  unlockNow();
});

onFrame(renderUnlock);

function tokenNumber(name) {
  const value = parseFloat(token(name));
  if (!Number.isFinite(value)) throw new Error(`os.js: токен ${name} не число`);
  return value;
}

function springOf(kind) {
  return springDescription(tokenNumber(`--spring-${kind}-stiffness`), tokenNumber(`--spring-${kind}-ratio`));
}

function clamp(value, low, high) {
  return Math.min(Math.max(value, low), high);
}

function lerp(from, to, progress) {
  return from + (to - from) * progress;
}

const scrim = required('#scrim', device);
const appWindow = required('#window', device);
const windowContent = required('.window-content', appWindow);
const glyph = required('#window-glyph', device);
const indicator = required('#home-indicator', device);
const statusLabel = required('.sb-label', device);
const barLabel = required('.bar-label', indicator);

const appOpen = new Controller({ lower: 0, upper: 1 });
const appDrag = new Controller();
const springs = { open: springOf('open'), close: springOf('close'), back: springOf('back') };
const screenRadius = tokenNumber('--screen-radius');
const dragRadius = tokenNumber('--window-drag-radius');
const iconRadiusFactor = tokenNumber('--icon-radius-factor');
const pressHoldMs = durationMs(token('--dur-press-hold'));

const windowLayers = [
  { element: appWindow, willChange: 'transform' },
  { element: glyph, willChange: 'transform, opacity' },
  { element: home, willChange: 'transform' },
  { element: scrim, willChange: 'opacity' },
  { element: statusLabel, willChange: 'opacity' },
];
const windowStyles = [
  [appWindow, ['transform', 'clip-path']],
  [glyph, ['transform', 'opacity', 'visibility']],
  [home, ['transform', 'visibility']],
  [scrim, ['opacity', 'visibility']],
  [wallpaper, ['visibility']],
  [statusLabel, ['opacity']],
  [barLabel, ['opacity']],
];
const coverable = [wallpaper, home, scrim];

let app = null;
let closing = false;
let phase = 'idle';
let windowStyled = false;
let windowPromoted = false;

function setPhase(value) {
  if (phase === value) return;
  phase = value;
  device.setAttribute('data-phase', value);
}

function iconName(icon) {
  const name = icon.querySelector('.app-label')?.textContent.trim() || icon.getAttribute('aria-label');
  if (!name) throw new Error(`os.js: у иконки ${icon.dataset.launch} нет названия`);
  return name;
}

function launch(icon) {
  if (app || device.getAttribute('data-lock') !== 'unlocked') return;
  if (!(canvas.scale > 0)) throw new Error('os.js: приложение запущено до первой раскладки');
  const tile = required('.tile', icon);
  const label = iconName(icon);
  const deviceBox = device.getBoundingClientRect();
  const tileBox = tile.getBoundingClientRect();
  const from = {
    left: (tileBox.left - deviceBox.left) / canvas.scale,
    top: (tileBox.top - deviceBox.top) / canvas.scale,
    width: tile.offsetWidth,
    height: tile.offsetHeight,
  };
  const glyphSize = Math.min(from.width, from.height);
  const animated = !reducedMotion.matches;
  app = { id: icon.dataset.launch, icon, from, radius: tile.offsetWidth * iconRadiusFactor, glyphSize };
  appDrag.set(0);
  closing = false;
  device.setAttribute('data-app', app.id);
  setPhase(animated ? 'opening' : 'open');
  appWindow.setAttribute('aria-label', label);
  appWindow.hidden = false;
  mountApp(app.id, windowContent);
  const glyphTile = tile.cloneNode(true);
  glyphTile.style.setProperty('--s', `${glyphSize}px`);
  glyph.replaceChildren(glyphTile);
  glyph.hidden = false;
  barLabel.style.willChange = 'opacity';
  home.inert = true;
  indicator.disabled = false;
  appWindow.focus({ preventScroll: true });
  if (animated) appOpen.animateWith(new SpringSimulation(springs.open, 0, 1, 0));
  else appOpen.set(1);
}

function finish() {
  const { icon } = app;
  app = null;
  closing = false;
  appDrag.set(0);
  appOpen.set(0);
  device.setAttribute('data-app', '');
  setPhase('idle');
  appWindow.hidden = true;
  appWindow.setAttribute('aria-label', '');
  unmountApp(windowContent);
  glyph.hidden = true;
  glyph.replaceChildren();
  barLabel.style.removeProperty('will-change');
  home.inert = false;
  indicator.disabled = true;
  icon.focus({ preventScroll: true });
  requestFrame();
}

function close(velocity = 0) {
  if (!app || closing) return;
  closing = true;
  setPhase('closing');
  if (reducedMotion.matches) {
    appOpen.set(0);
    finish();
    return;
  }
  appOpen.animateWith(new SpringSimulation(springs.close, appOpen.value, 0, velocity));
}

appOpen.onComplete(() => {
  if (!app) return;
  if (closing) {
    finish();
    return;
  }
  appOpen.set(1);
  setPhase('open');
});

appDrag.onComplete(() => appDrag.set(0));

function setWindowPromoted(promoted) {
  if (windowPromoted === promoted) return;
  windowPromoted = promoted;
  for (const { element, willChange } of windowLayers) element.style.willChange = promoted ? willChange : '';
}

function clearWindowStyles() {
  for (const [element, properties] of windowStyles) {
    for (const property of properties) element.style.removeProperty(property);
  }
  setWindowPromoted(false);
}

function renderWindow() {
  if (!app) {
    if (windowStyled) {
      clearWindowStyles();
      windowStyled = false;
    }
    return;
  }
  windowStyled = true;
  const { from, radius, glyphSize } = app;
  const { width, height } = canvas;
  const c = appOpen.value;
  const d = Math.max(0, appDrag.value);
  const resting = phase === 'open' && d === 0 && !appOpen.isAnimating && !appDrag.isAnimating;
  const t = clamp01(d / (WINDOW.dragShrinkSpan * height));
  const s = 1 - WINDOW.dragShrink * t;
  const targetCenterX = width / 2;
  const targetCenterY = height / 2 - WINDOW.dragLift * d;
  const left = lerp(from.left, targetCenterX - (width * s) / 2, c);
  const top = lerp(from.top, targetCenterY - (height * s) / 2, c);
  const right = lerp(from.left + from.width, targetCenterX + (width * s) / 2, c);
  const bottom = lerp(from.top + from.height, targetCenterY + (height * s) / 2, c);
  const centerX = (left + right) / 2;
  const centerY = (top + bottom) / 2;
  const displayRadius = document.body.classList.contains('framed') ? screenRadius : 0;
  const fullRadius = lerp(displayRadius, dragRadius, t);
  const cornerRadius = lerp(radius, fullRadius, c);
  const k = (right - left) / width;
  const inset = (height - (bottom - top) / k) / 2;

  setWindowPromoted(!resting);
  if (resting) {
    appWindow.style.transform = 'translate(0px, 0px) scale(1)';
    appWindow.style.removeProperty('clip-path');
  } else {
    appWindow.style.transform = `translate(${centerX - width / 2}px, ${centerY - height / 2}px) scale(${k})`;
    appWindow.style.clipPath = `inset(${inset}px 0 ${inset}px 0 round ${cornerRadius / k}px)`;
  }

  const glyphOpacity = clamp01(1 - c / WINDOW.glyphFadeEnd);
  const glyphHidden = glyphOpacity === 0;
  glyph.style.visibility = glyphHidden ? 'hidden' : '';
  glyph.style.transform = `translate(${centerX - glyphSize / 2}px, ${centerY - glyphSize / 2}px)`;
  glyph.style.opacity = String(glyphOpacity);

  home.style.transform = `scale(${1 - WINDOW.homeShrink * c})`;
  scrim.style.opacity = String(WINDOW.scrimAlpha * c);
  const labelOpacity = String(clamp01((c - WINDOW.labelFrom) * WINDOW.labelGain));
  statusLabel.style.opacity = labelOpacity;
  barLabel.style.opacity = labelOpacity;

  const covered = phase === 'open' && appDrag.value < WINDOW.coveredDrag;
  for (const element of coverable) element.style.visibility = covered ? 'hidden' : '';
}

const indicatorGesture = verticalDrag(indicator, {
  scale: () => canvas.scale,
  onStart: () => {
    if (!app || closing) return;
    appDrag.stop();
  },
  onUpdate: (dy) => {
    if (!app || closing) return;
    appDrag.set(Math.max(0, appDrag.value - dy));
  },
  onEnd: (velocity) => {
    if (!app || closing) return;
    if (appDrag.value > WINDOW.closeDistance || velocity < WINDOW.flingVelocity) {
      close(clamp(velocity / canvas.height, WINDOW.closeVelocityMin, 0));
    } else if (reducedMotion.matches) {
      appDrag.set(0);
    } else {
      appDrag.animateWith(new SpringSimulation(springs.back, appDrag.value, 0, -velocity));
    }
  },
});

indicator.addEventListener('click', () => {
  if (indicatorGesture.consumeClickSuppression()) return;
  close();
});

document.addEventListener('keydown', (event) => {
  if (!app || event.key !== 'Escape') return;
  event.preventDefault();
  close();
});

let pressedIcon = null;
let pressTracking = null;
let pressCancelled = false;
let pressTimer = 0;

function releasePress() {
  window.clearTimeout(pressTimer);
  pressTimer = 0;
  pressTracking = null;
  if (!pressedIcon) return;
  pressedIcon.classList.remove('is-pressed');
  pressedIcon = null;
}

function holdPress() {
  window.clearTimeout(pressTimer);
  pressTimer = window.setTimeout(releasePress, pressHoldMs);
}

home.addEventListener('pointerdown', (event) => {
  releasePress();
  pressCancelled = false;
  if (!event.isPrimary || event.button !== 0 || app || device.getAttribute('data-lock') !== 'unlocked') return;
  const icon = event.target.closest('[data-launch]');
  if (!icon) return;
  pressedIcon = icon;
  pressTracking = { pointerId: event.pointerId, x: event.clientX, y: event.clientY };
  icon.classList.add('is-pressed');
});

document.addEventListener('pointermove', (event) => {
  if (!pressTracking || event.pointerId !== pressTracking.pointerId) return;
  const distance = Math.hypot(event.clientX - pressTracking.x, event.clientY - pressTracking.y) / canvas.scale;
  if (distance <= WINDOW.pressSlop) return;
  pressCancelled = true;
  releasePress();
});

document.addEventListener('pointerup', (event) => {
  if (!pressTracking || event.pointerId !== pressTracking.pointerId) return;
  const icon = pressedIcon;
  pressTracking = null;
  if (icon.matches('a[href]') && icon.contains(event.target)) holdPress();
  else releasePress();
});

document.addEventListener('pointercancel', (event) => {
  if (!pressTracking || event.pointerId !== pressTracking.pointerId) return;
  releasePress();
});

home.addEventListener('click', (event) => {
  const icon = event.target.closest('[data-launch]');
  if (!icon) return;
  if (event.detail > 0 && pressCancelled) {
    pressCancelled = false;
    event.preventDefault();
    return;
  }
  if (icon.matches('a[href]')) {
    if (pressedIcon) holdPress();
    return;
  }
  launch(icon);
});

onFrame(renderWindow);

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  });
}
