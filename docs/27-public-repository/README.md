# 27. Перевод репозитория в public и выпуск v0.5.0

**Дата:** 2026-12-02
**Статус:** план, к выполнению не приступали
**Переопределяет:** docs/06-publication-plan/README.md полностью; docs/25-release-artifact-quota-plan/README.md в части «Перевод репозитория в public — вне scope»; docs/26-release-blockers/actions-quota.md в части «блокер №2 действует».

Тема: сделать репозиторий публичным и выпустить `v0.5.0` штатной схемой. Публичность снимает лимит минут Actions и даёт бесплатные runner'ы, но не закрывает блокер №1 (Windows E2E teardown). Сам план и порядок работ — в `plan.md`; здесь только точка входа по теме.

## Документы

- [plan.md](plan.md) — полный план: аудит, правки, настройки GitHub, переключение видимости, CI и релиз.
- [docs/28-pre-publication-audit/README.md](../28-pre-publication-audit/README.md) — результаты аудита этапа 1 и состав правок этапа 2.
- [docs/26-release-blockers/README.md](../26-release-blockers/README.md) — актуальные блокеры релиза.
- [docs/25-release-artifact-quota-plan/README.md](../25-release-artifact-quota-plan/README.md) — релизная схема в лимитах Free.
- [docs/README.md](../README.md) — правила ведения `docs/`.
