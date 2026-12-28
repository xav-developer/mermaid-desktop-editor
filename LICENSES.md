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

Mermaid использует `elkjs@0.12.2` (`lib/elk.bundled.js`). Заявленная лицензия
elkjs и ELK — `EPL-2.0 OR GPL-3.0-or-later`. Для этой поставки выбрана EPL-2.0.
Исходный код доступен на условиях Eclipse Public License 2.0:

- [elkjs 0.12.2](https://github.com/kieler/elkjs/tree/0.12.2);
- [Eclipse Layout Kernel 0.12.2](https://github.com/eclipse-elk/elk/tree/v0.12.2)
  согласно [описанию выпуска elkjs](https://github.com/kieler/elkjs/releases/tag/0.12.2);
- [Eclipse Xtext 2.36.0](https://github.com/eclipse/xtext/tree/v2.36.0)
  (`org.eclipse.xtext.xbase.lib`, включая `ExclusiveRange`).

Исходный код [EMF GWT 2.12.4](https://github.com/Axellience/emfgwt/tree/ce5fcdd6251f07325e9ccbf266723a46a8af934d)
(`emf-common`, `emf-ecore`) доступен на условиях Eclipse Public License 1.0.
Для `DataValue` и `RegEx` приведены также условия Apache Software License 1.1.

This product includes software developed by the Apache Software Foundation (http://www.apache.org/).

В `THIRD-PARTY.txt` включены `LICENSE.md` elkjs с Exhibit A, оба уведомления
Kiel University, [NOTICE.md ELK](https://github.com/eclipse-elk/elk/blob/v0.12.2/NOTICE.md)
и тексты для встроенных компонентов. Общий [перечень зависимостей ELK](https://github.com/eclipse-elk/elk/blob/v0.12.2/DEPENDENCIES)
не описывает состав JavaScript-сборки. Для неё сверены [build.gradle](https://github.com/kieler/elkjs/blob/0.12.2/build.gradle),
[package-lock.json](https://github.com/kieler/elkjs/blob/0.12.2/package-lock.json) и код в `elk.bundled.js`:

- [GWT 2.13.0](https://github.com/gwtproject/gwt/tree/2.13.0), включая данные Unicode CLDR,
  и [Guava](https://github.com/google/guava/tree/v33.3.0) — Apache-2.0 для кода.
  В `build.gradle` запрошена Guava `31.1-jre`, но в ней нет `Iterators/SingletonIterator`
  из worker. Версия `33.3.0-jre` определена по [BOM Xtext 2.36.0](https://repo.maven.apache.org/maven2/org/eclipse/xtext/xtext-dev-bom/2.36.0/xtext-dev-bom-2.36.0.pom)
  и признакам в коде, а не по отчёту Gradle о разрешённых зависимостях.
- `web-worker@1.4.1` (Google LLC, Apache-2.0), `browser-pack@6.1.0`,
  `umd@3.0.3` и `@babel/helpers@7.29.7` (MIT).

## Проверка из исходников

После `npm run build` команда `npm run licenses` повторно формирует
`out/THIRD-PARTY.txt` по спискам модулей main, preload и renderer.
При упаковке `electron-builder` формирует этот файл заново и проверяет
ресурсы целевого дистрибутива до подписи. При обновлении Mermaid, её parser,
RoughJS или elkjs нужно сверить встроенные компоненты и тексты
`scripts/licenses/embedded.txt` с новыми исходниками.
