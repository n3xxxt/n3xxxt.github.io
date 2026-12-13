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

function required(selector, parent = document) {
  const element = parent.querySelector(selector);
  if (!element) throw new Error(`os.js: не найден элемент ${selector}`);
  return element;
}

const root = document.documentElement;
const device = required('#device');
const screen = required('.screen');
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
  syncHint();
  paintWallpaper(canvasWidth, height, Math.round(rect.width * dpr), Math.round(rect.height * dpr));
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
