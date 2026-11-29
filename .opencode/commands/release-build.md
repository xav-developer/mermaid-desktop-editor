---
description: Сборка выбранного commit через tool release.build
---

Запусти сборку через tool `tools.release.build` в Code Mode. Аргументы пользователя: $ARGUMENTS

Синтаксис аргументов: `[commit] [macos linux windows] [--dry-run]`.
Без commit используется `HEAD`, без платформ — все три.

1. Разбери аргументы и вызови `tools.release.build(...)` в Code Mode:
   `ref` — commit/tag/branch, `platforms` — список из `macos`/`linux`/`windows`,
   `dryRun` — при наличии `--dry-run`. Не собирай shell-команду и не запускай
   `scripts/release-build.mjs` вручную.
2. Если tool недоступен, сообщи об этом и попроси выполнить `/reload`.
   Не воспроизводи алгоритм script и не изменяй его ради обхода ошибки сборки.
3. Дождись результата вызова. Не запускай вторую копию.
4. Сообщи из результата commit, версию, статус каждой платформы и пути к
   артефактам. `partial`, `failed` и ненулевой exitCode не являются успехом.
   Для `--dry-run` сообщи план: артефакты не создаются. При ошибке назови
   текст `error` и путь к `build.json`/логам.

Script владеет snapshot, версией, каталогами, сборкой, проверками, manifest и cleanup.
Commit/tag/push, публикация, запуск AppImage и создание `release/README.md` не нужны.
