# План: релизные сборки в GitHub Actions в лимитах Free

**Дата:** 2026-12-01
**Репозиторий:** `xav-developer/mermaid-desktop-editor` (`private`, план GitHub Free)
**Статус:** реализовано (workflow-файлы изменены, релиз не публиковался)
**Блокеры релиза:** [docs/26-release-blockers/README.md](../26-release-blockers/README.md)

## Цель

Убрать расход GitHub Actions artifact storage при сборке и публикации релизов, сохранив:

- private-видимость репозитория;
- сборку всех трёх платформ в GitHub Actions;
- публикацию `.dmg`, `.AppImage`, portable `.exe` и `SHA256SUMS.txt` в GitHub Releases;
- существующий ручной `sign.yml` без изменений по существу.

Основной принцип: **бинарники не проходят через `actions/upload-artifact`**. Транспортом между job'ами служит draft GitHub Release, ассеты которого не входят в квоту Actions.

## Исходное состояние

### Лимиты GitHub Free

| Ресурс | Бесплатный объём | Как расходуется |
| --- | --- | --- |
| Artifact storage | 500 МБ | `actions/upload-artifact`, общий пул с GitHub Packages |
| Cache storage | 10 ГБ на репозиторий | `actions/cache`, не входит в artifact storage |
| Compute | $12/мес (~2000 минут Linux) | macOS ×10, Windows ×1.67, Linux ×1 |
| Release assets | без общего лимита | до 1000 файлов на релиз, до 2 ГБ на файл; в квоту Actions не входят |

Логи workflow и job summary в artifact storage не входят.

### Фактическое состояние

- Репозиторий private, Actions artifacts: 0, Packages: 0, cache: 0.
- Опубликован только `v0.1.0`: `.dmg` 119 МБ, `.AppImage` 122 МБ, `.exe` 106 МБ, всего 365 МБ. Эти файлы лежат как release assets и квоту artifacts не занимают.
- Один полный набор сборки — примерно **347 МБ**.
- Прогон `v0.2.0` от 2026-11-12 (run `43225105914`) упал на шаге `Upload artifacts`:

  ```text
  Failed to CreateArtifact: Artifact storage quota has been hit.
  Unable to upload any new artifacts. Usage is recalculated every 6-12 hours.
  ```

- В `v0.2.0` все три build-job'а упали на загрузке artifacts, поэтому `checksums` и `publish` были пропущены.

### Причина исчерпания

| Workflow | Что загружает | Объём |
| --- | --- | --- |
| `ci.yml`, job `package` | все три бинарника на каждый push в `main` | ~347 МБ, retention 7 дней |
| `release.yml`, job `build` | по одному бинарнику на платформу | ~347 МБ на релиз, retention 7 дней |
| `sign.yml` | подписанные `.dmg`/`.exe` | ~240 МБ, retention по умолчанию 90 дней |

Один push в `main` вместе с релизом даёт ~694 МБ — больше 500 МБ. Даже без релиза два push в течение семи дней дают ~694 МБ. `retention-days: 1` сам по себе проблему не решает: 347 МБ всё равно остаются впритык, а параллельные прогоны снова превысят лимит.

## Границы задачи

### В scope

- Передача бинарников из build-job'ов в публикацию без Actions artifacts.
- Удаление загрузки бинарников из `ci.yml`.
- Защита `sign.yml` от 90-дневного хранения artifacts.
- Настройка retention репозитория.
- Проверка, что после релиза `actions/artifacts` остаётся пустым.
- Оценка расхода минут и сохранение запаса в $12.

### Вне scope

- Перевод репозитория в public.
- Удаление или переработка `sign.yml`, `electron-builder.signed.cjs` и signed-скриптов.
- Изменение формата артефактов (`.dmg`/`.AppImage`/`.exe` остаются).
- Переход на self-hosted runners.
- Изменение локального `/release-build` и `scripts/release-build.mjs`.
- Подпись Developer ID/Authenticode и notarization.
- Побайтовая воспроизводимость сборки.

## Решение

### Draft release как транспорт

1. `prepare` создаёт draft release для тега. Если draft уже существует (повторный запуск), он переиспользуется. Если релиз уже опубликован — job падает.
2. Каждый `build` job собирает свою платформу, проверяет checksums и упакованное приложение, затем загружает бинарник напрямую в draft через `gh release upload --clobber`.
3. `finalize` скачивает ассеты из draft, считает `SHA256SUMS.txt` по фактически загруженным байтам, проверяет сигнатуры и суммы, повторно сверяет SHA тега и публикует релиз.

Расход artifact storage: **0**. Расход release assets: ~347 МБ на релиз, без квоты.

### Почему не альтернативы

| Вариант | Почему не подходит |
| --- | --- |
| `retention-days: 1` для текущих artifacts | 347 МБ всё равно занимают 70% квоты; CI и релиз одновременно превышают 500 МБ |
| Ручное удаление artifacts после публикации | Квота считается в GB-часах и не возвращается удалением |
| `actions/cache` как транспорт | Кэш не предназначен для релизов, entry неизменяемы, возможна эвикция |
| Public-репозиторий | Снимает лимит минут, но меняет видимость; решение отложено |
| Сборка только локально | Не соответствует выбранному варианту: релизы собираются в Actions |

## Изменения по файлам

### 1. `.github/workflows/release.yml`

#### 1.1. Триггеры, права, конкурентность

Оставить триггеры `push` по тегам `v*` и `workflow_dispatch` с input `tag`. Добавить:

```yaml
permissions:
  contents: write
  actions: read

concurrency:
  group: release-${{ github.event.inputs.tag || github.ref_name }}
  cancel-in-progress: false
```

`cancel-in-progress: false` обязателен: релиз нельзя отменять на середине. Повторный запуск того же тега встанет в очередь и затем переиспользует draft.

#### 1.2. Job `prepare`

Оставить checkout с `fetch-depth: 0`, `setup-node` и `node scripts/release-preflight.mjs`. Добавить создание draft:

```yaml
- name: Создать draft release
  env:
    GH_TOKEN: ${{ github.token }}
    RELEASE_TAG: ${{ steps.preflight.outputs.tag }}
  run: |
    draft="$(gh release view "$RELEASE_TAG" --json isDraft --jq '.isDraft' 2>/dev/null || true)"
    case "$draft" in
      true)
        echo "Draft $RELEASE_TAG уже существует"
        ;;
      false)
        echo "::error::Релиз $RELEASE_TAG уже опубликован"
        exit 1
        ;;
      *)
        gh release create "$RELEASE_TAG" --draft \
          --title "Mermaid Desktop Editor $RELEASE_TAG" \
          --notes-file .github/release-notes.md
        ;;
    esac
```

Добавить `.github/release-notes.md` с текущим текстом релиза:

```markdown
Сборки без Developer ID/notarization и Authenticode. macOS использует ad-hoc подпись для запуска на Apple Silicon; системные предупреждения при установке ожидаемы.

- macOS arm64: `.dmg` (ad-hoc, без notarization)
- Linux x86_64: `.AppImage` (`chmod +x`, при отсутствии FUSE — `--appimage-extract-and-run`)
- Windows x64: portable `.exe` (без Authenticode)

Проверка контрольных сумм: см. `SHA256SUMS.txt`.
```

`timeout-minutes: 15`.

#### 1.3. Job `build`

Матрица получает шаблон файла и команду packaged smoke:

```yaml
strategy:
  fail-fast: false
  matrix:
    include:
      - os: macos-15
        script: dist:mac
        artifact: 'release/*.dmg'
        packaged: npx playwright test tests/e2e/packaged.spec.ts
      - os: ubuntu-24.04
        script: dist:linux
        artifact: 'release/*.AppImage'
        packaged: xvfb-run -a npx playwright test tests/e2e/packaged.spec.ts
      - os: windows-2025
        script: dist:win
        artifact: 'release/*.exe'
        packaged: npx playwright test tests/e2e/packaged.spec.ts
```

Добавить `timeout-minutes: 45` и `MDE_E2E_NO_SANDBOX: '1'` в `env`.

Порядок шагов после `npm ci`:

```yaml
- run: npm run ${{ matrix.script }}
  shell: bash
- run: npm run checksums
  shell: bash
- run: npm run verify:artifacts
  shell: bash
- name: Smoke-тест упакованного приложения
  run: ${{ matrix.packaged }}
  shell: bash
- name: Загрузить артефакт в draft release
  env:
    GH_TOKEN: ${{ github.token }}
    RELEASE_TAG: ${{ needs.prepare.outputs.tag }}
  run: gh release upload "$RELEASE_TAG" ${{ matrix.artifact }} --clobber
  shell: bash
```

Важно: загрузка идёт **после** всех проверок. Если smoke упал, в релиз ничего не попадает. `--clobber` делает повторный запуск идемпотентным.

Для Linux добавить установку зависимостей, как в `ci.yml`:

```yaml
- name: Install Linux dependencies
  if: matrix.os == 'ubuntu-24.04'
  run: |
    sudo apt-get update
    sudo apt-get install -y xvfb libnss3 libatk-bridge2.0-0 libgtk-3-0 libgbm1 libasound2t64
```

#### 1.4. Job `finalize` (заменяет `checksums` + `publish`)

`needs: [prepare, build]`, `runs-on: ubuntu-24.04`, `timeout-minutes: 20`.

Шаги:

1. Checkout `ref: ${{ needs.prepare.outputs.sha }}` с `fetch-depth: 0`.
2. `setup-node`.
3. Скачивание ассетов из draft:

   ```yaml
   - name: Скачать ассеты draft release
     env:
       GH_TOKEN: ${{ github.token }}
       RELEASE_TAG: ${{ needs.prepare.outputs.tag }}
     run: |
       mkdir -p release
       gh release download "$RELEASE_TAG" --dir release --clobber \
         --pattern '*.dmg' --pattern '*.AppImage' --pattern '*.exe'
   ```

4. Проверка комплекта:

   ```yaml
   - name: Проверить комплект
     run: |
       count=$(find release -maxdepth 1 -type f \
         \( -name '*.dmg' -o -name '*.AppImage' -o -name '*.exe' \) | wc -l | tr -d ' ')
       test "$count" -eq 3 || {
         echo "::error::Ожидалось 3 артефакта, найдено $count"
         exit 1
       }
   ```

5. Расчёт и проверка сумм по скачанным файлам:

   ```yaml
   - run: node scripts/checksums.mjs release
   - run: node scripts/verify-artifacts.mjs release
   ```

6. Повторная проверка тега — существующий блок из `publish`:

   ```yaml
   - name: Повторно проверить тег перед публикацией
     env:
       RELEASE_TAG: ${{ needs.prepare.outputs.tag }}
       RELEASE_SHA: ${{ needs.prepare.outputs.sha }}
     run: |
       git fetch --force --no-tags origin "refs/tags/$RELEASE_TAG:refs/tags/$RELEASE_TAG"
       resolved_sha="$(git rev-parse --verify "refs/tags/$RELEASE_TAG^{commit}")"
       if [ "$resolved_sha" != "$RELEASE_SHA" ]; then
         echo "::error::Тег релиза переместился после preflight"
         exit 1
       fi
   ```

7. Загрузка сумм и публикация:

   ```yaml
   - name: Загрузить SHA256SUMS.txt
     env:
       GH_TOKEN: ${{ github.token }}
       RELEASE_TAG: ${{ needs.prepare.outputs.tag }}
     run: gh release upload "$RELEASE_TAG" release/SHA256SUMS.txt --clobber

   - name: Опубликовать релиз
     env:
       GH_TOKEN: ${{ github.token }}
       RELEASE_TAG: ${{ needs.prepare.outputs.tag }}
     run: gh release edit "$RELEASE_TAG" --draft=false
   ```

Публикация происходит только после успешной проверки всех трёх ассетов и sums. Если `finalize` упал, draft остаётся скрытым; повторный запуск workflow перезаписывает ассеты и повторяет проверку.

#### 1.5. Полный целевой `release.yml`

> Это проект схемы до усилений, описанных в разделе 1.6. Актуальный файл — `.github/workflows/release.yml`: при copy-paste из блока ниже потеряются `--verify-tag`, различение кодов возврата `gh release view` и `MDE_PACKAGED_REQUIRED`.

```yaml
name: Release

on:
  push:
    tags:
      - 'v*'
  workflow_dispatch:
    inputs:
      tag:
        description: 'Тег релиза (например, v0.5.0)'
        required: true

permissions:
  contents: write
  actions: read

concurrency:
  group: release-${{ github.event.inputs.tag || github.ref_name }}
  cancel-in-progress: false

jobs:
  prepare:
    name: Проверка тега, версии и CI
    runs-on: ubuntu-24.04
    timeout-minutes: 15
    outputs:
      tag: ${{ steps.preflight.outputs.tag }}
      sha: ${{ steps.preflight.outputs.sha }}
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0
      - uses: actions/setup-node@v4
        with:
          node-version: 24
      - id: preflight
        env:
          GH_TOKEN: ${{ github.token }}
          RELEASE_TAG: ${{ github.event.inputs.tag || github.ref_name }}
        run: node scripts/release-preflight.mjs
      - name: Создать draft release
        env:
          GH_TOKEN: ${{ github.token }}
          RELEASE_TAG: ${{ steps.preflight.outputs.tag }}
        run: |
          draft="$(gh release view "$RELEASE_TAG" --json isDraft --jq '.isDraft' 2>/dev/null || true)"
          case "$draft" in
            true) echo "Draft $RELEASE_TAG уже существует" ;;
            false) echo "::error::Релиз $RELEASE_TAG уже опубликован"; exit 1 ;;
            *) gh release create "$RELEASE_TAG" --draft \
                 --title "Mermaid Desktop Editor $RELEASE_TAG" \
                 --notes-file .github/release-notes.md ;;
          esac

  build:
    name: Build (${{ matrix.os }})
    needs: prepare
    timeout-minutes: 45
    strategy:
      fail-fast: false
      matrix:
        include:
          - os: macos-15
            script: dist:mac
            artifact: 'release/*.dmg'
            packaged: npx playwright test tests/e2e/packaged.spec.ts
          - os: ubuntu-24.04
            script: dist:linux
            artifact: 'release/*.AppImage'
            packaged: xvfb-run -a npx playwright test tests/e2e/packaged.spec.ts
          - os: windows-2025
            script: dist:win
            artifact: 'release/*.exe'
            packaged: npx playwright test tests/e2e/packaged.spec.ts
    runs-on: ${{ matrix.os }}
    env:
      ELECTRON_CACHE: ${{ github.workspace }}/.cache/electron
      electron_config_cache: ${{ github.workspace }}/.cache/electron
      CSC_IDENTITY_AUTO_DISCOVERY: false
      MDE_E2E_NO_SANDBOX: '1'
    steps:
      - uses: actions/checkout@v4
        with:
          ref: ${{ needs.prepare.outputs.sha }}
      - uses: actions/setup-node@v4
        with:
          node-version: 24
          cache: npm
      - name: Install Linux dependencies
        if: matrix.os == 'ubuntu-24.04'
        run: |
          sudo apt-get update
          sudo apt-get install -y xvfb libnss3 libatk-bridge2.0-0 libgtk-3-0 libgbm1 libasound2t64
      - run: npm ci
      - run: npm run ${{ matrix.script }}
        shell: bash
      - run: npm run checksums
        shell: bash
      - run: npm run verify:artifacts
        shell: bash
      - name: Smoke-тест упакованного приложения
        run: ${{ matrix.packaged }}
        shell: bash
      - name: Загрузить артефакт в draft release
        env:
          GH_TOKEN: ${{ github.token }}
          RELEASE_TAG: ${{ needs.prepare.outputs.tag }}
        run: gh release upload "$RELEASE_TAG" ${{ matrix.artifact }} --clobber
        shell: bash

  finalize:
    name: Проверка и публикация релиза
    needs: [prepare, build]
    runs-on: ubuntu-24.04
    timeout-minutes: 20
    steps:
      - uses: actions/checkout@v4
        with:
          ref: ${{ needs.prepare.outputs.sha }}
          fetch-depth: 0
      - uses: actions/setup-node@v4
        with:
          node-version: 24
      - name: Скачать ассеты draft release
        env:
          GH_TOKEN: ${{ github.token }}
          RELEASE_TAG: ${{ needs.prepare.outputs.tag }}
        run: |
          mkdir -p release
          gh release download "$RELEASE_TAG" --dir release --clobber \
            --pattern '*.dmg' --pattern '*.AppImage' --pattern '*.exe'
      - name: Проверить комплект
        run: |
          count=$(find release -maxdepth 1 -type f \
            \( -name '*.dmg' -o -name '*.AppImage' -o -name '*.exe' \) | wc -l | tr -d ' ')
          test "$count" -eq 3 || {
            echo "::error::Ожидалось 3 артефакта, найдено $count"
            exit 1
          }
      - run: node scripts/checksums.mjs release
      - run: node scripts/verify-artifacts.mjs release
      - name: Повторно проверить тег перед публикацией
        env:
          RELEASE_TAG: ${{ needs.prepare.outputs.tag }}
          RELEASE_SHA: ${{ needs.prepare.outputs.sha }}
        run: |
          git fetch --force --no-tags origin "refs/tags/$RELEASE_TAG:refs/tags/$RELEASE_TAG"
          resolved_sha="$(git rev-parse --verify "refs/tags/$RELEASE_TAG^{commit}")"
          if [ "$resolved_sha" != "$RELEASE_SHA" ]; then
            echo "::error::Тег релиза переместился после preflight"
            exit 1
          fi
      - name: Загрузить SHA256SUMS.txt
        env:
          GH_TOKEN: ${{ github.token }}
          RELEASE_TAG: ${{ needs.prepare.outputs.tag }}
        run: gh release upload "$RELEASE_TAG" release/SHA256SUMS.txt --clobber
      - name: Опубликовать релиз
        env:
          GH_TOKEN: ${{ github.token }}
          RELEASE_TAG: ${{ needs.prepare.outputs.tag }}
        run: gh release edit "$RELEASE_TAG" --draft=false
```

### 1.6. Отклонения реализации от целевого YAML

Код в `.github/workflows/release.yml` отличается от блока 1.5 в четырёх местах, каждое — осознанное усиление:

- В ветке `true)` шага «Создать draft release» добавлен `gh release edit "$RELEASE_TAG" --notes-file .github/release-notes.md`: повторный запуск перечитывает текст релиза из репозитория, иначе обещание «`release-notes.md` — единственный источник текста» не выполняется.
- `gh release create` вызывается с `--verify-tag`: если тег удалён между preflight и созданием draft, релиз не будет создан с заново сгенерированным тегом.
- `gh release view` больше не подавляет все ошибки через `|| true`: код 1 трактуется как «релиза нет»; код 4 (аутентификация) и прочие ненулевые коды прерывают job с исходным кодом. Важно: у `gh` код 1 означает «failed for any reason», поэтому часть сетевых сбоев тоже даст 1 — тогда шаг дойдёт до `gh release create` и упадёт на нём с собственной ошибкой. Молчаливого успеха нет ни в одном случае.
- В `env` job'ов `build` (`release.yml`) и `package` (`ci.yml`) добавлен `MDE_PACKAGED_REQUIRED: '1'`: packaged smoke падает, если распакованное приложение не найдено, вместо тихого skip. Флаг включается значениями `1` или `true`; любое другое значение оставляет прежнее поведение со skip.

### 2. `.github/workflows/ci.yml`

#### 2.1. Убрать загрузку бинарников

Удалить шаг `Upload artifacts` из job `package`. Он загружает:

```text
release/*.dmg
release/*.AppImage
release/*.exe
release/SHA256SUMS.txt
```

`checksums` и `verify:artifacts` в job `package` оставить: они проверяют сборку локально.

#### 2.2. Отчёты Playwright

Изменить загрузку отчётов на падении:

```yaml
- name: Upload report on failure
  if: failure()
  uses: actions/upload-artifact@v4
  with:
    name: playwright-${{ matrix.os }}
    path: |
      playwright-report
      test-results
    retention-days: 1
    if-no-files-found: ignore
```

Это единственные artifacts, которые остаются в обычном цикле. Они небольшие, но 1 дня достаточно для разбора падения. GitHub не позволяет `retention-days` превышать лимит репозитория (1 day), поэтому 3 дня фактически недостижимы: значение было бы урезано с предупреждением.

#### 2.3. Job `package` на push

Сократить матрицу до Linux на push:

```yaml
matrix:
  include:
    - os: ubuntu-24.04
      script: dist:linux
      packaged: xvfb-run -a npx playwright test tests/e2e/packaged.spec.ts
```

Полная матрица macOS/Windows переносится в `release.yml` (шаг packaged smoke добавлен в `build`). Это сохраняет проверку упаковки на релизе и экономит ~20 учётных минут на каждый push. Сокращённая матрица действует и для `workflow_dispatch`: ручной запуск CI тоже проверяет только Linux, а macOS/Windows проверяются в `release.yml`.

Добавить `timeout-minutes: 30` для `package`, `filesystem`, `e2e` и `quality`.

#### 2.4. Итоговый расход минут

Оценка на один push в `main`:

| Job | ОС | Время | Коэффициент | Учётные минуты |
| --- | --- | --- | --- | --- |
| `quality` | Linux | ~2 мин | ×1 | 2 |
| `filesystem` | Linux | ~2 мин | ×1 | 2 |
| `filesystem` | Windows | ~3 мин | ×1.67 | 5 |
| `filesystem` | macOS | ~3 мин | ×10 | 30 |
| `e2e` | Linux | ~3 мин | ×1 | 3 |
| `e2e` | Windows | ~4 мин | ×1.67 | 7 |
| `e2e` | macOS | ~3 мин | ×10 | 30 |
| `package` | Linux | ~3 мин | ×1 | 3 |
| **Итого** | | | | **~82** |

При $12 это примерно 24 push в месяц. Если push чаще, следующий рычаг — запускать macOS-джобы только по `workflow_dispatch` и тегам, оставив Linux/Windows на каждый push.

Оценка релиза: `prepare` ~1, macOS build ~10 (×10 = 100), Linux build ~5, Windows build ~7 (×1.67 ≈ 12), `finalize` ~2 → **~120 учётных минут** на релиз. Это ~16 релизов в месяц, с большим запасом.

### 3. `.github/workflows/sign.yml`

Оставить workflow и signed-профиль. Добавить только retention, чтобы ручной запуск с сертификатами не оставлял 240 МБ на 90 дней:

```yaml
# job mac
- uses: actions/upload-artifact@v4
  with:
    name: signed-mac
    path: |
      release/*.dmg
      release/SHA256SUMS.txt
    if-no-files-found: error
    retention-days: 1
```

```yaml
# job win
- uses: actions/upload-artifact@v4
  with:
    name: signed-win
    path: |
      release/*.exe
      release/SHA256SUMS.txt
    if-no-files-found: error
    retention-days: 1
```

Без секретов `scripts/signing-preflight.mjs` падает до сборки, поэтому в обычном состоянии workflow не создаёт даже временных artifacts.

`electron-builder.signed.cjs`, `dist:mac:signed`, `dist:win:signed`, `signing-preflight.mjs`, `verify-mac-signing.mjs`, `verify-win-signing.ps1` и `tests/unit/signing.spec.ts` не изменяются.

### 4. Настройки репозитория

В GitHub: **Settings → Actions → General → Artifact and log retention = 1 day**.

Это страховка от случайного `upload-artifact` в будущем. Логи не входят в квоту, но артефакты входят.

Дополнительно: **Settings → Billing → Budgets and alerts** — включить email-уведомления на 90% и 100% использования Actions. Без платёжного метода превышение блокирует загрузку, а не списывает деньги.

### 5. Документация

- `README.md` не меняется: он уже описывает неподписанные сборки и не ссылается на механизм передачи artifacts.
- `docs/25-release-artifact-quota-plan/README.md` — этот план.
- Исторические документы (`docs/05`, `docs/06`, `docs/08`) не переписываются: они фиксируют прошлые состояния.
- `docs/02-specification/README.md` тоже не переписывается. Но после этой задачи два его места описывают прежнюю схему и читаются как действующие:
  - §15.5, строка job `package` — «матрица 3 ОС … upload artifacts»: теперь `package` на push собирает только Linux и ничего не загружает в artifacts;
  - §15.6 — «`softprops/action-gh-release` (или `gh release upload`)»: теперь бинарники идут в draft GitHub Release через `gh release upload`, `finalize` скачивает их, пересчитывает `SHA256SUMS.txt`, сверяет SHA тега и публикует через `gh release edit --draft=false`.

  Актуальное поведение — `.github/workflows/release.yml`, `.github/workflows/ci.yml` и разделы 1.5–1.6 этого плана. Спецификацию обновлять отдельной задачей: кроме перечисленного, в §15.5 уже есть более ранние расхождения (`macos-14` вместо `macos-15`, несуществующий job `no-network-audit`), которые к этой задаче не относятся.

## Порядок внедрения

1. Изменить `.github/workflows/release.yml`.
2. Добавить `.github/release-notes.md`.
3. Изменить `.github/workflows/ci.yml`.
4. Добавить `retention-days: 1` в `.github/workflows/sign.yml`.
5. Выставить Artifact and log retention = 1 day в настройках репозитория.
6. Проверить YAML локально.
7. **Сначала push `main`**, дождаться зелёного CI.
8. Push тега `v0.5.0` (или запустить `workflow_dispatch` с `tag: v0.5.0`).
9. Проверить релиз и отсутствие artifacts.
10. Через 6–12 часов посмотреть Billing → Usage.

### Почему сначала `main`, потом тег

`scripts/release-preflight.mjs` требует успешный прогон `ci.yml` для точного SHA релизного коммита:

```js
requireSuccessfulCi(repository, sha)
```

Если запушить только тег, CI для этого SHA не запустится: `ci.yml` слушает `push` в `main`, а не теги. Релиз упадёт с ошибкой «Для релизного commit нет прогона CI». Поэтому порядок обязателен:

1. `git push origin main` — запускает CI.
2. Дождаться `success`.
3. `git push origin v0.5.0` — запускает Release.

Тег должен указывать на коммит, в котором уже есть новые workflow-файлы. Если тег создан раньше (например, локальный `v0.5.0` на коммите до изменений), пересоздайте его на релизном коммите: GitHub Actions берёт `release.yml` из коммита тега, поэтому старый тег запустит старую схему и не найдёт `.github/release-notes.md`.

## Проверка

### Локальная проверка YAML

```bash
python3 - <<'PY'
import yaml
for path in [
    '.github/workflows/ci.yml',
    '.github/workflows/release.yml',
    '.github/workflows/sign.yml',
]:
    with open(path) as handle:
        yaml.safe_load(handle)
    print('OK', path)
PY
```

Если `PyYAML` недоступен, использовать любой доступный YAML-валидатор; главное — не запускать workflow с синтаксической ошибкой.

### Проверка после релиза

```bash
# 1. Релиз опубликован, три ассета и суммы
gh release view v0.5.0 -R xav-developer/mermaid-desktop-editor \
  --json isDraft,assets \
  --jq '{isDraft, assets: [.assets[] | {name, size}]}'

# 2. Actions artifacts пусты
gh api repos/xav-developer/mermaid-desktop-editor/actions/artifacts \
  --jq '.total_count'

# 3. Суммы скачиваются и совпадают
tmp="$(mktemp -d)"
gh release download v0.5.0 -R xav-developer/mermaid-desktop-editor \
  --dir "$tmp" --pattern 'SHA256SUMS.txt'
gh release download v0.5.0 -R xav-developer/mermaid-desktop-editor \
  --dir "$tmp" --pattern '*.dmg' --pattern '*.AppImage' --pattern '*.exe'
(cd "$tmp" && shasum -a 256 -c SHA256SUMS.txt)
```

Ожидаемо:

- `isDraft: false`;
- три ассета: `.dmg`, `.AppImage`, `.exe`;
- `SHA256SUMS.txt` содержит три строки и проверяется без ошибок;
- `total_count` равен `0`.

### Проверка повторного запуска

1. Запустить `workflow_dispatch` с тем же тегом после успешного релиза — `prepare` должен упасть с сообщением «Релиз уже опубликован».
2. Имитировать сбой: остановить один build-job. Draft остаётся скрытым, опубликованный релиз не меняется.
3. Повторить запуск — draft переиспользуется, ассеты перезаписываются, `finalize` публикует.

### Проверка квоты

Через 6–12 часов после релиза:

- Billing → Usage → `actions_storage` не растёт;
- artifacts отсутствуют во всех прогонах, кроме отчётов Playwright на падениях.

## Критерии приёмки

1. Релиз `v0.5.0` опубликован с `.dmg`, `.AppImage`, `.exe` и `SHA256SUMS.txt`.
2. `SHA256SUMS.txt` совпадает с опубликованными байтами.
3. После релиза `actions/artifacts` возвращает `0`, не считая отчёта Playwright при падении E2E (1 day) и артефактов ручного `sign.yml` (1 day) — иначе проверка даст ложный провал.
4. Ни один job в `ci.yml` и `release.yml` не загружает бинарники через `actions/upload-artifact`. Единственное исключение — ручной `sign.yml` (`signed-mac`/`signed-win`, retention 1 day).
5. `ci.yml` на push в `main` укладывается в ~82 учётных минуты.
6. `release.yml` укладывается в ~120 учётных минут на релиз.
7. `sign.yml` остаётся рабочим и хранит artifacts не более 1 дня.
8. Повторный запуск релиза не создаёт второй релиз и не публикует частичный набор.
9. При падении любой платформы draft не публикуется.

## Риски и митигации

| Риск | Митигация |
| --- | --- |
| `gh release upload` из трёх job'ов одновременно | `prepare` создаёт релиз заранее; имена файлов уникальны; GitHub API поддерживает параллельную загрузку |
| Повторный запуск после сбоя оставляет старые ассеты | `--clobber` перезаписывает; `finalize` проверяет ровно три файла |
| Релиз уже опубликован, а workflow запущен снова | `prepare` проверяет `isDraft` и падает до сборки |
| Тег перемещён после preflight | существующая повторная проверка SHA в `finalize` |
| `gh release download` не поддерживает несколько `--pattern` | используется установленный на runner `gh`; при необходимости заменить на `--pattern '*'` и фильтрацию `find` |
| Windows-глоб `release/*.exe` не раскрывается | все шаги с глобами выполняются с `shell: bash` (Git Bash), как в текущем workflow |
| Linux-only `package` на push пропускает macOS/Windows упаковку | полная матрица и packaged smoke выполняются в `release.yml` на теге |
| Draft release виден пользователям | draft виден только пользователям с правом push; для private-репозитория это владелец |
| Квота уже израсходована в текущем цикле | удаление artifacts не возвращает GB-часы; дождаться сброса цикла или добавить платёжный метод с малым бюджетом |
| `release-notes.md` расходится с фактическим содержимым релиза | файл в репозитории — единственный источник текста; изменить его можно до публикации |

## Что останется в квоте после изменений

| Источник | Объём | Retention |
| --- | --- | --- |
| Отчёты Playwright при падении E2E | единицы МБ | 1 день |
| `sign.yml` при ручном запуске с сертификатами | ~240 МБ | 1 день |
| Release-бинарники | 0 в Actions; ~347 МБ в release assets | бессрочно, вне квоты |
| Логи и job summary | не входят в квоту | по настройке репозитория |

Итог: artifact storage в обычном цикле близок к нулю, 500 МБ Free-плана остаются с большим запасом, а релизные бинарники хранятся бесплатно в GitHub Releases.
