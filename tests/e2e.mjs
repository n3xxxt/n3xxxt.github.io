import http from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const selfPath = fileURLToPath(import.meta.url);
const here = path.dirname(selfPath);
const siteRoot = path.resolve(here, '../site');
const macChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const chromePath =
  process.env.CHROME_PATH || (existsSync(macChrome) ? macChrome : 'google-chrome');

const VIEWPORT = { width: 393, height: 852, deviceScaleFactor: 1 };
const WAIT = 3000;
const TEST_LIMIT = 30000;

const EMAIL = 'notdonebyone@internet.ru';
const COPY_BUTTON = `button[data-copy="${EMAIL}"]`;
const CASE_ROW = '[data-case="shotscope"]';
const CASE_PAGE = '[data-page="case"]';
const CASE_TITLE = 'ShotSCOPE: продукт и команда с нуля';
const LIGHT_BG = 'rgb(242, 242, 247)';
const DARK_BG = 'rgb(0, 0, 0)';
const LAUNCH_IDS = [
  'profile',
  'cases',
  'experience',
  'skills',
  'contacts',
  'shotscope',
  'team',
  'github',
  'mail',
];
const UNLOCK_HINTS = [
  'Смахните вверх, чтобы открыть',
  'Нажмите или смахните вверх, чтобы открыть',
];

const contentTypes = {
  html: 'text/html; charset=utf-8',
  css: 'text/css; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  json: 'application/json; charset=utf-8',
  svg: 'image/svg+xml',
  png: 'image/png',
  jpg: 'image/jpeg',
  woff2: 'font/woff2',
  ttf: 'font/ttf',
  ico: 'image/x-icon',
  txt: 'text/plain; charset=utf-8',
};

function startServer() {
  const server = http.createServer(async (req, res) => {
    try {
      const { pathname } = new URL(req.url, 'http://localhost');
      let relative = decodeURIComponent(pathname);
      if (relative.endsWith('/')) relative += 'index.html';
      const file = path.join(siteRoot, relative);
      if (!file.startsWith(siteRoot + path.sep)) throw new Error('outside root');
      const body = await readFile(file);
      const type = contentTypes[path.extname(file).slice(1)] ?? 'application/octet-stream';
      res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store' });
      res.end(body);
    } catch {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('not found');
    }
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () =>
      resolve({ server, origin: `http://127.0.0.1:${server.address().port}` }),
    );
  });
}

function installHelpers() {
  window.__t = {
    norm: (text) => (text ?? '').replace(/ /g, ' '),
    shown(el) {
      if (!el) return false;
      for (let node = el; node instanceof Element; node = node.parentElement) {
        const style = getComputedStyle(node);
        if (style.display === 'none' || style.visibility === 'hidden') return false;
        if (Number(style.opacity) === 0) return false;
      }
      const r = el.getBoundingClientRect();
      return (
        r.width > 0 &&
        r.height > 0 &&
        r.right > 0 &&
        r.left < innerWidth &&
        r.bottom > 0 &&
        r.top < innerHeight
      );
    },
    reachable(el) {
      const r = el.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return !!hit && el.contains(hit);
    },
  };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const q = (value) => JSON.stringify(value);

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const expression = (read) => (typeof read === 'string' ? read : `(${read.toString()})()`);
const guarded = (read, onError) =>
  `(async () => { try { return await (${expression(read)}); } catch (e) { return ${onError}; } })()`;

async function until(page, label, read, expected = true, timeout = WAIT) {
  try {
    await page.waitForFunction(
      `${guarded(read, 'undefined')}.then((v) => v === ${q(expected)})`,
      { timeout },
    );
  } catch (error) {
    if (error.name !== 'TimeoutError') throw error;
    const actual = await page
      .evaluate(guarded(read, '"(ошибка: " + e.message + ")"'))
      .catch((e) => `(ошибка: ${e.message})`);
    throw new Error(
      `${label}: ожидалось ${q(expected)}, получено ${q(actual)} (ждали ${timeout} мс)`,
    );
  }
}

const attrOf = (selector, name) =>
  `document.querySelector(${q(selector)})?.getAttribute(${q(name)})`;
const waitAttr = (page, selector, name, value, timeout) =>
  until(page, `${selector}[${name}]`, attrOf(selector, name), value, timeout);
const waitLock = (page, value, timeout) =>
  waitAttr(page, '#device', 'data-lock', value, timeout);
const waitPhase = (page, value, timeout) =>
  waitAttr(page, '#device', 'data-phase', value, timeout);

async function dragUp(page, { x, y, dy, steps, stepMs = 0, holdMs = 0, release = true }) {
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (let i = 1; i <= steps; i++) {
    await page.mouse.move(x, y - (dy * i) / steps);
    if (stepMs) await sleep(stepMs);
  }
  if (holdMs) await sleep(holdMs);
  if (release) await page.mouse.up();
}

const swipeUnlock = (page, dy, steps, stepMs) =>
  dragUp(page, { x: 196, y: 600, dy, steps, stepMs });

async function indicatorCenter(page) {
  const point = await page.evaluate(() => {
    const r = document.querySelector('#home-indicator')?.getBoundingClientRect();
    return r ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null;
  });
  assert(point, 'нет элемента #home-indicator');
  return point;
}

async function settle(page, selector) {
  await page.waitForSelector(selector, { visible: true });
  await page.evaluate(() => {
    window.__rects = {};
  });
  await until(
    page,
    `${selector} не стабилизировался`,
    `(() => {
      const el = document.querySelector(${q(selector)});
      if (!el) return false;
      const r = el.getBoundingClientRect();
      const key = [r.x, r.y, r.width, r.height].join();
      const same = window.__rects[${q(selector)}] === key;
      window.__rects[${q(selector)}] = key;
      return same;
    })()`,
  );
}

async function clickSettled(page, selector) {
  await settle(page, selector);
  await page.click(selector);
}

async function unlockByClick(page) {
  await waitLock(page, 'locked');
  await page.click('#lock');
  await waitLock(page, 'unlocked');
}

async function openApp(page, id) {
  await unlockByClick(page);
  await page.click(`[data-launch="${id}"]`);
  await waitPhase(page, 'open');
}

async function recordPhases(page) {
  await page.evaluate(() => {
    const device = document.querySelector('#device');
    const log = [device.getAttribute('data-phase')];
    window.__phases = log;
    new MutationObserver((records) => {
      records.forEach((record, i) =>
        log.push(i + 1 < records.length ? records[i + 1].oldValue : device.getAttribute('data-phase')),
      );
    }).observe(device, {
      attributes: true,
      attributeFilter: ['data-phase'],
      attributeOldValue: true,
    });
  });
}

const readPhases = (page) => page.evaluate(() => window.__phases);

function isIdentityTransform(value) {
  if (value === 'none') return true;
  const match = value.match(/^matrix(3d)?\((.+)\)$/);
  if (!match) return false;
  const numbers = match[2].split(',').map(Number);
  const identity = match[1]
    ? [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
    : [1, 0, 0, 1, 0, 0];
  return (
    numbers.length === identity.length &&
    numbers.every((n, i) => Math.abs(n - identity[i]) <= 0.01)
  );
}

const tests = [];
const test = (name, run, options = {}) => tests.push({ name, run, options });
const plainTest = (name, run) => tests.push({ name, run, options: { plain: true } });

async function runWithPage(browser, origin, options, run) {
  const context = await browser.createBrowserContext();
  try {
    if (options.clipboard) {
      await context.overridePermissions(origin, [
        'clipboard-read',
        'clipboard-write',
        'clipboard-sanitized-write',
      ]);
    }
    const page = await context.newPage();
    page.setDefaultTimeout(WAIT);
    await page.setBypassCSP(true);
    await page.setViewport(VIEWPORT);
    await page.evaluateOnNewDocument(installHelpers);
    const features = [];
    if (options.colorScheme) {
      features.push({ name: 'prefers-color-scheme', value: options.colorScheme });
    }
    if (options.reducedMotion) {
      features.push({ name: 'prefers-reduced-motion', value: 'reduce' });
    }
    if (features.length) await page.emulateMediaFeatures(features);
    const response = await page.goto(`${origin}/`, { waitUntil: 'load' });
    assert(response && response.ok(), `GET / вернул ${response ? response.status() : 'пустой ответ'}`);
    await until(page, 'на странице есть #device', `!!document.querySelector('#device')`, true, 2000);
    await run(page);
  } finally {
    await context.close().catch(() => {});
  }
}

function withLimit(promise) {
  let timer;
  const limit = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`тест завис дольше ${TEST_LIMIT} мс`)), TEST_LIMIT);
  });
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
}

// AC2: разблокировка

test('AC2 клик по #lock разблокирует: data-lock=unlocked', async (page) => {
  await waitLock(page, 'locked');
  await page.click('#lock');
  await waitLock(page, 'unlocked');
});

test('AC2 Enter без фокуса на элементе разблокирует: data-lock=unlocked', async (page) => {
  await waitLock(page, 'locked');
  await page.keyboard.press('Enter');
  await waitLock(page, 'unlocked');
});

test('AC2 свайп вверх на 120 px разблокирует: data-lock=unlocked', async (page) => {
  await waitLock(page, 'locked');
  await swipeUnlock(page, 120, 8, 16);
  await waitLock(page, 'unlocked');
});

test('AC2 недотянутый свайп на 40 px: через 1 с всё ещё locked', async (page) => {
  await waitLock(page, 'locked');
  await swipeUnlock(page, 40, 8, 40);
  await sleep(1000);
  await waitLock(page, 'locked', 300);
});

// AC4: запуск приложений

test('AC4 клик по первой иконке profile: data-phase=open, data-app=profile', async (page) => {
  await unlockByClick(page);
  await page.click('[data-launch="profile"]');
  await waitPhase(page, 'open');
  await waitAttr(page, '#device', 'data-app', 'profile');
});

test('AC4 открытое окно: role=dialog и aria-label «Обо мне»', async (page) => {
  await openApp(page, 'profile');
  await waitAttr(page, '#window', 'role', 'dialog', 500);
  await until(
    page,
    '#window aria-label',
    `__t.norm(document.querySelector('#window')?.getAttribute('aria-label'))`,
    'Обо мне',
    500,
  );
});

test('AC4 внутренние иконки profile, cases, experience, skills, contacts — button', async (page) => {
  await until(page, 'иконки приложений есть в DOM', `document.querySelectorAll('[data-launch]').length > 0`, true, 1500);
  const tags = await page.evaluate((ids) =>
    ids.map((id) => [id, document.querySelector(`[data-launch="${id}"]`)?.tagName ?? null]),
  ['profile', 'cases', 'experience', 'skills', 'contacts']);
  const wrong = tags.filter(([, tag]) => tag !== 'BUTTON').map(([id, tag]) => `${id}: ${tag}`);
  assert(wrong.length === 0, `ожидался BUTTON, получено: ${wrong.join(', ')}`);
});

const externalIcons = [
  { id: 'shotscope', href: 'https://shotscope.ru', blank: true },
  { id: 'team', href: 'https://notdonebyone.ru', blank: true },
  { id: 'github', href: 'https://github.com/n3xxxt', blank: true },
  { id: 'mail', href: `mailto:${EMAIL}`, blank: false },
];

for (const { id, href, blank } of externalIcons) {
  test(`AC4 внешняя иконка ${id}: <a href="${href}">${blank ? ' target=_blank rel~=noopener' : ''}`, async (page) => {
    await until(page, `иконка ${id} есть в DOM`, `!!document.querySelector('[data-launch="${id}"]')`, true, 1500);
    const icons = await page.evaluate(
      (iconId) =>
        [...document.querySelectorAll(`[data-launch="${iconId}"]`)].map((el) => ({
          tag: el.tagName,
          href: el.getAttribute('href'),
          target: el.getAttribute('target'),
          rel: el.getAttribute('rel') ?? '',
        })),
      id,
    );
    for (const icon of icons) {
      assert(icon.tag === 'A', `${id}: ожидался A, получено ${icon.tag}`);
      assert(icon.href === href, `${id}: href ${q(icon.href)} вместо ${q(href)}`);
      if (blank) {
        assert(icon.target === '_blank', `${id}: target ${q(icon.target)} вместо "_blank"`);
        assert(icon.rel.split(/\s+/).includes('noopener'), `${id}: rel ${q(icon.rel)} без noopener`);
      }
    }
  });
}

// AC5: закрытие

test('AC5 перетаскивание полоски на 180 px: closing → idle, data-app пуст', async (page) => {
  await openApp(page, 'profile');
  await recordPhases(page);
  const point = await indicatorCenter(page);
  await dragUp(page, { ...point, dy: 180, steps: 12, stepMs: 16 });
  await waitPhase(page, 'idle');
  await waitAttr(page, '#device', 'data-app', '', 500);
  const log = await readPhases(page);
  assert(
    log.includes('closing') && log.lastIndexOf('idle') > log.indexOf('closing'),
    `data-phase не прошёл через closing → idle: ${log.join(' → ')}`,
  );
});

test('AC5 во время перетаскивания полоски data-phase остаётся open', async (page) => {
  await openApp(page, 'profile');
  await recordPhases(page);
  const point = await indicatorCenter(page);
  await dragUp(page, { ...point, dy: 20, steps: 4, stepMs: 16, release: false });
  await waitPhase(page, 'open', 300);
  const log = await readPhases(page);
  await page.mouse.up();
  assert(log.every((phase) => phase === 'open'), `data-phase во время перетаскивания: ${log.join(' → ')}`);
});

test('AC5 недотянутый медленный подъём на 30 px: через 1.2 с open и transform окна — единичный', async (page) => {
  await openApp(page, 'profile');
  const point = await indicatorCenter(page);
  await dragUp(page, { ...point, dy: 30, steps: 6, stepMs: 50, holdMs: 100 });
  await sleep(1200);
  await waitPhase(page, 'open', 300);
  const transform = await page.evaluate(() => getComputedStyle(document.querySelector('#window')).transform);
  assert(isIdentityTransform(transform), `transform #window: ${transform}`);
});

test('AC5 флинг на 50 px за 2 шага: закрывается, data-phase=idle', async (page) => {
  await openApp(page, 'profile');
  const point = await indicatorCenter(page);
  await dragUp(page, { ...point, dy: 50, steps: 2 });
  await waitPhase(page, 'idle');
});

test('AC5 Escape закрывает окно: data-phase=idle', async (page) => {
  await openApp(page, 'profile');
  await page.keyboard.press('Escape');
  await waitPhase(page, 'idle');
});

test('AC5 клик по #home-indicator закрывает окно: data-phase=idle', async (page) => {
  await openApp(page, 'profile');
  await page.click('#home-indicator');
  await waitPhase(page, 'idle');
});

test('AC5 #home-indicator: высота хит-зоны не меньше 44 px', async (page) => {
  await openApp(page, 'profile');
  const height = await page.evaluate(() => document.querySelector('#home-indicator')?.getBoundingClientRect().height);
  assert(height >= 44, `высота #home-indicator: ${height}`);
});

test('AC5 #home-indicator: нижний край совпадает с низом viewport (±1 px)', async (page) => {
  await openApp(page, 'profile');
  const gap = await page.evaluate(
    () => innerHeight - document.querySelector('#home-indicator')?.getBoundingClientRect().bottom,
  );
  assert(Math.abs(gap) <= 1, `зазор от #home-indicator до низа viewport: ${gap}`);
});

// AC7: «Связь» и «Кейсы»

test('AC7 копирование: адрес из кнопки data-copy попадает в буфер обмена', async (page) => {
  await openApp(page, 'contacts');
  await page.bringToFront();
  await page.evaluate(() => navigator.clipboard.writeText('до копирования'));
  await clickSettled(page, COPY_BUTTON);
  await until(page, 'содержимое буфера обмена', 'navigator.clipboard.readText()', EMAIL);
}, { clipboard: true });

test('AC7 тост: у #toast role=status', async (page) => {
  await openApp(page, 'contacts');
  await waitAttr(page, '#toast', 'role', 'status', 500);
});

test('AC7 тост: после копирования opacity=1 в течение 1 с', async (page) => {
  await openApp(page, 'contacts');
  await clickSettled(page, COPY_BUTTON);
  await until(page, 'opacity #toast', `getComputedStyle(document.querySelector('#toast')).opacity`, '1', 1000);
}, { clipboard: true });

test('AC7 тост: после копирования opacity=0 к 2.5 с', async (page) => {
  await openApp(page, 'contacts');
  await settle(page, COPY_BUTTON);
  const startedAt = Date.now();
  await page.click(COPY_BUTTON);
  const opacity = `getComputedStyle(document.querySelector('#toast')).opacity`;
  await until(page, 'opacity #toast после копирования', opacity, '1', 1000);
  await until(page, 'opacity #toast к 2.5 с', opacity, '0', Math.max(100, 2500 - (Date.now() - startedAt)));
}, { clipboard: true });

test('AC7 кейсы: клик по [data-case="shotscope"] открывает деталь с заголовком кейса', async (page) => {
  await openApp(page, 'cases');
  await clickSettled(page, CASE_ROW);
  await until(page, `${CASE_PAGE} виден`, `__t.shown(document.querySelector('${CASE_PAGE}'))`);
  await until(
    page,
    `текст ${CASE_PAGE}`,
    `__t.norm(document.querySelector('${CASE_PAGE}')?.textContent).includes(${q(CASE_TITLE)})`,
  );
});

test('AC7 кейсы: .nav-back скрывает деталь за 1.5 с и возвращает строку кейса', async (page) => {
  await openApp(page, 'cases');
  await clickSettled(page, CASE_ROW);
  await until(page, `${CASE_PAGE} виден`, `__t.shown(document.querySelector('${CASE_PAGE}'))`);
  await clickSettled(page, '.nav-back');
  await until(page, `${CASE_PAGE} скрыт`, `!__t.shown(document.querySelector('${CASE_PAGE}'))`, true, 1500);
  await until(
    page,
    `${CASE_ROW} снова виден`,
    `(() => { const el = document.querySelector('${CASE_ROW}'); return __t.shown(el) && __t.reachable(el); })()`,
    true,
    1500,
  );
});

// AC11: тема на лету

const pageBackground = `getComputedStyle(document.querySelector('#window .page')).backgroundColor`;

test('AC11 тёмная тема: фон #window .page — rgb(0, 0, 0)', async (page) => {
  await openApp(page, 'profile');
  await until(page, 'фон #window .page', pageBackground, DARK_BG);
}, { colorScheme: 'dark' });

test('AC11 светлая тема: фон #window .page — rgb(242, 242, 247)', async (page) => {
  await openApp(page, 'profile');
  await until(page, 'фон #window .page', pageBackground, LIGHT_BG);
}, { colorScheme: 'light' });

test('AC11 dark → light без перезагрузки: фон rgb(242, 242, 247) за 500 мс', async (page) => {
  await openApp(page, 'profile');
  await until(page, 'фон #window .page до переключения', pageBackground, DARK_BG);
  await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }]);
  await until(page, 'фон #window .page после переключения', pageBackground, LIGHT_BG, 500);
}, { colorScheme: 'dark' });

test('AC11 light → dark без перезагрузки: фон rgb(0, 0, 0) за 500 мс', async (page) => {
  await openApp(page, 'profile');
  await until(page, 'фон #window .page до переключения', pageBackground, LIGHT_BG);
  await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'dark' }]);
  await until(page, 'фон #window .page после переключения', pageBackground, DARK_BG, 500);
}, { colorScheme: 'light' });

// AC12: доступность

test('AC12(а) reduced-motion: клик по #lock разблокирует за ≤ 100 мс', async (page) => {
  await waitLock(page, 'locked');
  await page.click('#lock');
  await waitLock(page, 'unlocked', 100);
}, { reducedMotion: true });

test('AC12(а) reduced-motion: клик по profile открывает окно за ≤ 100 мс', async (page) => {
  await unlockByClick(page);
  await page.click('[data-launch="profile"]');
  await waitPhase(page, 'open', 100);
}, { reducedMotion: true });

test('AC12(а) reduced-motion: Escape закрывает окно за ≤ 100 мс', async (page) => {
  await openApp(page, 'profile');
  await page.keyboard.press('Escape');
  await waitPhase(page, 'idle', 100);
}, { reducedMotion: true });

test('AC12(а) reduced-motion: у #lock нет анимаций до разблокировки', async (page) => {
  await waitLock(page, 'locked');
  await until(
    page,
    'число анимаций в #lock',
    `document.querySelector('#lock')?.getAnimations({ subtree: true }).length`,
    0,
    300,
  );
}, { reducedMotion: true });

test('AC12(б) клавиатура: Enter разблокирует, Tab доходит до profile, Enter открывает окно с фокусом внутри', async (page) => {
  await waitLock(page, 'locked');
  await page.keyboard.press('Enter');
  await waitLock(page, 'unlocked');
  const visited = [];
  let reached = false;
  for (let i = 0; i < 20 && !reached; i++) {
    await page.keyboard.press('Tab');
    const focus = await page.evaluate(() => {
      const el = document.activeElement;
      const name = el ? `${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}${el.dataset?.launch ? `[${el.dataset.launch}]` : ''}` : 'null';
      return { name, profile: !!el?.matches?.('[data-launch="profile"]') };
    });
    visited.push(focus.name);
    reached = focus.profile;
  }
  assert(reached, `за 20 Tab фокус не дошёл до [data-launch="profile"]: ${visited.join(' → ')}`);
  await page.keyboard.press('Enter');
  await waitPhase(page, 'open');
  await until(
    page,
    'document.activeElement внутри #window',
    `!!document.querySelector('#window')?.contains(document.activeElement)`,
  );
});

test('AC12(б) клавиатура: Escape закрывает окно и возвращает фокус на иконку profile', async (page) => {
  await waitLock(page, 'locked');
  await page.keyboard.press('Enter');
  await waitLock(page, 'unlocked');
  let reached = false;
  for (let i = 0; i < 20 && !reached; i++) {
    await page.keyboard.press('Tab');
    reached = await page.evaluate(() => !!document.activeElement?.matches?.('[data-launch="profile"]'));
  }
  assert(reached, 'за 20 Tab фокус не дошёл до [data-launch="profile"]');
  await page.evaluate(() => {
    window.__icon = document.activeElement;
  });
  await page.keyboard.press('Enter');
  await waitPhase(page, 'open');
  await page.keyboard.press('Escape');
  await waitPhase(page, 'idle');
  await until(page, 'фокус вернулся на ту же иконку', `document.activeElement === window.__icon`);
});

const profileIcons = `[...document.querySelectorAll('[data-launch="profile"]')]`;

test('AC12(в) inert: пока locked, иконки profile внутри [inert]', async (page) => {
  await waitLock(page, 'locked');
  await until(
    page,
    'иконки profile внутри [inert]',
    `(() => { const els = ${profileIcons}; return els.length > 0 && els.every((el) => !!el.closest('[inert]')); })()`,
    true,
    500,
  );
});

test('AC12(в) inert: при открытом окне иконки profile внутри [inert]', async (page) => {
  await openApp(page, 'profile');
  await until(
    page,
    'иконки profile внутри [inert]',
    `(() => { const els = ${profileIcons}; return els.length > 0 && els.every((el) => !!el.closest('[inert]')); })()`,
    true,
    500,
  );
});

test('AC12(в) inert: после разблокировки иконки profile не inert', async (page) => {
  await unlockByClick(page);
  await until(
    page,
    'иконки profile вне [inert]',
    `(() => { const els = ${profileIcons}; return els.length > 0 && els.every((el) => !el.closest('[inert]')); })()`,
    true,
    500,
  );
});

test('AC12(в) inert: при открытом окне #window не inert', async (page) => {
  await openApp(page, 'profile');
  await until(
    page,
    '#window вне [inert]',
    `(() => { const el = document.querySelector('#window'); return !!el && !el.closest('[inert]'); })()`,
    true,
    500,
  );
});

test('AC12(г) подписи: у каждого [data-launch] непустое доступное имя', async (page) => {
  await until(page, 'иконки приложений есть в DOM', `document.querySelectorAll('[data-launch]').length > 0`, true, 1500);
  const icons = await page.evaluate(() =>
    [...document.querySelectorAll('[data-launch]')].map((el) => ({
      id: el.dataset.launch,
      name: (el.getAttribute('aria-label') || el.textContent || '').trim(),
    })),
  );
  const missing = LAUNCH_IDS.filter((id) => !icons.some((icon) => icon.id === id));
  assert(missing.length === 0, `нет иконок: ${missing.join(', ')}`);
  const unnamed = icons.filter((icon) => icon.name === '').map((icon) => icon.id);
  assert(unnamed.length === 0, `иконки без имени: ${unnamed.join(', ')}`);
});

test('AC12(г) подписи: #lock имеет role=button', async (page) => {
  await waitAttr(page, '#lock', 'role', 'button', 500);
});

test('AC12(г) подписи: #lock — tabindex=0 и aria-label с подсказкой разблокировки', async (page) => {
  await waitAttr(page, '#lock', 'tabindex', '0', 500);
  const label = await page.evaluate(() => __t.norm(document.querySelector('#lock')?.getAttribute('aria-label')));
  assert(UNLOCK_HINTS.includes(label), `aria-label #lock: ${q(label)}`);
});

test('AC12(г) подписи: открытый #window имеет aria-modal=true', async (page) => {
  await openApp(page, 'profile');
  await waitAttr(page, '#window', 'aria-modal', 'true', 500);
});

test('AC12(г) подписи: #home-indicator — button с aria-label «На рабочий стол»', async (page) => {
  await until(
    page,
    'тег #home-indicator',
    `document.querySelector('#home-indicator')?.tagName`,
    'BUTTON',
    500,
  );
  await until(
    page,
    '#home-indicator aria-label',
    `__t.norm(document.querySelector('#home-indicator')?.getAttribute('aria-label'))`,
    'На рабочий стол',
    500,
  );
});

// AC18: запуск одной командой

plainTest('AC18 единственная зависимость набора — puppeteer-core, запуск через npm test', async () => {
  const pkg = JSON.parse(readFileSync(path.join(here, 'package.json'), 'utf8'));
  const dependencies = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies });
  assert(
    dependencies.length === 1 && dependencies[0] === 'puppeteer-core',
    `зависимости: ${dependencies.join(', ') || 'нет'}`,
  );
  assert(pkg.scripts?.test === 'node e2e.mjs', `scripts.test: ${q(pkg.scripts?.test)}`);
});

plainTest('AC18 e2e.mjs импортирует только встроенные модули Node и puppeteer-core', async () => {
  const source = readFileSync(selfPath, 'utf8');
  const modules = [...source.matchAll(/^import\s[^;]*?from\s+'([^']+)'/gm)].map((m) => m[1]);
  const foreign = modules.filter((name) => !name.startsWith('node:') && name !== 'puppeteer-core');
  assert(foreign.length === 0, `лишние импорты: ${foreign.join(', ')}`);
});

plainTest('AC18 в корне репозитория нет package.json', async () => {
  assert(!existsSync(path.resolve(here, '../package.json')), 'найден ../package.json');
});

async function main() {
  const filter = process.argv[2];
  const selected = filter ? tests.filter((t) => t.name.includes(filter)) : tests;
  const { server, origin } = await startServer();
  let browser;
  try {
    browser = await puppeteer.launch({
      executablePath: chromePath,
      headless: true,
      args: process.env.CI ? ['--no-sandbox'] : [],
    });
  } catch (error) {
    console.error(`Не удалось запустить Chrome (${chromePath}): ${error.message}`);
    server.close();
    process.exit(1);
  }

  let failed = 0;
  for (const { name, run, options } of selected) {
    const startedAt = Date.now();
    try {
      const body = options.plain ? run() : runWithPage(browser, origin, options, run);
      await withLimit(body);
      console.log(`PASS ${name} (${Date.now() - startedAt} мс)`);
    } catch (error) {
      failed += 1;
      const reason = String(error.message ?? error).split('\n')[0];
      console.log(`FAIL ${name} — ${reason}`);
    }
  }

  await browser.close();
  server.closeAllConnections();
  server.close();
  console.log(`\nИтого: ${selected.length} тестов, ${selected.length - failed} PASS, ${failed} FAIL`);
  process.exit(failed > 0 ? 1 : 0);
}

main();
