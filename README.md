# Визитка Андрея Никитцева

Визитка в виде телефона в браузере: статический сайт на HTML, CSS и JS без сборки. Адрес: https://n3xxxt.github.io

## Структура

- `site/` — всё, что публикуется
  - `index.html` — страница
  - `tokens.css` — все дизайн-токены
  - `os.css`, `apps.css` — стили оболочки и приложений
  - `js/os.js`, `js/motion.js`, `js/apps.js` — ES-модули
  - `sw.js` — service worker, кэш оболочки по версии
  - `manifest.json`, `fonts/`, `icons/`, фото и favicon
- `tests/` — e2e на puppeteer-core
- `.github/workflows/pages.yml` — тесты и публикация

## Локальный запуск

Подойдёт любой статический сервер из `site/`:

```
python3 -m http.server 8080 --directory site
```

Service worker при локальном запуске выключен (`VERSION = 'dev'`).

## Тесты

```
cd tests && npm ci && npm test
```

Chrome берётся из `CHROME_PATH`, иначе из стандартного пути установки.

## Публикация

Push в `main`: workflow прогоняет e2e и публикует `site/`, версия service worker подставляется равной SHA коммита.
