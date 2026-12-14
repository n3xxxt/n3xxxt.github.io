import { Controller, SpringSimulation, VelocityTracker, cubic, curve, durationMs, onFrame, springDescription } from './motion.js';

const SLOP = { mouse: 1, touch: 18 };
const PRESS_TIMEOUT_MS = 100;
const TAP_SLOP = 18;
const LONG_PRESS_MS = 500;
const DRAGGED_TOO_FAR_SQUARED = 50 * 50;
const TEMPLATE_APPS = new Set(['profile', 'cases', 'experience', 'skills', 'contacts']);
const MIN_FLING_WIDTHS_PER_SECOND = 1;
const SETTLE_THRESHOLD = 0.5;

const root = document.documentElement;
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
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

function templateContent(id) {
  const template = document.getElementById(id);
  if (!(template instanceof HTMLTemplateElement)) throw new Error(`apps.js: нет шаблона #${id}`);
  return template.content.cloneNode(true);
}

function appContent(id) {
  if (TEMPLATE_APPS.has(id)) return templateContent(`tpl-${id}`);
  throw new Error(`apps.js: неизвестное приложение «${id}»`);
}

function threePointCubic(value) {
  const points = String(value).trim().split(/\s+/).map(Number);
  if (points.length !== 10 || !points.every(Number.isFinite)) {
    throw new Error(`apps.js: кривая «${value}» — нужно 10 чисел`);
  }
  const [a1x, a1y, b1x, b1y, midX, midY, a2x, a2y, b2x, b2y] = points;
  const restX = 1 - midX;
  const restY = 1 - midY;
  const first = cubic(a1x / midX, a1y / midY, b1x / midX, b1y / midY);
  const second = cubic((a2x - midX) / restX, (a2y - midY) / restY, (b2x - midX) / restX, (b2y - midY) / restY);
  return (t) => {
    if (t <= 0) return 0;
    if (t >= 1) return 1;
    if (t < midX) return first(t / midX) * midY;
    return second((t - midX) / restX) * restY + midY;
  };
}

function flipped(curveFn) {
  return (t) => 1 - curveFn(1 - t);
}

function decelerate(t) {
  const rest = 1 - t;
  return 1 - rest * rest;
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

function setupMouseDrag(page, signal, isBlocked = () => false) {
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
    if (event.target.closest('.segmented')) return;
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
      if (isBlocked() || Math.abs(event.clientY - drag.originY) / drag.scale <= SLOP.mouse) return;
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

function setupPhoto(page, signal) {
  const frame = required('.photo', page);
  const image = required('img', frame);

  function show() {
    frame.classList.add('is-loaded');
  }

  function fail() {
    console.error(`apps.js: фото не загрузилось: ${image.getAttribute('src')}`);
  }

  if (image.complete) {
    if (image.naturalWidth > 0) show();
    else fail();
    return;
  }
  image.addEventListener('load', show, { once: true, signal });
  image.addEventListener('error', fail, { once: true, signal });
}

function setupApproach(page, signal) {
  const items = [...page.querySelectorAll('.card.is-flip > .row')].map((row) => ({
    row,
    button: required('.row-main', row),
    sub: required('.row-sub', row),
  }));
  if (!items.length) throw new Error('apps.js: нет строк аккордеона');
  const lastIndex = items.length - 1;
  const duration = durationMs(token('--dur-expand'));
  const easing = curve(token('--ease-out-cubic'));
  const corner = token('--ios-corner');
  const controller = new Controller({ lower: 0, upper: 1 });
  let open = items.findIndex(({ row }) => row.classList.contains('is-open'));
  let flip = null;

  function offsets() {
    return items.map(({ row }) => row.offsetTop);
  }

  function extent(sub) {
    return sub.offsetHeight + parseFloat(getComputedStyle(sub).marginTop);
  }

  function show(index) {
    items.forEach(({ row, button, sub }, i) => {
      const expanded = i === index;
      row.classList.toggle('is-open', expanded);
      button.setAttribute('aria-expanded', String(expanded));
      sub.hidden = !expanded;
    });
  }

  function render() {
    if (!flip) return;
    const progress = controller.value;
    for (const { row, from, to, clip } of flip.moves) {
      row.style.transform = `translateY(${lerp(from, to, progress)}px)`;
      if (clip) row.style.clipPath = `inset(0 0 ${lerp(clip.from, clip.to, progress)}px 0 round 0 0 ${corner} ${corner})`;
    }
  }

  function finish() {
    if (!flip) return;
    const done = flip;
    flip = null;
    controller.stop();
    if (done.closing) {
      done.closing.sub.hidden = true;
      done.closing.sub.style.visibility = '';
    }
    for (const { row } of done.moves) {
      row.style.transform = '';
      row.style.clipPath = '';
      row.style.willChange = '';
    }
  }

  function start(next) {
    const closing = open >= 0 ? items[open] : null;
    const opening = next >= 0 ? items[next] : null;
    const first = offsets();
    const closeShift = closing ? extent(closing.sub) : 0;
    const closed = open;
    open = next;
    items.forEach(({ row, button }, i) => {
      row.classList.toggle('is-open', i === next);
      button.setAttribute('aria-expanded', String(i === next));
    });
    if (opening) opening.sub.hidden = false;
    if (closing) closing.sub.style.visibility = 'hidden';
    const last = offsets();
    const openShift = opening ? extent(opening.sub) : 0;
    const moves = items.map(({ row }, k) => {
      const clipFrom = k === next ? openShift : 0;
      const clipTo = k === closed ? closeShift : 0;
      return {
        row,
        from: first[k] - last[k],
        to: closing && k > closed ? -closeShift : 0,
        clip: k === lastIndex && (k === next || k === closed) ? { from: clipFrom, to: clipTo } : null,
      };
    }).filter(({ from, to, clip }) => from !== 0 || to !== 0 || clip);
    for (const { row } of moves) row.style.willChange = 'transform';
    flip = { moves, closing };
    controller.set(0);
    render();
    controller.animateTo(1, duration, easing);
  }

  function toggle(index) {
    finish();
    const next = open === index ? -1 : index;
    if (reducedMotion.matches) {
      open = next;
      show(next);
      return;
    }
    start(next);
  }

  page.addEventListener('click', (event) => {
    const button = event.target.closest('.card.is-flip .row-main');
    if (!button) return;
    toggle(items.findIndex((item) => item.button === button));
  }, { signal });

  const unsubscribe = onFrame(render);
  controller.onComplete(finish);
  signal.addEventListener('abort', () => {
    unsubscribe();
    controller.stop();
    flip = null;
  });
}

function setupSkills(page, signal) {
  const control = required('.segmented', page);
  const thumb = required('.segmented-thumb', control);
  const tabs = [...control.querySelectorAll('[role="tab"]')];
  const separators = [...control.querySelectorAll('.segmented-sep')];
  const labels = tabs.map((tab) => required('.segmented-label', tab));
  const fits = tabs.map((tab) => required('.segmented-fit', tab));
  const switcher = required('.skills-switch', page);
  const sources = [...page.querySelectorAll('template[data-skills-panel]')];
  const count = tabs.length;
  if (count < 2 || separators.length !== count - 1 || sources.length !== count) {
    throw new Error('apps.js: сегменты, разделители и панели навыков не сходятся');
  }
  const selected = tabs.filter((tab) => tab.getAttribute('aria-selected') === 'true');
  if (selected.length !== 1) throw new Error('apps.js: у сегментов должен быть ровно один выбранный');

  const padX = tokenNumber('--seg-pad-x');
  const padY = tokenNumber('--seg-pad-y');
  const thumbInset = tokenNumber('--seg-thumb-inset');
  const pressedOpacity = tokenNumber('--seg-pressed-opacity');
  const pressedScale = tokenNumber('--seg-pressed-scale');
  const spring = springDescription(tokenNumber('--spring-seg-stiffness'), tokenNumber('--spring-seg-ratio'));
  const fadeMs = durationMs(token('--dur-seg-fade'));
  const separatorMs = durationMs(token('--dur-seg-sep'));
  const switchMs = durationMs(token('--dur-switch'));
  const standard = curve(token('--ease-standard'));
  const linear = curve(token('--ease-linear'));

  const state = { group: tabs.indexOf(selected[0]), highlighted: tabs.indexOf(selected[0]), pressed: null, startedOnSelected: false };
  let segments = [];
  let outer = { width: 0, height: 0 };
  let press = null;
  const entries = [];

  function controllerAt(value) {
    const controller = new Controller({ lower: 0, upper: 1 });
    controller.set(value);
    return controller;
  }

  function springTween(value) {
    const controller = controllerAt(1);
    return {
      controller,
      from: value,
      to: value,
      get value() {
        return lerp(this.from, this.to, controller.value);
      },
    };
  }

  function springTo(tween, target, begin = tween.value) {
    tween.from = begin;
    tween.to = target;
    if (reducedMotion.matches) {
      tween.from = target;
      tween.controller.set(1);
      return;
    }
    tween.controller.animateWith(new SpringSimulation(spring, 0, 1, 0));
  }

  function fadeTo(controller, target, ms, easing) {
    if (reducedMotion.matches) controller.set(target);
    else controller.animateTo(target, ms, easing);
  }

  const thumbPosition = springTween(0);
  const thumbScale = springTween(1);
  const contentScale = tabs.map(() => springTween(1));
  const contentOpacity = tabs.map(() => controllerAt(1));
  const separatorOpacity = separators.map((_, k) => controllerAt(state.highlighted === k || state.highlighted === k + 1 ? 0 : 1));
  const targets = {
    opacity: tabs.map(() => 1),
    scale: tabs.map(() => 1),
    separator: separators.map((_, k) => (state.highlighted === k || state.highlighted === k + 1 ? 0 : 1)),
  };
  const shown = { thumb: '', busy: false, opacity: [], scale: [], separator: [], panels: new Map() };

  function thumbLeft(index) {
    return segments[index].left - thumbInset;
  }

  function isThumbDragging() {
    return state.startedOnSelected;
  }

  function render() {
    const width = segments[0].width + 2 * thumbInset;
    const scale = thumbScale.value;
    const slack = width * (1 - scale);
    let shift = slack / 2;
    if (state.highlighted === 0) shift = 0;
    else if (state.highlighted === count - 1) shift = slack;
    const transform = `translateX(${thumbPosition.value + shift}px) scale(${scale})`;
    if (transform !== shown.thumb) {
      shown.thumb = transform;
      thumb.style.transform = transform;
    }
    const busy = thumbPosition.controller.isAnimating || thumbScale.controller.isAnimating;
    if (busy !== shown.busy) {
      shown.busy = busy;
      thumb.style.willChange = busy ? 'transform' : '';
    }
    labels.forEach((label, i) => {
      const opacity = contentOpacity[i].value;
      if (opacity !== shown.opacity[i]) {
        shown.opacity[i] = opacity;
        label.style.opacity = String(opacity);
      }
      const labelScale = contentScale[i].value;
      if (labelScale !== shown.scale[i]) {
        shown.scale[i] = labelScale;
        label.style.transform = labelScale === 1 ? '' : `scale(${labelScale})`;
      }
    });
    separators.forEach((separator, k) => {
      const opacity = separatorOpacity[k].value;
      if (opacity !== shown.separator[k]) {
        shown.separator[k] = opacity;
        separator.style.opacity = String(opacity);
      }
    });
    for (const entry of entries) {
      const opacity = entry.fade.value;
      if (opacity !== shown.panels.get(entry)) {
        shown.panels.set(entry, opacity);
        entry.panel.style.opacity = String(opacity);
      }
    }
  }

  function syncSegments() {
    tabs.forEach((_, i) => {
      const isPressed = state.pressed === i;
      const opacity = isPressed && state.highlighted !== i ? pressedOpacity : 1;
      if (targets.opacity[i] !== opacity) {
        targets.opacity[i] = opacity;
        fadeTo(contentOpacity[i], opacity, fadeMs, standard);
      }
      const scale = isPressed && state.highlighted === i && isThumbDragging() ? pressedScale : 1;
      if (targets.scale[i] !== scale) {
        targets.scale[i] = scale;
        springTo(contentScale[i], scale);
      }
    });
    separators.forEach((_, k) => {
      const opacity = state.highlighted === k || state.highlighted === k + 1 ? 0 : 1;
      if (targets.separator[k] !== opacity) {
        targets.separator[k] = opacity;
        fadeTo(separatorOpacity[k], opacity, separatorMs, standard);
      }
    });
  }

  function moveThumb() {
    const lowest = thumbLeft(0);
    const highest = thumbLeft(count - 1);
    springTo(thumbPosition, thumbLeft(state.highlighted), clamp(thumbPosition.value, lowest, highest));
  }

  function setHighlighted(index) {
    if (state.highlighted === index) return;
    state.highlighted = index;
    moveThumb();
  }

  function playThumbScale(expanding) {
    springTo(thumbScale, expanding ? 1 : pressedScale);
  }

  function leave(entry) {
    entry.panel.removeAttribute('id');
    entry.panel.setAttribute('aria-hidden', 'true');
    entry.panel.inert = true;
    entry.leaving = true;
    if (reducedMotion.matches) remove(entry);
    else entry.fade.animateTo(0, switchMs * entry.fade.value, linear);
  }

  function remove(entry) {
    const position = entries.indexOf(entry);
    if (position < 0) return;
    entries.splice(position, 1);
    shown.panels.delete(entry);
    entry.panel.remove();
  }

  function addPanel(index, animated) {
    const panel = sources[index].content.firstElementChild.cloneNode(true);
    panel.id = 'skills-panel';
    const fade = controllerAt(animated && !reducedMotion.matches ? 0 : 1);
    const entry = { panel, fade, leaving: false };
    entry.fade.onComplete(() => {
      if (entry.leaving) remove(entry);
    });
    panel.style.opacity = String(entry.fade.value);
    shown.panels.set(entry, entry.fade.value);
    entries.push(entry);
    switcher.append(panel);
    if (fade.value < 1) fade.animateTo(1, switchMs, linear);
  }

  function swapPanel(index) {
    for (const entry of entries.filter((item) => !item.leaving)) leave(entry);
    addPanel(index, true);
  }

  function commit(index) {
    if (index === state.group) return;
    state.group = index;
    tabs.forEach((tab, i) => {
      tab.setAttribute('aria-selected', String(i === index));
      tab.tabIndex = i === index ? 0 : -1;
    });
    swapPanel(index);
    if (!isThumbDragging()) setHighlighted(index);
    syncSegments();
  }

  function segmentAt(x) {
    const index = segments.findIndex((segment) => x <= segment.left + segment.width);
    return index < 0 ? count - 1 : index;
  }

  function draggedTooFar(point) {
    const halfWidth = outer.width / 2;
    const halfHeight = outer.height / 2;
    const dx = Math.max(0, Math.abs(point.x - halfWidth) - halfWidth);
    const dy = Math.max(0, Math.abs(point.y - halfHeight) - halfHeight);
    return dx * dx + dy * dy > DRAGGED_TOO_FAR_SQUARED;
  }

  function onDown(point) {
    const segment = segmentAt(point.x);
    state.startedOnSelected = segment === state.highlighted;
    state.pressed = segment;
    if (isThumbDragging()) playThumbScale(false);
    syncSegments();
  }

  function onUpdate(point) {
    const segment = segmentAt(point.x);
    if (isThumbDragging()) {
      state.pressed = segment;
      setHighlighted(segment);
    } else {
      state.pressed = draggedTooFar(point) ? null : segment;
    }
    syncSegments();
  }

  function onEnd() {
    const pressed = state.pressed;
    if (isThumbDragging()) {
      playThumbScale(true);
      if (state.highlighted !== state.group) commit(state.highlighted);
    } else if (pressed !== null) {
      setHighlighted(pressed);
      if (state.highlighted !== state.group) commit(state.highlighted);
    }
    state.pressed = null;
    state.startedOnSelected = false;
    syncSegments();
  }

  function onCancel() {
    if (isThumbDragging()) playThumbScale(true);
    state.pressed = null;
    state.startedOnSelected = false;
    syncSegments();
  }

  function onTapUp(point) {
    if (isThumbDragging()) return;
    const segment = segmentAt(point.x);
    state.pressed = null;
    if (segment !== state.group) commit(segment);
    else syncSegments();
  }

  function localPoint(event, gesture) {
    return { x: (event.clientX - gesture.originX) / gesture.scale, y: (event.clientY - gesture.originY) / gesture.scale };
  }

  function accept(gesture) {
    gesture.accepted = true;
    gesture.tapAlive = false;
    window.clearTimeout(gesture.timer);
  }

  function cancelPress() {
    if (!press) return;
    window.clearTimeout(press.timer);
    press = null;
    onCancel();
  }

  control.addEventListener('pointerdown', (event) => {
    if (!event.isPrimary || (event.pointerType === 'mouse' && event.button !== 0)) return;
    if (press || isThumbDragging()) return;
    const scale = scaleOf(control);
    const box = control.getBoundingClientRect();
    const gesture = {
      pointerId: event.pointerId,
      kind: event.pointerType === 'mouse' ? 'mouse' : 'touch',
      startX: event.clientX,
      startY: event.clientY,
      originX: box.left + padX * scale,
      originY: box.top + padY * scale,
      scale,
      accepted: false,
      tapAlive: true,
      timer: 0,
    };
    const point = localPoint(event, gesture);
    const last = segments[count - 1];
    if (point.x < 0 || point.x > last.left + last.width || point.y < 0 || point.y > outer.height - 2 * padY) return;
    control.setPointerCapture(event.pointerId);
    gesture.timer = window.setTimeout(() => {
      if (press === gesture && gesture.tapAlive) accept(gesture);
    }, LONG_PRESS_MS);
    press = gesture;
    onDown(point);
  }, { signal });

  control.addEventListener('pointermove', (event) => {
    if (!press || event.pointerId !== press.pointerId) return;
    if (!press.accepted) {
      const dx = (event.clientX - press.startX) / press.scale;
      const dy = (event.clientY - press.startY) / press.scale;
      if (Math.hypot(dx, dy) > TAP_SLOP) {
        press.tapAlive = false;
        window.clearTimeout(press.timer);
      }
      if (Math.abs(dx) > SLOP[press.kind]) accept(press);
    }
    if (press.accepted) onUpdate(localPoint(event, press));
  }, { signal });

  control.addEventListener('pointerup', (event) => {
    if (!press || event.pointerId !== press.pointerId) return;
    const gesture = press;
    press = null;
    window.clearTimeout(gesture.timer);
    if (gesture.accepted) {
      onEnd();
      return;
    }
    onCancel();
    if (gesture.tapAlive) onTapUp(localPoint(event, gesture));
  }, { signal });

  for (const type of ['pointercancel', 'lostpointercapture']) {
    control.addEventListener(type, (event) => {
      if (press && event.pointerId === press.pointerId) cancelPress();
    }, { signal });
  }

  control.addEventListener('mousedown', (event) => event.preventDefault(), { signal });

  function activate(index) {
    commit(index);
    tabs[index].focus();
  }

  control.addEventListener('keydown', (event) => {
    const index = tabs.indexOf(event.target.closest('[role="tab"]'));
    if (index < 0) return;
    const targets = {
      ArrowRight: (index + 1) % count,
      ArrowLeft: (index + count - 1) % count,
      Home: 0,
      End: count - 1,
    };
    if (!Object.hasOwn(targets, event.key)) return;
    event.preventDefault();
    activate(targets[event.key]);
  }, { signal });

  control.addEventListener('click', (event) => {
    if (event.detail !== 0) return;
    const index = tabs.indexOf(event.target.closest('[role="tab"]'));
    if (index >= 0 && index !== state.group) activate(index);
  }, { signal });

  function layout() {
    const unit = scaleOf(control);
    const boxes = tabs.map((tab) => tab.getBoundingClientRect());
    segments = boxes.map((box) => ({ left: (box.left - boxes[0].left) / unit, width: box.width / unit }));
    outer = { width: control.offsetWidth, height: control.offsetHeight };
    thumb.style.width = `${segments[0].width + 2 * thumbInset}px`;
    fits.forEach((fit, i) => {
      fit.style.transform = '';
      const natural = fit.getBoundingClientRect().width / unit;
      const fitScale = Math.min(1, segments[i].width / natural);
      if (fitScale < 1) fit.style.transform = `scale(${fitScale})`;
    });
    const target = thumbLeft(state.highlighted);
    if (thumbPosition.controller.isAnimating) springTo(thumbPosition, target);
    else {
      thumbPosition.from = target;
      thumbPosition.to = target;
      thumbPosition.controller.set(1);
    }
    render();
  }

  const resize = new ResizeObserver(layout);
  resize.observe(control);
  layout();
  addPanel(state.group, false);
  render();

  const unsubscribe = onFrame(render);
  signal.addEventListener('abort', () => {
    unsubscribe();
    resize.disconnect();
    window.clearTimeout(press?.timer);
    if (press && control.hasPointerCapture(press.pointerId)) control.releasePointerCapture(press.pointerId);
    press = null;
    const controllers = [
      thumbPosition.controller,
      thumbScale.controller,
      ...contentScale.map((tween) => tween.controller),
      ...contentOpacity,
      ...separatorOpacity,
      ...entries.map((entry) => entry.fade),
    ];
    for (const controller of controllers) controller.stop();
  });
}

function setupStaticNav(page, signal) {
  const bar = required('.nav-bg', page);
  const line = required('.nav-line', page);
  const underExtent = tokenNumber('--nav-under-extent');
  const barAlpha = tokenNumber('--nav-bg-alpha');
  let shown = null;

  function update() {
    const under = clamp(page.scrollTop / underExtent, 0, 1);
    if (under === shown) return;
    shown = under;
    bar.style.opacity = String(lerp(1, barAlpha, under));
    line.style.opacity = String(under);
  }

  page.addEventListener('scroll', update, { passive: true, signal });
  update();
}

function setupBackButton(button, signal, onPress) {
  const pressedOpacity = tokenNumber('--btn-pressed-opacity');
  const fadeOutMs = durationMs(token('--dur-btn-fade-out'));
  const fadeInMs = durationMs(token('--dur-btn-fade-in'));
  const fadeOut = threePointCubic(token('--curve-emphasized'));
  const fadeIn = curve(token('--ease-out-cubic'));
  const controller = new Controller({ lower: 0, upper: 1 });
  let held = false;
  let wasHeld = false;
  let shown = 0;
  let pointerId = null;

  function animate() {
    if (controller.isAnimating) return;
    wasHeld = held;
    if (reducedMotion.matches) controller.animateTo(held ? 1 : 0, 0, fadeIn);
    else if (held) controller.animateTo(1, fadeOutMs, fadeOut);
    else controller.animateTo(0, fadeInMs, fadeIn);
  }

  function render() {
    const value = controller.value;
    if (value === shown) return;
    shown = value;
    button.style.opacity = value === 0 ? '' : String(lerp(1, pressedOpacity, decelerate(value)));
  }

  function setHeld(next) {
    if (held === next) return;
    held = next;
    animate();
  }

  function release(event) {
    if (event.pointerId !== pointerId) return;
    pointerId = null;
    setHeld(false);
  }

  button.addEventListener('pointerdown', (event) => {
    if (!event.isPrimary || (event.pointerType === 'mouse' && event.button !== 0)) return;
    pointerId = event.pointerId;
    setHeld(true);
  }, { signal });
  for (const type of ['pointerup', 'pointercancel', 'pointerleave']) button.addEventListener(type, release, { signal });
  button.addEventListener('click', onPress, { signal });

  controller.onComplete(() => {
    if (wasHeld !== held) animate();
  });
  const unsubscribe = onFrame(render);
  signal.addEventListener('abort', () => {
    unsubscribe();
    controller.stop();
  });
}

function setupBackGesture(page, signal, route) {
  const zone = document.createElement('div');
  zone.className = 'back-zone';
  page.append(zone);
  let arena = null;
  let suppressClick = false;
  let resetTimer = 0;

  function logicalX(event, gesture) {
    return event.clientX / gesture.scale;
  }

  function finish(gesture, velocity) {
    if (arena !== gesture) return;
    arena = null;
    if (page.hasPointerCapture(gesture.pointerId)) page.releasePointerCapture(gesture.pointerId);
    window.clearTimeout(resetTimer);
    resetTimer = window.setTimeout(() => {
      suppressClick = false;
    });
    if (gesture.accepted) route.dragEnd(velocity);
  }

  page.addEventListener('pointerdown', (event) => {
    window.clearTimeout(resetTimer);
    suppressClick = false;
    if (!event.isPrimary || (event.pointerType === 'mouse' && event.button !== 0)) return;
    if (arena || !route.canSwipeBack()) return;
    const scale = scaleOf(page);
    const box = page.getBoundingClientRect();
    if ((event.clientX - box.left) / scale >= zone.offsetWidth) return;
    arena = {
      pointerId: event.pointerId,
      slop: event.pointerType === 'mouse' ? SLOP.mouse : SLOP.touch,
      startX: event.clientX,
      startY: event.clientY,
      lastX: 0,
      scale,
      width: page.offsetWidth,
      accepted: false,
      tracker: new VelocityTracker(),
    };
  }, { signal });

  page.addEventListener('pointermove', (event) => {
    const gesture = arena;
    if (!gesture || event.pointerId !== gesture.pointerId) return;
    if (!gesture.accepted) {
      const dx = Math.abs(event.clientX - gesture.startX) / gesture.scale;
      const dy = Math.abs(event.clientY - gesture.startY) / gesture.scale;
      if (dx > gesture.slop && dx >= dy) {
        gesture.accepted = true;
        gesture.lastX = logicalX(event, gesture);
        suppressClick = true;
        page.setPointerCapture(event.pointerId);
        route.dragStart();
      } else {
        if (dy > gesture.slop) arena = null;
        return;
      }
    }
    const x = logicalX(event, gesture);
    gesture.tracker.add(event.timeStamp, x);
    route.dragUpdate((x - gesture.lastX) / gesture.width);
    gesture.lastX = x;
  }, { signal });

  page.addEventListener('pointerup', (event) => {
    const gesture = arena;
    if (!gesture || event.pointerId !== gesture.pointerId) return;
    finish(gesture, gesture.tracker.velocity(event.timeStamp) / gesture.width);
  }, { signal });

  for (const type of ['pointercancel', 'lostpointercapture']) {
    page.addEventListener(type, (event) => {
      const gesture = arena;
      if (type === 'lostpointercapture' && event.target !== page) return;
      if (gesture && event.pointerId === gesture.pointerId) finish(gesture, 0);
    }, { signal });
  }

  page.addEventListener('click', (event) => {
    if (!suppressClick) return;
    suppressClick = false;
    event.preventDefault();
    event.stopPropagation();
  }, { capture: true, signal });

  signal.addEventListener('abort', () => {
    window.clearTimeout(resetTimer);
    if (arena && page.hasPointerCapture(arena.pointerId)) page.releasePointerCapture(arena.pointerId);
    arena = null;
  });

  return () => arena !== null;
}

function setupCases(list, container, signal) {
  const routeMs = durationMs(token('--dur-page-route'));
  const settleMs = durationMs(token('--dur-page-settle'));
  const parallax = tokenNumber('--page-parallax');
  const linear = curve(token('--ease-linear'));
  const fastEaseInToSlowEaseOut = threePointCubic(token('--curve-fast-ease-in-slow'));
  const linearToEaseOut = curve(token('--ease-linear-to-ease-out'));
  const barrierCurve = curve(token('--ease-standard'));
  const curves = {
    push: { enter: fastEaseInToSlowEaseOut, leave: linearToEaseOut, shadow: linearToEaseOut },
    pop: { enter: flipped(fastEaseInToSlowEaseOut), leave: curve(token('--ease-in-to-linear')), shadow: linearToEaseOut },
    gesture: { enter: linear, leave: linear, shadow: linear },
  };
  const controller = new Controller({ lower: 0, upper: 1 });
  let stack = null;

  function setMoving(moving) {
    stack.moving = moving;
    const value = moving ? 'transform' : '';
    for (const element of [stack.page, stack.shadow, list]) element.style.willChange = value;
  }

  function render() {
    if (!stack?.moving) return;
    const { enter, leave, shadow } = curves[stack.mode];
    const value = controller.value;
    const offset = `translateX(${(1 - enter(value)) * stack.width}px)`;
    stack.page.style.transform = offset;
    stack.shadow.style.transform = offset;
    stack.shadow.style.opacity = String(shadow(value));
    stack.barrier.style.opacity = String(barrierCurve(value));
    list.style.transform = `translateX(${-leave(value) * parallax * stack.width}px)`;
  }

  function run(mode, target, ms, curveFn) {
    if (!stack.moving) {
      stack.mode = mode;
      stack.width = container.offsetWidth;
      setMoving(true);
      render();
    }
    controller.animateTo(target, reducedMotion.matches ? 0 : ms, curveFn);
  }

  function closeDetail() {
    const done = stack;
    stack = null;
    done.abort.abort();
    done.page.remove();
    done.barrier.remove();
    done.shadow.remove();
    list.style.transform = '';
    list.style.willChange = '';
    list.inert = false;
    list.removeAttribute('aria-hidden');
    done.source.focus({ preventScroll: true });
  }

  function settle() {
    if (!stack) return;
    if (controller.value <= 0) {
      closeDetail();
      return;
    }
    if (controller.value < 1) return;
    render();
    setMoving(false);
    stack.page.style.transform = '';
    stack.shadow.style.transform = '';
    if (!stack.opened) {
      stack.opened = true;
      stack.back.focus({ preventScroll: true });
    }
  }

  function startPop() {
    stack.popping = true;
    list.inert = false;
    list.removeAttribute('aria-hidden');
    stack.page.inert = true;
  }

  function pop() {
    if (!stack || stack.popping) return;
    startPop();
    if (stack.mode === 'gesture') stack.mode = 'pop';
    run('pop', 0, routeMs * controller.value, linear);
  }

  const route = {
    canSwipeBack: () => Boolean(stack) && !stack.popping && !controller.isAnimating && controller.value === 1,
    dragStart() {
      stack.mode = 'gesture';
      stack.width = container.offsetWidth;
      setMoving(true);
    },
    dragUpdate(delta) {
      if (stack.popping) return;
      controller.set(controller.value - delta);
    },
    dragEnd(velocity) {
      if (stack.popping) return;
      const stay = Math.abs(velocity) >= MIN_FLING_WIDTHS_PER_SECOND ? velocity <= 0 : controller.value > SETTLE_THRESHOLD;
      if (!stay) startPop();
      controller.animateTo(stay ? 1 : 0, reducedMotion.matches ? 0 : settleMs, fastEaseInToSlowEaseOut);
    },
  };

  function push(source) {
    if (stack) return;
    const id = source.dataset.case;
    const fragment = templateContent(`tpl-case-${id}`);
    const page = required('.page', fragment);
    const back = required('.nav-back', page);
    const abort = new AbortController();
    signal.addEventListener('abort', () => abort.abort(), { once: true, signal: abort.signal });
    const barrier = document.createElement('div');
    barrier.className = 'page-barrier';
    const shadow = document.createElement('div');
    shadow.className = 'page-shadow';
    stack = { page, back, source, barrier, shadow, abort, mode: 'push', width: 0, moving: false, opened: false, popping: false };
    controller.set(0);
    container.append(barrier, shadow, page);
    list.inert = true;
    list.setAttribute('aria-hidden', 'true');
    try {
      setupStaticNav(page, abort.signal);
      setupRows(page, abort.signal);
      const swiping = setupBackGesture(page, abort.signal, route);
      setupMouseDrag(page, abort.signal, swiping);
      setupBackButton(back, abort.signal, pop);
    } catch (error) {
      closeDetail();
      throw error;
    }
    run('push', 1, routeMs, linear);
  }

  list.addEventListener('click', (event) => {
    const source = event.target.closest('[data-case]');
    if (source) push(source);
  }, { signal });

  controller.onComplete(settle);
  const unsubscribe = onFrame(render);
  signal.addEventListener('abort', () => {
    unsubscribe();
    controller.stop();
    stack?.abort.abort();
    stack = null;
  });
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
    if (id === 'profile') {
      setupPhoto(page, abort.signal);
      setupApproach(page, abort.signal);
    }
    if (id === 'skills') setupSkills(page, abort.signal);
    if (id === 'contacts') setupCopy(container, abort.signal);
    if (id === 'cases') setupCases(page, container, abort.signal);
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
