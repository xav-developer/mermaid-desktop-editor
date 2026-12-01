Сборки без Developer ID/notarization и Authenticode. macOS использует ad-hoc подпись для запуска на Apple Silicon; системные предупреждения при установке ожидаемы.

- macOS arm64: `.dmg` (ad-hoc, без notarization)
- Linux x86_64: `.AppImage` (`chmod +x`, при отсутствии FUSE — `--appimage-extract-and-run`)
- Windows x64: portable `.exe` (без Authenticode)

Проверка контрольных сумм: см. `SHA256SUMS.txt`.
