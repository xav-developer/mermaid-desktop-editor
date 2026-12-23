# Устойчивость наблюдения и восстановления listing

Дата: 2026-11-14. Счётчик: **Repair 5/5**, последний, budget не сбрасывается.
Статус: test-only refinement symlink scenarios и self-checks выполнены:
163 focused, 448 unit, 172 source E2E / 1 optional skip, static/evidence PASS.
Production/build byte-identical Repair 4. Ожидаются независимые reviewer,
tester и goal gates; при blocker — hard stop, Repair 6 не допускается.
Выбраны native + адресный metadata sampler **250 ms, только macOS** для
FileWatcher/DirectoryExplorer, busy resilience и точный target symlink guard (§6).
Policy regressions дали red на прежнем production (docs18 §10).
Массовая замена на Chokidar polling 100/150 ms **отклонена по нагрузке**.
Этот документ фиксирует план, а не доказывает достижение goal.

## 1. Исходные требования пользователя — дословно

> Создайте документ (⌘/Ctrl+N) или откройте .mmd / .mermaid / .md (⌘/Ctrl+O). - убери md и в других местах так же

> Пустая папка - не нужно писать , просто разверни и если ничего нет то и не выводи

> Без таба и с табом , высота немного блока скачет .

> Дизайн кнопок в проводнике отличается от остальных , нужно сделать как остальные и в целом что бы не повторялось такое поведение .

> Показать целиком - давай так

Уточнение:

> md - сейчас уже скрыватся из проводника , нужно либо выводить и поддерживать , тогда упоминание оставить , либо убрать вообще .

На предложение полного удаления `.md`:

> Да

Последующие поручения:

> Попробуй найти причину падений

> сохрани план в файл md и выполни его .

## 2. Scope и исходное состояние

Пять исходных правок и [docs17](../17-ui-consistency-plan/README.md) неизменны.
Запрет **несвязанного** filesystem/watchers/document lifecycle redesign остаётся.
Новый явно одобренный corrective plan разрешает только targeted watcher options
и busy resilience для C7/C8. Это не шестая функция и не пересмотр критериев.

- HEAD: `2ec17e2215be87a7ce7ebed55d88b71cb3975840`.
- docs17 SHA-256: `72677bc95b3e06cd9f90ae8d372018891f98e9969bce67c124de24dab6739870`.
- До этой фазы сверены все 450 paths с
  `/private/var/folders/y4/mld601d52p97t206c206lk940000gn/T/opencode/ui19-before-qt3hkrqh/identity.json`:
  расхождений нет. Там же сохранены `tracked-diff.patch` и `status.txt`.
- Прежние Mermaid admission, recovery/export guards, UI и tests сохраняются.
- Единственный production implementation owner — исполнитель; backend benchmark
  выполняет отдельный scout. Повторять его работу в этой фазе не нужно.
- Запрещены новые dependencies, версия, Git mutations, commit/tag/push,
  package/release deliverables и запуск AppImage.

Прочитан [отчёт диагностики, §9](../18-ui-consistency-verification/README.md#9-причинная-диагностика-после-repair-2).
Native aged probes: 58/72 пропуска до контрольного callback против 72/72
успешных barrier controls. 32 Chokidar misses — один коррелированный round,
не 32 независимых причины. Реальные startup notifications с управляемым I/O
schedule показали три revision mismatch, закрытие healthy subscription и потерю
pending publish, после чего `busy` сохраняется. Эти данные не дают права
объяснять ими любой timeout.

Save As: 256/256 HEAD/current controls прошли; replacement использовал два
Chokidar watcher поверх одного OS handle возрастом 69–96 ms. Исторический
Save As failure по-прежнему UNKNOWN. Успешные повторы не заменяют его failed trace.
Последний независимый primary run: 370 unit, 172 source E2E / 1 optional skip;
diagnostic matrix: 40 runs, 9 failures. C7/C8 остаются BLOCKED/UNVERIFIED.

## 3. Неизменный исходный acceptance checklist

C1 Поддерживаются только .mmd/.mermaid. .md case-insensitive отвергается общей Main admission до read/registry/watch/recent во всех entrypoints (dialog/menu/drop/argv/second-instance/system/recent/session/directIPC), явный запрос получает понятную ошибку, mixedbatch продолжает допустимые файлы. Open/SaveAs/liveNew/save contracts не предлагают/не принимают Markdown; associations новых пакетов без.md; пользовательские.md не изменяются/не удаляются, включая canonical aliases.

C2 Старые recent/session не обходят запрет и не мешают остальным документам. Legacy recovery не теряет полный исходный текст/metadata, не удаляется автоматически при skip/dialogclose/restart/age/writefailure; безопасная read-side compatibility policy явно зафиксирована и протестирована без возврата Markdown в live document support. Existing Mermaid recovery ownership/ack-before-drop сохраняется.

C3 Раскрытая пустая папка (также толькоunsupportedfiles) не выводит текст/постоянный placeholder, aria-expanded/chevron/collapse правильны; loading/error/retry/progress и появление файла отwatcher работают, detail hit-area protection не нарушена.

C4 Реально воспроизведён и исправлен скачок0→1→0вкладок: при одинаковых viewport/zoom/language/settings стабильны TabBar/toolbar/workspace boundaries; сохранены newtab/reveal/keyboard/overflow и штатный toolbarwrap при измененииширины. Без таймерноймаскировки/фиксированиявсегоокна.

C5 Кнопки проводника используют существующий общий дизайн/classes/tokens с явными компактнымicon и treechevronвариантами; согласованы default/hover/pressed/focus-visible/disabled lightdark, SVG/labels/title/actions сохранены. Header/emptychoose/retry проверены; дублирующий локальныйдизайн убран; правило для новых кнопок записано и проверяется. Без universalcomponentlibrary.

C6 «Показать целиком» заменяет «Вписать» в русскойкнопке и связанныхназванияхдействия; английскийсмысл согласован; fitbehavior прежний. На узкомpreview/zoom1.5 длиннаяподпись и соседние действия остаются доступными, не перекрываются/не вытесняются недоступно.

C7 Сохранены explorer single-select/doubleclick+Enteractivate, chevron/retry isolation, focus/detailbetween-clicks, dedup/dirty/root/selectedbranch/active-independentselection/hidewidth/editorratio/cancel/shutdown. Никакого несвязанного filesystem/watchers/documentlifecycle redesign.

C8 Meaningful unit/integration/E2E targetedcasesC1-C7, реальные before/aftervisual lightdark/ruen/normal-minwindow/zoom1-1.5/narrowexplorer-preview; геометрияотделена отloading, assertionsнеослаблены/retriesнемаскируют. Выполнены focused, lint/format:check/typecheck/unit/fullE2E актуальногоsource; actualcounts/platforms/failures честноописаны. README/currentbusiness-spec-traceability/CHANGELOGUnreleased и правилоUI согласованы, ссылкиMarkdown-документации/историческиеотчёты сохранены.

C9 Scope ровно5согласованныхправок, no newdeps/UIframework/version/commit/tag/push/release/package-deliverable/AppImage launch; сохранитьpreexistingwork и docs17 дословно. Отдельный итоговыйотчёт врепозитории с decisions/tests/visualevidence/limits; независимыеcode/test/goal gates.

## 4. Дополнительный неизменный acceptance checklist

D1 Согласованный план исправлений сохранён единым Markdown-файлом в docs/19-watcher-stability-plan/README.md до production-изменений; docs17 и исходные требования пяти правок сохранены.

D2 До выбора production backend проверены polling на macOS, startup/delete/rename/re-subscribe и нагрузка на больших каталогах. Выбранное минимальное решение устраняет зависимость проверяемых сценариев от пропущенного native trigger, сохраняет queues/dedup/Save/rebind и корректный cleanup; ограничения polling и других платформ описаны без усиления гарантий.

D3 Revision-busy не уничтожает healthy подписку и pending invalidation; оба порядка notification→busy и busy→notification допускают объединённое восстановление. Повторы/concurrency ограничены, busy без новой invalidation не создаёт бесконечную цепочку. Ошибки, explicit retry, collapse/hide/root switch/cancel/dispose сохраняются.

D4 Meaningful regressions покрывают startup/delete/rename, collapse/re-expand и три invalidation→busy→recovery; policy tests отделены от реального backend. Assertions и timeouts не ослабляются ради PASS.

D5 Save As исследован со сквозной трассировкой failed сценария; исторический UNKNOWN не объявляется объяснённым по успешным повторам. Необоснованных изменений Save As lifecycle нет; недостающие evidence явно передаются goal gate.

D6 Выполнены focused/static/full unit/full source E2E, независимые code/test/goal gates; результаты и source/evidence identity сохранены. Нет новых dependencies, версии, Git mutations, package/release builds или запуска AppImage; прежние изменения сохранены.

## 5. Последовательность исполнения и точки допуска

1. **До production:** сохранить этот единый план, проверить исходный diff/identity;
   подготовить policy regressions и red evidence на неизменённом production.
2. **Независимый benchmark:** проверить Chokidar polling на macOS для document
   watchers и проводника: startup/delete/rename/re-subscribe, большие каталоги,
   нагрузка и cleanup. Получить отчёт и окончательное решение parent о backend
   и интервалах. До решения не выбирать значения и не менять production.
3. **В той же Repair 3/5:** после разрешения реализовать только выбранные options
   и согласованную busy resilience (§6), довести regressions до green.
4. **Причинная диагностика Save As:** использовать failed pipeline trace, если
   она получена независимым исследованием; не менять lifecycle без causal defect.
   Недостающую historical evidence явно передать goal gate.
5. **Verification:** focused policy/real-FS tests, затем lint/format/typecheck,
   full unit и full source E2E; реальные after visual captures нового renderer.
   Независимые code review, test verification и goal verification обязательны.

Работа идёт автономно без дополнительных пользовательских подтверждений.
Backend decision реализован; self-verification: 151 focused, 436 unit,
172 source E2E / 1 optional packaged skip, 33 новых after PNG (docs18 §10).
Независимые gates Repair 3 выявили stale processed ENOENT после подтверждённого
создания файла: последующее удаление без native callback пропускается.
В Repair 4 сохранены failed evidence и red regressions, исправлен только coherence
metadata cache: 161 focused, 446 unit, 172 source E2E / 1 optional skip, static PASS.
Неизменённый external probe стал GREEN; подробности и ограничения — docs18 §11.
Независимый full unit Repair 4: 445 PASS / 1 FAIL, natural root ожидал
`rejected` в 1000 ms. Historical schedule UNKNOWN: failed trace не печатался.
В последнем Repair 5 архитектор разрешил test-only разделение lifecycle и
controlled conversion proof (§7), без изменения production и acceptance.
После передачи parent повторяет независимые reviewer/tester и обязательный
goal gate. При недостигнутом acceptance — hard stop. BLOCKED не считается успехом.
Исполнитель не назначает независимый ACCEPTED.

## 6. Согласованный минимальный design

### 6.1. Watcher backend — разрешён после benchmark

При оценке установленного Chokidar 6 учитывать актуальные `backend: 'polling'`,
`pollingInterval`, `pollingBinaryInterval`, а не deprecated `usePolling`.
Эта массовая polling-конфигурация после измерений отклонена; окончательный
интервал адресного reconciliation **250 ms** подтверждён cost check и parent.

Полученный preproduction результат (без повторного benchmark исполнителем):
`/private/var/folders/y4/mld601d52p97t206c206lk940000gn/T/opencode/chokidar6-polling-bRvDuf/`.
Correctness — 512/512 в пределах 1 s, но для 10k files idle при 100/150 ms:
148,3% / 118,9% одного ядра и 98463 / 66347 stat/s. Без counters — 136,3% CPU,
199 MiB RSS. Для 1000 files — 28,7% CPU; 128 document watchers одного parent
делят чтения, но initial scan даёт 128128 lstat, около 3 s; churn RSS около 1 GiB.
Native idle — 0,014% CPU. Поэтому массовая замена неприемлема.
`interval`/`usePolling` — deprecated aliases; environment может переопределять
explicit options. D2 требует проверить backend, а не слепо применять polling.
Архитектор и parent утвердили **native + адресное metadata reconciliation**:
existing target-only checks для документов и directory metadata checks для
проводника, только macOS, interval 250 ms. Preproduction evidence:
`/private/var/folders/y4/mld601d52p97t206c206lk940000gn/T/opencode/pointcheck250-8BhxGK/refined/`.
Node 100/250 suppressed, Electron 45.2.1 / Node 24.22.1 250 suppressed и
Node 250 natural: каждый вариант 15/15 + 3/3 follow-up. При 250 ms:
document 499–501 ms, explorer 325–327 ms; partial writes и unlink/add 60 ms
без false missing. Idle: 1 directory/10k children 0,39% CPU/4 lstat/s,
128 documents 4%/512 stat/s, 512 directories 10,4%/2046 lstat/s
(без counters 9,76%). Stable missing: 4 stat/s без повторного read/rename scan.
Queued max=1; после drain нет I/O/publication.
Это не GUI test: Electron работал в RUN_AS_NODE. Native startup/churn cost
не исправлен: natural stable-missing/10k около 103% CPU в прежней queue.
Нельзя распространять O(targets) cost sampler на весь native pipeline.

Сохранить `depth`, `followSymlinks`, `ignoreInitial`, явные `atomic` и
`awaitWriteFinish`, очереди, резервный poll 30 s, staged writes, observation IDs
и cleanup. Не добавлять watch pool, scheduler layer или reconciliation engine.
Две существующие inline watch-конфигурации допустимы. `FileService` и Save As
без установленного causal defect не менять. Задержка после ready и увеличение
test timeout не устраняют зависимость от потерянного trigger.

#### Одобренный `FileWatcher`

Оставить native options и прежний fallback 30 s. Новый macOS-only cycle на entry
использует только адресный `nodeFs.stat(target)`; public `FileService.stat`
не менять. Добавить поля существующему `WatchEntry`, не новый service:
timer, queued/running flag, processed metadata, candidate и candidateSince.
Flag выставлять **до** `queue.run`: не более одного queued/running fast check
на entry, существующая per-document queue сохраняется.

В queue проверять closed до и после stat. Fingerprint: existence/error,
dev/ino/mode/nlink/size/mtimeMs/ctimeMs, без atime. Same processed stamp:
никакого content read и никакого `findRenamedFile` scan. Changed candidate
после стабильности не менее 150 ms для exists либо 100 ms для absence
передаётся **только** в существующий `handleChange` pipeline, с прежним quiet
смыслом awaitWriteFinish/atomic. Не создавать synthetic missing/renamed/own events.
Первый sample тоже обязан пройти candidate confirmation/reconciliation:
нельзя молча считать его уже обработанным baseline.

Запоминать processed stamp **до** `handleChange`, не после content read,
чтобы последующее изменение во время read осталось наблюдаемым. При failure —
существующая watch-error publication; повтор unchanged stamp остаётся за
native/30-s path, не каждым fast tick. Stable missing среди 10k siblings
не должен повторять полный rename scan на каждом tick.

Fast cycle нужен и staged entries; ownership success/failure/replace/close
остаётся прежним. Close очищает timer, отменяет возможность поздней publication;
queued/drain semantics проверяются до test exit через существующий cleanup.
Save As lifecycle не менять.

#### Repair 4: согласованность metadata cache

Независимый actual public-boundary probe: staged `beginWrite` отсутствующего
файла, 600 ms до write, успешный `finishWrite`, immediate delete при suppressed
native delivery. До write обработан ENOENT; после подтверждённого чтения файла
processed stamp остаётся ENOENT, поэтому fast ticks пропускают новое удаление.
Control без задержки прошёл. Это новый CHANGE_RELATED defect, не объяснение
исторического UNKNOWN Save As.

Порядок corrective implementation:

1. Сохранить исходный script/raw failed log/identity tester в `repair4/independent/`,
   прежний source manifest и FileWatcher; reviewer inline finding описать как
   handoff без выдуманного source hash или raw artifact.
2. До production fix получить red для delayed staged missing→write→delete,
   native-confirmed appearance→delete, а также `readSnapshot`/`noteFileState`.
   Проверить reverse confirmed absence и stat-error/read-success disagreement.
3. При авторитетном подтверждении existence инвалидировать только противоречащие
   cached metadata, независимо от caller и прежнего `entry.missing`. Не сбрасывать
   cache на каждом handleChange; сохранить stamp **до** read, unchanged idle,
   stable missing без повторного rename scan, queue/single-flight/cleanup.
   Не добавлять post-read stat, новый service/IPC или изменения Save As lifecycle.
4. Повторить внешний probe с теми же assertions; focused/static/full unit/full
   source E2E без дополнительных retries/timeouts. Сохранить все red/failed logs.
5. Renderer/preload/shared сверить с Repair 3. При byte identity сохранить
   прежние 99 PNG без recapture; current Main build/source связать отдельно,
   не приписывая прежние captures новой сборке.

#### Одобренный `DirectoryExplorer`

Новый macOS-only single-flight `lstat(directory target)`, без `readdir` на idle tick.
Fingerprint: existence/error/kind, dev/ino/mode/mtime/ctime. Baseline получать
**до** новой subscription и initial listing; после await заново проверять
полные generation/epoch/lease перед созданием watcher. Healthy existing
subscription не получает новый baseline на каждом read.

Metadata change вызывает существующий `changed` (revision/coalesced publish),
затем обычный listing. Missing/access/type change проходит прежнюю validation
и error cleanup. Dev/ino change помечает needsReplacement: следующий read
использует прежний remove→subscribe; немедленное закрытие потеряло бы pending notify.
Watcher error не запускает самостоятельное polling recovery failed subscription:
manual retry semantics сохраняются. Сохраняются followSymlinks=false и component
validation. Root replacement требует watcher нового inode.
Baseline await можно разместить в `readDirectory` перед синхронным subscribe,
не меняя private API без необходимости. Другие платформы не меняются;
локальные platform conditions не создают новой abstraction или IPC contract.

Дополнительно одобрен только macOS `subscribe` guard:
`ignored: (candidate, stats) => candidate === target && Boolean(stats?.isSymbolicLink())`.
Сохраняется `followSymlinks: false`; children/subtrees/прочие типы не игнорируются.
`directory()` уже запрещает target symlink; sampler замечает replacement,
обычный listing возвращает unavailable и закрывает subscription.
В FileWatcher этот guard не применяется.

Причина по отчёту архитектора: Chokidar 6 при root→symlink без sampler может
войти в self-await одного scope: reconcile.js 1253→1236→1429→1281,
tree.js 105; close ждёт lifecycle.drain в index.js 383.
Direct controls: guard=0 — 3/3 не закрылись за 1000 ms; guard=1 — 3/3
закрылись, 0 tasks, 0,26–1,12 ms. Actual DirectoryExplorer prototype:
unavailable 336 ms suppressed / 104 ms natural, dispose 0,43–0,58 ms,
explicit retry прошёл. Эти цифры переданы parent из architect session
`ses_e250215bfffeubRiOUbmz1hEQS`; отдельного raw artifact inline controls
исполнитель не получал и не объявляет его существующим.
Никаких close-timeout masks, отброшенных close promises, private patches
или dependency changes: настоящий watcher.close по-прежнему ожидается.

### 6.2. Main `DirectoryExplorer.readDirectory`

- Ввести только локальный признак revision exhaustion, не public error/type.
- После ready и трёх **завершённых** revision mismatches сохранить subscription,
  только если она healthy, ready, относится к current generation/epoch/lease
  и всё ещё является той же active subscription.
- Сохранить её pending 75-ms coalescing timer, отсчитываемый от **первого**
  события; не превращать его в trailing debounce и не синтезировать publish
  только из-за `busy`.
- После каждого `await list` проверить `sub.error` до success/revision branch:
  watch error внутри третьего listing не должен маскироваться `busy`/success.
- Budget 3 неизменен. Ready timeout 5 s, read timeout 15 s и fatal I/O/watch
  errors сохраняют cleanup; canceled reader не закрывает новый lease.

### 6.3. Renderer `explorerStore`

- `displayed()` не исключает error nodes: healthy Main subscription должна
  остаться подписанной. `dirty` остаётся source of truth для новой invalidation.
- Закрыть gap: notification во время active load получает старый promise,
  Main отвечает busy, finally удаляет reader и оставляет dirty без follow-up.
- Локальная Map хранит не более одного scheduled refresh на path с coalescing
  75 ms. При освобождении valid reader новая, ещё не потреблённая dirty
  invalidation допускает один follow-up, если нет terminal error/cancellation.
- Три имеющиеся попытки могут потреблять dirty обычным способом. Busy без
  новой dirty invalidation никогда сам по себе не запускает retry.
- Новые invalidations объединяются с pending refresh, не сдвигая deadline
  бесконечно. Explicit load отменяет дубликат и потребляет работу.
- Проверять epoch/generation/node identity/displayed/operation ID. Отменять
  pending timers, включая paths без active reader, при collapse/removeBranch/
  hide/root switch/dispose. `cancel()` отменяет только traversal, не наблюдение.
  Root остаётся подписанным даже при root collapse — прежняя политика.
- Не возобновлять законченный traversal и его running/partial/processed.
  Failed `load(): Promise<boolean>` возвращает false, даже если поздний
  background refresh восстановит дерево.
- Watch/unavailable errors не повторять только из-за старого dirty.
  Terminal notification после освобождения reader, но до deadline уже
  scheduled refresh, отменяет этот task: ошибка остаётся, late read запрещён.
  Public busy не различает I/O timeout: новая invalidation может инициировать
  чтение без нового IPC contract, busy без новой invalidation — нет.
- При бесконечном потоке настоящих новых изменений допустимы продолжающиеся
  чтения. Гарантия — bounded rate/concurrency/attempts, не конечное общее число
  чтений при бесконечных inputs. Не использовать unbounded microtask retry loop.

## 7. Проверки

Policy regressions отделить от реального backend. Controlled native event double,
promise gates и fake timers проверяют orchestration; они не доказывают OS delivery.
Существующие real-FS tests и assertions не ослаблять.

- Main: три mismatch, сохранение healthy subscription и pending publish;
  оба порядка notification→busy и busy→notification совместно со store.
- Main: ready/list timeout закрывает watcher; fatal I/O и watch error внутри
  третьего listing дают правильную ошибку, не busy/success; budget ровно 3.
- Main: старый canceled read не закрывает новую subscription/lease.
- Store: invalidation при trailing sync третьей попытки; busy без новой
  invalidation не повторяется; duplicate/old revision не запускает чтение.
- Store: continuous changes дают ограниченные попытки/частоту/concurrency,
  после прекращения burst дерево восстанавливается.
- Pending refresh: collapse/hide/root switch/removeBranch/dispose и explicit
  retry отменяют дубликаты; root-collapse и traversal-only cancel сохраняются.
  Отдельно проверить watch notification после busy и освобождения reader,
  когда pending task уже существует, но его 75-ms deadline ещё не наступил.
- Real backend после approval: startup/delete/rename/re-subscribe, collapse/
  re-expand, Save/rebind/dedup/queues/cleanup. Сохранить прежние fatal-close tests.
- Natural и suppressed-delivery real-backend cases проверяют root и expanded
  target → автоматическая invalidation → unavailable → actual close/dispose
  в прежних timeout windows. Explicit retry, новый inode, child aliases/cycles
  и canonical root сохраняются. Прохождение конкретной native conversion branch
  не является обязательным исходом этих cases.
- Отдельный controlled-native-boundary case с настоящими filesystem и Chokidar
  обязательно подтверждает post-conversion callback, raw event, exact-target
  rejection и actual close/dispose. Counterfactual с отключённым guard воспроизводит
  незавершённый close, а не только отсутствие конфигурации. Эта проверка не
  доказывает автоматическую доставку ОС.
- Новый D5 regression: настоящий Main Save As → немедленный delete, как в
  исходном test. Диагностический перехват только `fs.watch` factory подавляет
  native callback delivery, включая shared replacement handles, но не очереди,
  polling и application effects. Старый production должен дать red: missing=0
  за исходное окно `vi.waitFor` ≤1000 ms. Новый адресный cycle обязан автоматически
  вызвать существующий read/classification/publication с правильными
  doc/path/binding без duplicates после close. Нужен обычный native positive
  control и полная trace Save return → delete → delivery suppressed →
  automatic stat → queue/read → publication. Запрещены forced poll,
  manual handleChange, synthetic missing, readiness sleep и увеличенный timeout.
  Это доказательство текущей гарантии независимо от native trigger, **не**
  реконструкция historical CF timing и не historical PRE_EXISTING.
  Red на прежнем source и обычный native positive control получены в
  `saveAsNativeDelivery.spec.ts`; полный trace, snapshot старого source и
  ограничения приведены в docs18 §10. После разрешённой реализации нужен green.
- Полный обязательный набор:

```sh
npm run lint
npm run format:check
npm run typecheck
npm run test:unit
MDE_PACKAGED_EXECUTABLE=<отсутствующий-временный-executable> npm run test:e2e
```

Optional packaged skip разрешён только отсутствующим executable, без старого
release и без package build. Все failed logs сохранять; retries и timeouts
не расширять. Успешные повторы не стирают failures.

### Repair 5: явное согласование execution oracle до изменения tests

Прежнее требование conversion proof именно в natural case было overspecification,
несогласованным с D2 (независимость от native delivery). Scout single-shot controls
показали достаточные контрпримеры: отсутствие callback и callback между rename
и symlink дают `rejected=[]`, не требуя зависшего close. Они не восстанавливают
исторический failed schedule. Гипотеза «sampler первым закрыл watcher» опровергнута:
sampler публикует invalidation, а test вызывал read/cleanup только после assertion.

Изменение §7 одобрено архитектором явно, это перенос обязательного proof,
а не удаление guard assertion или ослабление C8/D4:

1. Сохранить independent/scout raw evidence, включая initial identity-checker
   harness failure и corrected result, до test edits.
2. Natural/suppressed root+branch сохраняют автоматическую invalidation до read,
   unavailable, actual close/dispose, retry/follow-up, aliases/cycles/canonical root
   и прежние 1000 ms windows. Suppressed case допускает ноль OS callbacks;
   zero delivered/raw сохраняется, positive interception proof переносится в
   controlled boundary case.
3. Controlled case захватывает callback настоящего fs.watch handle, выполняет
   real rename→symlink, затем доставляет callback на этой boundary. Ожидать
   observable backend progress, без readiness sleep/random delay, без вызовов
   private application reconciliation. Private instrumentation — только observation.
4. Guard-disabled counterfactual — только wrapper в отдельном процессе, тот же
   schedule. Должен пройти до nested queue и failed actual-close assertion за
   1000 ms; отсутствие predicate/configuration не заменяет close proof.
   Завершение зависшего diagnostic process не считается successful cleanup.
5. Trace печатать на success и failure до cleanup, сохраняя original assertion:
   mutation, capture/deliver/suppress callbacks, raw/guard, publication/read,
   close start/settle и доступные lifecycle/tasks/handles.
6. Один обязательный focused/static/full unit/full source E2E после refinement,
   без repeat-until-PASS, новых retries/timeouts. Сверить все production hashes,
   source/build и прежние 99 PNG; новых captures не требуется при byte identity.

## 8. Evidence и продолжение

- Это единственный файл execution plan; дополнительные фрагменты плана не создавать.
- Результаты фаз, actual commands/counts/platforms, decisions и limits дописывать
  в [docs18, §10–12](../18-ui-consistency-verification/README.md).
- Raw evidence: `docs/screenshots/ui-consistency/repair3/*.txt`, вне `*.log` ignore.
- До production decision не обновлять identity как будто новый build уже проверен.
- Изменение `explorerStore` изменит renderer identity: нужны настоящие новые
  after captures в отдельной папке evidence с новым source/build association.
  Все прежние 66 PNG остаются историческими, их не перезаписывать и не заявлять
  новый renderer byte-identical старому.
- D2/backend decision: **массовый polling отвергнут; native + адресное
  reconciliation 250 ms macOS и точный target symlink guard разрешены parent**.
  C7/C8/D5 не объявлять PASS без необходимых evidence и независимых gates.
- Repair 4 evidence — `docs/screenshots/ui-consistency/repair4/`. Новых captures
  нет: renderer/preload/shared source и UI build byte-identical Repair 3.
  Все 99 исторических PNG сохранены, новый Main build/source указан отдельно.
- Repair 5 evidence — `docs/screenshots/ui-consistency/repair5/`: independent
  failure, scout controls, refined tests и actual-close counterfactual.
  Все production hashes и полный source build совпали с Repair 4; новых captures нет.
