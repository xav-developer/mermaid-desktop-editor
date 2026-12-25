export type Language = 'ru' | 'en'

// Пары задают один закрытый набор ключей для обоих языков.
export const messages = {
  explorer: ['Проводник', 'Explorer'],
  openFolder: ['Открыть папку…', 'Open folder…'],
  expandBranch: ['Развернуть ветку', 'Expand branch'],
  collapseBranch: ['Свернуть ветку', 'Collapse branch'],
  expandFolder: ['Развернуть папку', 'Expand folder'],
  collapseFolder: ['Свернуть папку', 'Collapse folder'],
  explorerLoading: ['Загрузка каталогов: {count}', 'Loading directories: {count}'],
  explorerPartial: [
    'Обход остановлен или завершён с ошибками; повторите загрузку.',
    'Traversal stopped or completed with errors; retry loading.'
  ],
  explorerUnavailable: [
    'Папка недоступна. Повторите загрузку или выберите другую папку.',
    'Folder unavailable. Retry or choose another folder.'
  ],
  explorerClassificationTimeout: [
    'Не удалось определить тип пути: время ожидания истекло.',
    'Could not determine the path type: timed out.'
  ],
  explorerWatch: ['Наблюдение недоступно. Повторите загрузку.', 'Watching unavailable. Retry loading.'],
  explorerLimit: [
    'Достигнут предел ресурсов. Сверните другие ветки и повторите загрузку.',
    'Resource limit reached. Collapse other branches and retry.'
  ],
  explorerBusy: [
    'Каталог меняется слишком быстро. Повторите загрузку.',
    'Directory is changing too quickly. Retry loading.'
  ],
  explorerRetry: ['Повторить загрузку', 'Retry loading'],
  explorerRemove: ['Убрать папку из проводника', 'Remove folder from explorer'],
  explorerLink: ['Ссылка на каталог: обход отключён', 'Directory link: traversal disabled'],
  explorerResize: ['Ширина проводника', 'Explorer width'],
  explorerActive: ['Активный документ', 'Active document'],
  renderHostUnavailable: [
    'Процесс рендеринга недоступен. Повторите попытку.',
    'Render process is unavailable. Please retry.'
  ],
  renderQueueFull: ['Очередь рендеринга заполнена.', 'Render queue is full.'],
  renderResultTooLarge: ['Результат рендеринга превышает ограничения.', 'Render result exceeds limits.'],
  bulkCanceled: [
    'Остановлено пользователем. Остальные документы не затронуты.',
    'Canceled by user. Remaining documents were not touched.'
  ],
  bulkConflict: ['Остановлено из-за конфликта версии на диске.', 'Stopped due to a disk version conflict.'],
  bulkError: ['Остановлено из-за ошибки операции.', 'Stopped due to an operation error.'],
  bulkNewerSaved: [
    'Последний снимок записан, но появились новые правки: они остаются несохранёнными. Следующие документы не обработаны.',
    'The last snapshot was saved, but newer edits remain unsaved. Remaining documents were not processed.'
  ],
  clipboardFailed: ['Не удалось записать clipboard.', 'Could not write to clipboard.'],
  copiedDiagram: ['Диаграмма скопирована', 'Diagram copied'],
  copySvg: ['Копировать SVG', 'Copy SVG'],
  settings: ['Настройки', 'Settings'],
  settingsMigrationFailed: [
    'Не удалось удалить legacy source из settings.json. Исходный файл сохранён; проверьте права доступа и журнал приложения.',
    'Could not remove legacy source from settings.json. The original file was preserved; check access permissions and the application log.'
  ],
  fontSize: ['Размер шрифта', 'Font size'],
  lineWrap: ['Перенос строк', 'Line wrapping'],
  indentSize: ['Размер отступа', 'Indent size'],
  systemTheme: ['Системная', 'System'],
  lightTheme: ['Светлая', 'Light'],
  darkTheme: ['Тёмная', 'Dark'],
  gallery: ['Примеры', 'Examples'],
  gallerySearch: ['Поиск по названию или синтаксису Mermaid', 'Search by name or Mermaid syntax'],
  galleryCategory: ['Категория', 'Category'],
  galleryAll: ['Все категории', 'All categories'],
  galleryProcesses: ['Процессы', 'Processes'],
  galleryDevelopment: ['Разработка', 'Development'],
  galleryPlanning: ['Планирование', 'Planning'],
  galleryData: ['Данные', 'Data'],
  galleryAnalysis: ['Анализ', 'Analysis'],
  gallerySyntax: ['Синтаксис', 'Syntax'],
  galleryUtility: ['Служебные', 'Utilities'],
  galleryEmpty: ['Примеры не найдены', 'No matching examples'],
  galleryReset: ['Сбросить фильтры', 'Reset filters'],
  gallerySelect: ['Выбор', 'Select'],
  galleryCode: ['Код Mermaid', 'Mermaid code'],
  galleryRetry: ['Повторить', 'Retry'],
  galleryFailed: ['Не удалось показать диаграмму.', 'Could not display the diagram.'],
  galleryEnter: ['Открыть', 'Open'],
  galleryOpen: ['Открыть в новой вкладке', 'Open in new tab'],
  galleryOpening: ['Открываем…', 'Opening…'],
  galleryOpenFailed: [
    'Не удалось создать вкладку. Повторите попытку.',
    'Could not create a tab. Please retry.'
  ],
  saveAll: ['Сохранить всё', 'Save all'],
  closeOthers: ['Закрыть остальные', 'Close others'],
  closeSaved: ['Закрыть сохранённые', 'Close saved'],
  bulkResult: ['Обработано {done} из {total}. {reason}', 'Processed {done} of {total}. {reason}'],
  bulkChanged: [
    'Остановлено: документ изменился или недоступен.',
    'Stopped: a document changed or is unavailable.'
  ],
  bulkStopped: [
    'Остановлено: отмена, конфликт или ошибка. Остальные документы не затронуты.',
    'Stopped: cancellation, conflict or error. Remaining documents were not touched.'
  ],
  codePane: ['Код', 'Code'],
  paneControls: ['Области документа', 'Document panes'],
  closeFailed: [
    'Не удалось закрыть документы. Вкладки остаются доступны; повторите попытку.',
    'Could not close documents. Remaining tabs are available; please retry.'
  ],
  overwrite: ['Перезаписать', 'Overwrite'],
  overwriteVersion: [
    'Перезаписать показанную версию файла «{path}»?\nmtime: {mtime}\nSHA-256: {hash}',
    'Overwrite the displayed file version “{path}”?\nmtime: {mtime}\nSHA-256: {hash}'
  ],
  file: ['Файл', 'File'],
  new: ['Новый', 'New'],
  newDocument: ['Новый документ', 'New document'],
  open: ['Открыть…', 'Open…'],
  recent: ['Открыть недавние', 'Open recent'],
  clearRecent: ['Очистить список', 'Clear list'],
  noRecent: ['Нет недавних файлов', 'No recent files'],
  save: ['Сохранить', 'Save'],
  saveAs: ['Сохранить как…', 'Save as…'],
  closeTab: ['Закрыть вкладку', 'Close tab'],
  quit: ['Выход', 'Quit'],
  edit: ['Правка', 'Edit'],
  undo: ['Отменить', 'Undo'],
  redo: ['Повторить', 'Redo'],
  cut: ['Вырезать', 'Cut'],
  copy: ['Копировать', 'Copy'],
  paste: ['Вставить', 'Paste'],
  selectAll: ['Выделить всё', 'Select all'],
  find: ['Найти', 'Find'],
  replace: ['Найти и заменить', 'Find and replace'],
  view: ['Вид', 'View'],
  zoomIn: ['Увеличить', 'Zoom in'],
  zoomOut: ['Уменьшить', 'Zoom out'],
  zoomReset: ['Сбросить масштаб', 'Reset zoom'],
  fit: ['Показать целиком', 'Fit'],
  fitScreen: ['Показать целиком', 'Fit to screen'],
  theme: ['Переключить тему', 'Toggle theme'],
  showEditor: ['Показать редактор', 'Show editor'],
  showPreview: ['Показать предпросмотр', 'Show preview'],
  reload: ['Перезагрузить', 'Reload'],
  devtools: ['Инструменты разработчика', 'Developer tools'],
  help: ['Справка', 'Help'],
  shortcuts: ['Горячие клавиши', 'Keyboard shortcuts'],
  about: ['О программе', 'About'],
  services: ['Службы', 'Services'],
  hide: ['Скрыть', 'Hide'],
  hideOthers: ['Скрыть остальные', 'Hide others'],
  showAll: ['Показать все', 'Show all'],
  language: ['Язык', 'Language'],
  close: ['Закрыть', 'Close'],
  closeName: ['Закрыть {name}', 'Close {name}'],
  cancel: ['Отмена', 'Cancel'],
  continue: ['Продолжить', 'Continue'],
  confirmation: ['Подтверждение', 'Confirmation'],
  ok: ['ОК', 'OK'],
  unsaved: ['Несохранённые изменения', 'Unsaved changes'],
  dontSave: ['Не сохранять', 'Do not save'],
  saveChanges: ['Сохранить изменения в «{name}»?', 'Save changes to “{name}”?'],
  loseChanges: ['Если не сохранить, изменения будут потеряны.', 'Unsaved changes will be lost.'],
  noPath: [
    'У документа ещё нет файла: потребуется выбрать место сохранения.',
    'This document has no file yet. Choose where to save it.'
  ],
  discardChanges: ['Удалить несохранённые изменения «{name}»?', 'Discard unsaved changes to “{name}”?'],
  irreversible: ['Это действие нельзя отменить.', 'This action cannot be undone.'],
  openTitle: ['Открыть Mermaid', 'Open Mermaid'],
  saveTitle: ['Сохранить диаграмму', 'Save diagram'],
  allFiles: ['Все файлы', 'All files'],
  openFailed: ['Не удалось открыть файл', 'Could not open file'],
  formatMismatch: [
    'Поддерживаются только .mmd и .mermaid. Выберите одно из этих расширений.',
    'Only .mmd and .mermaid are supported. Choose one of these extensions.'
  ],
  targetBusy: [
    'Этот файл уже открыт в другой вкладке. Закройте её или выберите другое имя.',
    'This file is already open in another tab. Close it or choose another name.'
  ],
  wait: ['Подождать', 'Wait'],
  closeWithoutSave: ['Закрыть без сохранения', 'Close without saving'],
  unresponsive: ['Приложение не отвечает', 'Application is not responding'],
  rendererCrashedAgain: [
    'За последние пять минут в окне редактора произошло несколько сбоев.',
    'The editor window has crashed again within five minutes.'
  ],
  rendererRecoveryDetail: [
    'После перезапуска можно восстановить сохранённые снимки. Последние изменения могут в них отсутствовать.',
    'You can restore saved snapshots after restarting. They may not include your latest changes.'
  ],
  restartWindow: ['Перезапустить окно', 'Restart window'],
  openLogAndRestart: ['Открыть лог и перезапустить окно', 'Open log and restart window'],
  noCloseReply: [
    'Редактор не ответил на запрос сохранения.',
    'The editor did not respond to the save request.'
  ],
  recoveryWarning: [
    'Последние изменения могут отсутствовать в recovery. Закрыть приложение без сохранения?',
    'Recovery may not contain the latest changes. Close without saving?'
  ],
  untitled: ['Без имени', 'Untitled'],
  diskCopyName: ['{name} (с диска)', '{name} (disk copy)'],
  saved: ['Сохранено', 'Saved'],
  recentCleared: ['Список недавних файлов очищен', 'Recent files cleared'],
  recentClearFailed: ['Не удалось очистить список недавних файлов', 'Could not clear recent files'],
  exportDisabled: [
    'Экспорт недоступен: исправьте ошибку в диаграмме',
    'Export unavailable: fix the diagram error'
  ],
  exported: ['{format} сохранён: {path}', '{format} saved: {path}'],
  watchFailed: ['Не удалось отслеживать изменения файла', 'Could not watch file changes'],
  sessionMissing: [
    'Не удалось открыть файл из прошлой сессии: {path}',
    'Could not open a file from the previous session: {path}'
  ],
  status: ['Статус', 'Status'],
  recoveryOversize: [
    'Размер recovery превышает 5 MiB UTF-8. Последняя копия сохранена; сохраните файл вручную.',
    'Recovery exceeds 5 MiB UTF-8. The last copy is retained; save the file manually.'
  ],
  recoveryWriteFailed: [
    'Не удалось записать recovery. Сохраните файл вручную; последняя копия не удалена.',
    'Could not write recovery. Save manually; the last copy was not deleted.'
  ],
  recoveryDropFailed: ['Не удалось удалить recovery.', 'Could not delete recovery.'],
  recoveryCorrupt: ['Резервная копия повреждена', 'Recovery copy is damaged'],
  recoveryUnsupported: [
    'Формат больше не поддерживается. Полный исходный текст сохранён в поле content JSON-файла по указанному пути. Копия не удаляется автоматически.',
    'This format is no longer supported. The complete original text is preserved in the JSON content field at the path below. This copy is not deleted automatically.'
  ],
  restored: ['Документ восстановлен', 'Document restored'],
  recoveryTitle: ['Восстановление несохранённых документов', 'Recover unsaved documents'],
  recoveryIntro: [
    'После предыдущего запуска остались несохранённые изменения. Восстановите их или удалите резервные копии.',
    'Unsaved changes remain from the previous session. Restore them or delete the recovery copies.'
  ],
  restore: ['Восстановить', 'Restore'],
  delete: ['Удалить', 'Delete'],
  withoutFile: ['без файла', 'no file'],
  conflictTitle: ['Файл изменён на диске', 'File changed on disk'],
  conflictIntro: [
    'Файл «{name}» изменён внешней программой. Выберите итоговую версию.',
    'File “{name}” was changed externally. Choose the resulting version.'
  ],
  conflictStale: [
    'Версии изменились. Закройте сравнение и откройте его снова.',
    'Versions changed. Close and reopen the comparison.'
  ],
  localVersion: ['Локальная версия', 'Local version'],
  diskVersion: ['Версия с диска', 'Disk version'],
  commonLines: [
    'Общие строки: {before} до изменений, {after} после изменений.',
    'Common lines: {before} before, {after} after the changes.'
  ],
  diffLimited: [
    'Показан ограниченный фрагмент. Полную дисковую копию можно открыть отдельно.',
    'Only a bounded excerpt is shown. Open the full disk copy separately.'
  ],
  conflictChoice: [
    'Выберите, что сделать. Локальный текст не удаляется без подтверждения.',
    'Choose an action. Local text is not removed without confirmation.'
  ],
  openCopy: ['Открыть дисковую копию в новой вкладке', 'Open disk copy in a new tab'],
  openCopyHint: [
    'Локальные правки останутся, версия с диска откроется рядом.',
    'Local edits remain; the disk version opens alongside them.'
  ],
  keep: ['Оставить мою версию', 'Keep my version'],
  keepHint: [
    'Следующее сохранение проверит показанную версию диска перед перезаписью.',
    'The next save checks the displayed disk version before overwriting.'
  ],
  reloadDisk: ['Перезагрузить с диска', 'Reload from disk'],
  reloadHint: [
    'Локальные правки заменяются только после успешной записи recovery.',
    'Local edits are replaced only after recovery is successfully written.'
  ],
  diskLoaded: ['Загружена версия с диска', 'Disk version loaded'],
  diskOpened: ['Версия с диска открыта в новой вкладке', 'Disk version opened in a new tab'],
  chooseMoved: ['Указать перемещённый файл…', 'Locate moved file…'],
  rebindFailed: [
    'Не удалось связать документ с выбранным файлом. Проверьте формат и открытые вкладки.',
    'Could not link the selected file. Check its format and open tabs.'
  ],
  editor: ['Редактор Mermaid', 'Mermaid editor'],
  editorPlaceholder: ['Введите Mermaid-код…', 'Enter Mermaid code…'],
  noDocuments: ['Нет открытых документов', 'No open documents'],
  createOrOpen: [
    'Создайте документ (⌘/Ctrl+N) или откройте .mmd / .mermaid (⌘/Ctrl+O).',
    'Create a document (⌘/Ctrl+N) or open .mmd / .mermaid (⌘/Ctrl+O).'
  ],
  openDocuments: ['Открытые документы', 'Open documents'],
  splitter: ['Изменить ширину панелей', 'Resize panes'],
  preview: ['Предпросмотр', 'Preview'],
  openOrCreate: ['Откройте или создайте документ.', 'Open or create a document.'],
  emptyDiagram: ['Пустая диаграмма', 'Empty diagram'],
  startTyping: ['Начните вводить Mermaid-код в редакторе.', 'Start typing Mermaid code in the editor.'],
  diagramError: ['Ошибка в диаграмме', 'Diagram error'],
  fixSyntax: [
    'Исправьте синтаксис — предпросмотр появится автоматически.',
    'Fix the syntax to restore the preview.'
  ],
  renderTimeout: [
    'Рендеринг занимает слишком много времени. Попробуйте упростить диаграмму.',
    'Rendering is taking too long. Try simplifying the diagram.'
  ],
  simplify: ['Упростите диаграмму или нажмите «Показать целиком».', 'Simplify the diagram or choose Fit.'],
  rendering: ['Рендеринг…', 'Rendering…'],
  pleaseWait: ['Подождите немного.', 'Please wait.'],
  diagram: ['Диаграмма', 'Diagram'],
  sharedCanvas: ['Общий холст', 'Shared canvas'],
  previewStale: ['Предпросмотр устарел', 'Preview is outdated'],
  goToLine: ['Перейти к строке {line}', 'Go to line {line}'],
  line: ['Строка {line}', 'Line {line}'],
  dismiss: ['Скрыть сообщение', 'Dismiss message'],
  ready: ['Готово', 'Ready'],
  error: ['Ошибка', 'Error'],
  timeout: ['Таймаут', 'Timeout'],
  ms: ['{ms} мс', '{ms} ms'],
  saving: ['Сохранение…', 'Saving…'],
  saveError: ['Ошибка сохранения', 'Save error'],
  fileDeleted: ['Файл удалён', 'File deleted'],
  fileUnavailable: ['Файл недоступен', 'File unavailable'],
  externalChange: ['Изменён на диске', 'Changed on disk'],
  noDocument: ['Нет документа', 'No document'],
  notSaved: ['Не сохранено', 'Not saved'],
  export: ['Экспорт…', 'Export…'],
  exportSvg: ['Экспорт в SVG', 'Export SVG'],
  exportHint: ['Экспорт SVG', 'Export SVG'],
  exportAction: ['Экспортировать', 'Export'],
  defaultName: ['Имя файла по умолчанию: {name}', 'Default filename: {name}'],
  aboutIntro: [
    'Автономный редактор Mermaid-диаграмм. Работает без сети, аккаунта и установленного Node.js.',
    'Offline Mermaid diagram editor. No network, account or installed Node.js required.'
  ],
  appVersion: ['Версия приложения', 'Application version'],
  embeddedNode: ['Node.js (встроенный)', 'Node.js (embedded)'],
  platform: ['Платформа', 'Platform'],
  applicationLicense: ['Лицензия приложения', 'Application license'],
  licenses: [
    'Лицензии сторонних компонентов: см. файл LICENSES.md в поставке.',
    'Third-party licenses: see LICENSES.md in the distribution.'
  ],
  parseDiagram: ['Не удалось разобрать диаграмму', 'Could not parse diagram'],
  svgLarge: ['SVG слишком большой', 'SVG is too large'],
  svgEntity: ['SVG содержит ENTITY', 'SVG contains ENTITY'],
  parseSvg: ['Не удалось разобрать SVG', 'Could not parse SVG'],
  svgRoot: ['SVG не содержит корневого элемента', 'SVG has no root element'],
  emptySvg: ['Пустой SVG', 'Empty SVG'],
  captureFailed: ['Не удалось получить изображение диаграммы', 'Could not capture the diagram'],
  OPEN_NOT_FOUND: ['Файл не найден.', 'File not found.'],
  OPEN_IS_DIRECTORY: ['Это каталог, а не файл.', 'This is a directory, not a file.'],
  OPEN_UNSUPPORTED_EXT: [
    'Поддерживаются только файлы .mmd и .mermaid.',
    'Only .mmd and .mermaid files are supported.'
  ],
  OPEN_TOO_LARGE: [
    'Файл больше 10 MiB — редактирование не поддерживается.',
    'Files larger than 10 MiB are not supported.'
  ],
  OPEN_BINARY: [
    'Файл выглядит бинарным и не может быть открыт как Mermaid-код.',
    'This appears to be a binary file, not Mermaid source.'
  ],
  OPEN_NOT_UTF8: ['Файл не в UTF-8. Пересохраните его в UTF-8.', 'The file is not UTF-8. Save it as UTF-8.'],
  OPEN_UTF16: ['Файл в UTF-16. Пересохраните его в UTF-8.', 'The file is UTF-16. Save it as UTF-8.'],
  OPEN_READ_FAILED: ['Не удалось прочитать файл.', 'Could not read file.'],
  OPEN_UNSTABLE: [
    'Файл изменяется во время чтения. Повторите попытку.',
    'The file is changing while being read. Please try again.'
  ],
  SAVE_EACCES: ['Нет прав на запись. Используйте «Сохранить как…».', 'No write permission. Use Save as.'],
  SAVE_ENOSPC: [
    'На диске недостаточно места. Правки остаются в редакторе; проверьте статус recovery.',
    'Not enough disk space. Edits remain in the editor; check recovery status.'
  ],
  SAVE_EROFS: ['Файловая система доступна только для чтения.', 'The filesystem is read-only.'],
  SAVE_ENOENT: [
    'Каталог для сохранения больше не существует.',
    'The destination directory no longer exists.'
  ],
  SAVE_EISDIR: ['По этому пути находится каталог.', 'The path is a directory.'],
  SAVE_CONFLICT: ['Файл был изменён на диске после открытия.', 'The file changed on disk after opening.'],
  SAVE_TOO_LARGE: ['Содержимое слишком велико для сохранения.', 'Content is too large to save.'],
  SAVE_UNKNOWN: ['Не удалось сохранить файл.', 'Could not save file.'],
  DIALOG_UNKNOWN: ['Не удалось выполнить операцию.', 'Could not perform operation.'],
  EXPORT_NO_RENDER: [
    'Экспорт недоступен: в диаграмме ошибка.',
    'Export unavailable: diagram contains an error.'
  ],
  EXPORT_EXTERNAL: [
    'Диаграмма содержит внешний ресурс; экспорт без сети невозможен.',
    'Diagram contains an external resource; offline export is not possible.'
  ],
  EXPORT_BAD_SVG: ['Не удалось подготовить SVG к экспорту.', 'Could not prepare SVG for export.'],
  EXPORT_WRITE_FAILED: ['Не удалось записать файл экспорта.', 'Could not write export file.'],
  RECOVERY_FAILED: ['Не удалось сохранить резервную копию.', 'Could not save recovery copy.'],
  INVALID_REQUEST: ['Некорректный запрос.', 'Invalid request.'],
  UNKNOWN: ['Неизвестная ошибка.', 'Unknown error.']
} as const satisfies Record<string, readonly [string, string]>

export type MessageKey = keyof typeof messages
let language: Language = 'ru'
export function setLanguage(value: Language): void {
  language = value
}
export function getLanguage(): Language {
  return language
}
export function t(key: MessageKey, params: Record<string, string | number> = {}, locale = language): string {
  const text = messages[key][locale === 'ru' ? 0 : 1]
  return text.replace(/\{(\w+)\}/g, (match, name: string) => String(params[name] ?? match))
}
