# Лицензии в поставке Mermaid Desktop Editor

В каталоге ресурсов приложения (`Contents/Resources` на macOS, `resources` на
Linux и Windows) доступны без подключения к сети:

- `LICENSE` — лицензия MIT самого редактора.
- `THIRD-PARTY.txt` — перечень модулей из собранных chunks, их версии, лицензии,
  исходные copyright и уведомления. Отдельно приведены дополнительные тексты для
  кода, встроенного в опубликованные пакеты, и вспомогательного кода сборки.
- `LICENSE.electron.txt` — лицензия Electron.
- `LICENSES.chromium.html` — исходный файл из дистрибутива Electron. См. разделы
  `The Chromium Project` и `Node.js`, включая лицензии сторонних компонентов Node.js.

## Eclipse Layout Kernel

Mermaid использует `elkjs@0.9.3` (`lib/elk.bundled.js`). Исходный код доступен
под Eclipse Public License 2.0. Скачать исходники можно по ссылкам:

- [elkjs 0.9.3](https://github.com/kieler/elkjs/tree/0.9.3);
- [Eclipse Layout Kernel 0.9.1](https://github.com/eclipse-elk/elk/tree/v0.9.1)
  с [изменением №955](https://github.com/eclipse-elk/elk/pull/955), указанным
  в [описании выпуска elkjs](https://github.com/kieler/elkjs/releases/tag/0.9.3).

Текст EPL-2.0, уведомления Kiel University и `NOTICE.md` проекта ELK приведены
в `THIRD-PARTY.txt`. В `elk.bundled.js` также встроен `web-worker` (Google LLC,
Apache-2.0); уведомление и текст Apache License 2.0 включены в тот же файл.

## Проверка из исходников

После `npm run build` команда `npm run licenses` повторно формирует
`out/THIRD-PARTY.txt` по спискам модулей main, preload и renderer.
При упаковке `electron-builder` формирует этот файл заново и проверяет
ресурсы целевого дистрибутива до подписи. При обновлении Mermaid, её parser,
RoughJS или elkjs нужно сверить встроенные компоненты и тексты
`scripts/licenses/embedded.txt` с новыми исходниками.
