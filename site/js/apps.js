import { durationMs } from './motion.js';

const SLOP = { mouse: 1, touch: 18 };
const PRESS_TIMEOUT_MS = 100;
const TEMPLATE_APPS = new Set(['experience', 'contacts']);
const STUB_APPS = new Set(['profile', 'skills', 'cases']);

const root = document.documentElement;
let current = null;

function token(name) {
  const value = getComputedStyle(root).getPropertyValue(name).trim();
  if (!value) throw new Error(`apps.js: нет токена ${name}`);
  return value;
}

function tokenNumber(name) {
  const value = parseFloat(token(name));
  if (!Number.isFinite(value)) throw new Error(`apps.js: токен ${name} не число`);
  return value;
}

function required(selector, parent) {
  const element = parent.querySelector(selector);
  if (!element) throw new Error(`apps.js: не найден элемент ${selector}`);
  return element;
}

function clamp(value, low, high) {
  return Math.min(Math.max(value, low), high);
}

function lerp(from, to, progress) {
  return from + (to - from) * progress;
}

function scaleOf(element) {
  const scale = element.getBoundingClientRect().height / element.offsetHeight;
  if (!(scale > 0) || !Number.isFinite(scale)) throw new RangeError(`apps.js: масштаб страницы ${scale}`);
  return scale;
}

function appContent(id) {
  if (TEMPLATE_APPS.has(id)) {
    const template = document.getElementById(`tpl-${id}`);
    if (!(template instanceof HTMLTemplateElement)) throw new Error(`apps.js: нет шаблона #tpl-${id}`);
    return template.content.cloneNode(true);
  }
  if (STUB_APPS.has(id)) {
    const page = document.createElement('div');
    page.className = 'page';
    page.dataset.app = id;
    return page;
  }
  throw new Error(`apps.js: неизвестное приложение «${id}»`);
}

function setupNav(page, signal) {
  const bar = required('.nav-bg', page);
  const line = required('.nav-line', page);
  const large = required('.nav-large', page);
  const largeHeight = tokenNumber('--nav-large-h');
  const collapseAt = largeHeight - tokenNumber('--nav-title-threshold');
  const underExtent = tokenNumber('--nav-under-extent');
  const underAt = collapseAt + underExtent;
  const barAlpha = tokenNumber('--nav-bg-alpha');
  const shown = { collapsed: null, under: null, clip: null };

  function update() {
    const offset = page.scrollTop;
    const collapsed = offset >= collapseAt;
    if (collapsed !== shown.collapsed) {
      shown.collapsed = collapsed;
      page.classList.toggle('is-collapsed', collapsed);
    }
    const under = clamp((offset - underAt) / underExtent, 0, 1);
    if (under !== shown.under) {
      shown.under = under;
      bar.style.opacity = String(lerp(1, barAlpha, under));
      line.style.opacity = String(under);
    }
    const clip = clamp(offset, 0, largeHeight);
    if (clip !== shown.clip) {
      shown.clip = clip;
      large.style.clipPath = clip > 0 ? `inset(${clip}px 0 0 0)` : '';
    }
  }

  page.addEventListener('scroll', update, { passive: true, signal });
  update();
}

function setupRows(page, signal) {
  let press = null;

  function release() {
    if (!press) return;
    window.clearTimeout(press.timer);
    press.row.classList.remove('is-pressed');
    press = null;
  }

  page.addEventListener('pointerdown', (event) => {
    release();
    if (!event.isPrimary || (event.pointerType === 'mouse' && event.button !== 0)) return;
    const row = event.target.closest('.row');
    if (!row || !row.querySelector('.row-main')) return;
    const gesture = {
      row,
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      slop: event.pointerType === 'mouse' ? SLOP.mouse : SLOP.touch,
      scale: scaleOf(page),
      timer: 0,
    };
    gesture.timer = window.setTimeout(() => {
      if (press === gesture) row.classList.add('is-pressed');
    }, PRESS_TIMEOUT_MS);
    press = gesture;
  }, { signal });

  page.addEventListener('pointermove', (event) => {
    if (!press || event.pointerId !== press.pointerId) return;
    const distance = Math.hypot(event.clientX - press.x, event.clientY - press.y) / press.scale;
    if (distance > press.slop) release();
  }, { signal });

  for (const type of ['pointerup', 'pointercancel']) {
    page.addEventListener(type, (event) => {
      if (press && event.pointerId === press.pointerId) release();
    }, { signal });
  }

  signal.addEventListener('abort', release);
}

function setupMouseDrag(page, signal) {
  let drag = null;
  let suppressClick = false;
  let resetTimer = 0;

  function end(event) {
    if (!drag || event.pointerId !== drag.pointerId) return;
    drag = null;
    window.clearTimeout(resetTimer);
    resetTimer = window.setTimeout(() => {
      suppressClick = false;
    });
  }

  page.addEventListener('pointerdown', (event) => {
    window.clearTimeout(resetTimer);
    suppressClick = false;
    if (!event.isPrimary || event.pointerType !== 'mouse' || event.button !== 0) return;
    drag = {
      pointerId: event.pointerId,
      originY: event.clientY,
      originTop: page.scrollTop,
      scale: scaleOf(page),
      active: false,
    };
  }, { signal });

  page.addEventListener('pointermove', (event) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    if (!drag.active) {
      if (Math.abs(event.clientY - drag.originY) / drag.scale <= SLOP.mouse) return;
      drag.active = true;
      suppressClick = true;
      page.setPointerCapture(event.pointerId);
      drag.originY = event.clientY;
      drag.originTop = page.scrollTop;
      return;
    }
    const wanted = drag.originTop - (event.clientY - drag.originY) / drag.scale;
    page.scrollTop = wanted;
    if (wanted < 0 || wanted > page.scrollHeight - page.clientHeight) {
      drag.originY = event.clientY;
      drag.originTop = page.scrollTop;
    }
  }, { signal });

  page.addEventListener('pointerup', end, { signal });
  page.addEventListener('pointercancel', end, { signal });
  page.addEventListener('lostpointercapture', end, { signal });

  page.addEventListener('click', (event) => {
    if (!suppressClick) return;
    suppressClick = false;
    event.preventDefault();
    event.stopPropagation();
  }, { capture: true, signal });

  page.addEventListener('dragstart', (event) => event.preventDefault(), { signal });

  signal.addEventListener('abort', () => {
    window.clearTimeout(resetTimer);
    if (drag?.active && page.hasPointerCapture(drag.pointerId)) page.releasePointerCapture(drag.pointerId);
    drag = null;
  });
}

function setupCopy(container, signal) {
  const toast = required('#toast', container);
  const label = required('.toast-text', toast);
  const message = toast.dataset.text;
  if (!message) throw new Error('apps.js: у #toast нет data-text');
  const holdMs = durationMs(token('--dur-toast'));
  const fadeMs = durationMs(token('--dur-fade'));
  let hideTimer = 0;

  function hide() {
    toast.classList.remove('is-shown');
    hideTimer = window.setTimeout(() => label.replaceChildren(), fadeMs);
  }

  function show() {
    label.replaceChildren(document.createTextNode(message));
    toast.classList.add('is-shown');
    window.clearTimeout(hideTimer);
    hideTimer = window.setTimeout(hide, holdMs);
  }

  async function copy(value) {
    try {
      await navigator.clipboard.writeText(value);
    } catch (error) {
      console.error(`apps.js: не удалось скопировать «${value}»`, error);
      return;
    }
    if (signal.aborted) return;
    show();
  }

  container.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-copy]');
    if (button) copy(button.dataset.copy);
  }, { signal });

  signal.addEventListener('abort', () => window.clearTimeout(hideTimer));
}

export function mountApp(id, container) {
  unmountApp(container);
  container.append(appContent(id));
  const abort = new AbortController();
  try {
    const page = required('.page', container);
    if (TEMPLATE_APPS.has(id)) {
      setupNav(page, abort.signal);
      setupRows(page, abort.signal);
      setupMouseDrag(page, abort.signal);
    }
    if (id === 'contacts') setupCopy(container, abort.signal);
  } catch (error) {
    abort.abort();
    container.replaceChildren();
    throw error;
  }
  current = { abort };
}

export function unmountApp(container) {
  current?.abort.abort();
  current = null;
  container.replaceChildren();
}
