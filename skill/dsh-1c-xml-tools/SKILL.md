---
name: dsh-1c-xml-tools
description: Инструменты разработки 1С:Предприятие 8.3 — 73 операции над XML-исходниками (объекты метаданных, управляемые формы, схемы компоновки данных, макеты MXL, роли и RLS, пакеты XDTO, подсистемы и командный интерфейс, расширения, корневая конфигурация, внешние обработки и отчёты, справка, макеты), а также операции с информационной базой (создание, выгрузка и загрузка CF/DT/XML, обновление, хранилище конфигурации, расширения в базе, запуск) и веб-публикация через Apache. Применяй, когда задачу нужно ИЗМЕНИТЬ в файлах выгрузки или в базе, а не только прочитать.
whenToUse: Нужно создать или изменить объект метаданных, собрать управляемую форму или макет, поправить СКД отчёта, настроить права роли, разобрать пакет XDTO, завести подсистему, доработать расширение, собрать или разобрать внешнюю обработку, выгрузить или загрузить конфигурацию, обновить конфигурацию базы, поработать с хранилищем, опубликовать базу на веб-сервере или разобрать существующий XML в читаемый вид.
---

# Инструменты 1С

**73 инструмента** для разработки на 1С:Предприятие 8.3. Реализация — PowerShell-скрипты из
[cc-1c-skills](https://github.com/Nikolay-Shirokov/cc-1c-skills) (ревизия `abc5c3dc`, MIT),
вендоренные без изменений.

**Python не требуется** — рантайм PowerShell выбирается автоматически (`pwsh` → `powershell.exe`).

## Что нужно для какой группы

| Группа | Инструментов | Требуется |
|---|---|---|
| `meta_*`, `form_*`, `skd_*`, `mxl_*`, `role_*`, `xdto_*`, `subsystem_*`, `cf_*`, `cfe_*`, `interface_*`, `template_*`, `help_*`, `support_edit` | 54 | **только PowerShell** |
| `epf_init`, `erf_init`, `epf_validate` | 3 | **только PowerShell** |
| `db_*` (13), `epf_build`, `epf_dump`, `web_publish` | 16 | **платформа 1С** + реквизиты базы |
| `web_info`, `web_stop`, `web_unpublish` | 3 | Apache |
| `v8_xsd_fetch` | 1 | сеть |

Начни с первой группы: она работает без установленной 1С.

## Полный список

### Объекты метаданных
`meta_compile` · `meta_edit` · `meta_remove` · `meta_validate` · `meta_info` · `meta_decompile`

### Управляемые формы
`form_compile` · `form_edit` · `form_add` · `form_remove` · `form_validate` · `form_info` · `form_decompile`

### Схемы компоновки данных
`skd_compile` · `skd_edit` · `skd_validate` · `skd_info` · `skd_decompile`

### Макеты табличных документов
`mxl_compile` · `mxl_decompile` · `mxl_info` · `mxl_validate`

### Роли и права
`role_compile` · `role_edit` · `role_info` · `role_validate`

### Пакеты XDTO
`xdto_compile` · `xdto_decompile` · `xdto_edit` · `xdto_info` · `xdto_validate`

### Подсистемы и командный интерфейс
`subsystem_compile` · `subsystem_edit` · `subsystem_info` · `subsystem_validate` ·
`interface_edit` · `interface_validate`

### Корневая конфигурация
`cf_init` · `cf_info` · `cf_edit` · `cf_validate`

### Расширения
`cfe_init` · `cfe_borrow` · `cfe_patch_method` · `cfe_diff` · `cfe_validate` · `cfe_transfer`

### Общее для объектов
`template_add` · `template_remove` · `help_add` · `support_edit`

### Внешние обработки и отчёты
`epf_init` · `epf_build` · `epf_dump` · `epf_validate` · `erf_init`

### Информационная база
`db_create` · `db_dump_cf` · `db_load_cf` · `db_dump_xml` · `db_load_xml` · `db_dump_dt` ·
`db_load_dt` · `db_update` · `db_load_git` · `db_run` · `db_repo` · `db_cfe_admin`

### Веб-публикация
`web_publish` · `web_info` · `web_stop` · `web_unpublish`

### Схемы платформы
`v8_xsd_fetch`

## Как работать

1. **Незнакомый формат — открой `dsh-1c-xml-specs`.** Он объясняет структуру XML;
   эти инструменты её порождают.
2. **Правь, а не пересоздавай.** `*_edit` сохраняет то, что вы не трогали: повторный
   `*_compile` поверх существующего объекта перезапишет его целиком.
3. **Определение — во временный файл.** `*_compile` принимают JSON по пути, а не строкой.
4. **После изменения — валидация.** `*_validate`. Инструменты правки проверяют себя не полностью.
5. **Модуль — линтеру.** Получившийся `.bsl` проверь `dsh-1c-bsl-lint`, разбор замечания —
   `dsh-1c-v8std-standards`.

## Важное

- **Инструменты пишут в реальную выгрузку**, включая `Configuration.xml`. Держите её под Git.
- **`cf_init` и `epf_init` пишут в `src/` относительно рабочего каталога процесса**, если не
  передать `OutputDir` / `SrcDir`. Всегда передавайте явно.
- **`db_*` меняют информационную базу.** Начните с `DryRun`, где он есть.
- **База под хранилищем конфигурации** не примет ни одной операции конфигуратора без
  `RepositoryPath` / `RepositoryUser` / `RepositoryPassword`.
- **`meta_remove` необратим.** Начните с `DryRun: true`.

## Границы применимости

- **Не входит:** `web-test` (Playwright-автоматизация веб-клиента), `img-grid` (Python/Pillow)
  и навыки-подсказки без кода (`db-list`, `epf-bsp-init`, `erf-build` и др.). Для форматов —
  `dsh-1c-xml-specs`.
- **Версия формата** задаётся параметром `FormatVersion` (по умолчанию 2.17); её определяет
  платформа, которой выгружают, а не режим совместимости.
- **Авторство логики.** XML и команды порождают скрипты Nikolay Shirokov (MIT). Этот пакет — их
  упаковка в инструменты DSH. Проблема с самим XML — вопрос к upstream.
- **Ошибка инструмента — отказ, а не совет.** Ненулевой код возврата означает, что запись не
  выполнена или выполнена частично.
