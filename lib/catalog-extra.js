/**
 * Tool catalog, part two: the configuration, extension, template, role, XDTO,
 * subsystem, MXL, database and web groups.
 *
 * Split from `catalog.js` only for file size; both halves are merged there and
 * consumed identically. Each entry transcribes one vendored script's `param()`
 * block, which is the sole authority on its argument names.
 *
 * @module dsh-1c-xml-tools/catalog-extra
 */

const OBJECT_PATH = {
  type: 'string',
  description: 'Absolute path to the object\'s XML file in the configuration dump, e.g. .../Catalogs/Номенклатура.xml.',
}

const OUT_FILE = {
  type: 'string',
  description: 'Absolute path to write the report to instead of returning it. Omit to get the report in the response.',
}

/**
 * Parameters shared by every script that talks to an infobase.
 *
 * These scripts launch `1cv8.exe` (or `ibcmd`) in batch mode, so they need a
 * connection and a platform. They fail with the platform's own message when 1C
 * is not installed, or when the connection details are wrong.
 *
 * @type {Record<string, object>}
 */
const INFOBASE = {
  V8Path: {
    type: 'string',
    description: 'Directory of the 1C platform bin folder, or the full path to 1cv8.exe/ibcmd.exe. Omit to autodetect the newest installed platform.',
  },
  InfoBasePath: {
    type: 'string',
    description: 'Path to a file infobase directory. Give this or InfoBaseServer + InfoBaseRef.',
  },
  InfoBaseServer: {
    type: 'string',
    description: '1C server address for a client-server infobase. Requires InfoBaseRef.',
  },
  InfoBaseRef: {
    type: 'string',
    description: 'Infobase name on the server. Requires InfoBaseServer.',
  },
  UserName: {
    type: 'string',
    description: '1C user name. Omit when the infobase has no users.',
  },
  Password: {
    type: 'string',
    description: '1C user password. Omit when empty.',
  },
}

/**
 * The complete second half of the catalog.
 *
 * @type {readonly object[]}
 */
export const TOOLS_EXTRA = [
  // ------------------------------------------------- root configuration (cf-*)
  {
    name: 'cf_init',
    script: 'cf-init.ps1',
    title: 'Создать пустую конфигурацию',
    description:
      'Creates an empty 1C configuration dump: Configuration.xml with its properties, the language files, and the '
      + 'service Ext/ parts a dump needs to load. Use it to start a configuration from scratch rather than '
      + 'hand-writing the root files.'
  },
  {
    name: 'cf_info',
    script: 'cf-info.ps1',
    title: 'Разобрать конфигурацию',
    description:
      'Reads a configuration dump and reports its structure in a compact text form: properties, the ChildObjects '
      + 'composition by kind, subsystems, languages, and the dump format version. Use it to orient in an unfamiliar '
      + 'configuration instead of reading Configuration.xml.'
  },
  {
    name: 'cf_edit',
    script: 'cf-edit.ps1',
    title: 'Изменить конфигурацию',
    description:
      'Edits a configuration dump\'s root files: Configuration.xml properties and the ChildObjects composition, and '
      + 'the related Ext parts. Two modes: a JSON definition file for structural edits, or a single inline operation. '
      + 'Use it for the configuration root; to change an object use meta_edit.'
  },
  {
    name: 'cf_validate',
    script: 'cf-validate.ps1',
    title: 'Проверить конфигурацию',
    description:
      'Validates a configuration dump\'s root files: Configuration.xml structure and element order, the ChildObjects '
      + 'list against what is present on disk, language files, and the cross-references between them. Use it after '
      + 'editing the root, or when a dump fails to load into 1C.'
  },

  // ------------------------------------------------------- extensions (cfe-*)
  {
    name: 'cfe_init',
    script: 'cfe-init.ps1',
    title: 'Создать расширение',
    description:
      'Creates a configuration extension (CFE) skeleton: the extension\'s root file with its name, name prefix, '
      + 'version, vendor and purpose, and optionally the default role. Use it to start an extension; to take objects '
      + 'into it use cfe_borrow.'
  },
  {
    name: 'cfe_borrow',
    script: 'cfe-borrow.ps1',
    title: 'Заимствовать объекты в расширение',
    description:
      'Borrows objects from the base configuration into an extension: copies the object XML into the extension with '
      + 'the borrowed marker and its property states, so the object can then be changed without touching the vendor '
      + 'configuration. Use it before editing a vendor object in an extension.'
  },
  {
    name: 'cfe_patch_method',
    script: 'cfe-patch-method.ps1',
    title: 'Перехватить метод в расширении',
    description:
      'Creates a method interceptor in an extension: adds the annotated stub (&Вместо / &После / &Перед / '
      + '&ИзменениеИКонтроль) for a base configuration method, with the extension\'s module and the borrowed object '
      + 'wired up as needed. Use it to change vendor code behaviour without editing the vendor module.'
  },
  {
    name: 'cfe_diff',
    script: 'cfe-diff.ps1',
    title: 'Обзор расширения',
    description:
      'Reports what an extension changes relative to the base configuration: borrowed objects, their property states, '
      + 'intercepted methods and their annotations, own objects, and the extension\'s purpose and prefix. Use it to '
      + 'review an unfamiliar extension.'
  },
  {
    name: 'cfe_validate',
    script: 'cfe-validate.ps1',
    title: 'Проверить расширение',
    description:
      'Validates an extension dump: the root file and its properties, borrowed objects and their property states '
      + 'against the base configuration, interceptor annotations and their target methods, and the module structure. '
      + 'Use it after editing an extension or when it fails to apply in 1C.'
  },
  {
    name: 'cfe_transfer',
    script: 'cfe-transfer.ps1',
    title: 'Перенести правки расширения в конфигурацию',
    description:
      'Moves an extension\'s changes into the main configuration: copies the code of intercepted methods into the '
      + 'target modules with the configured comment framing, transfers attributes and other metadata, renames own '
      + 'objects, and reports what could not be moved. Use it to fold a mature extension into the configuration.'
  },

  // ------------------------------------------ templates, forms, help (universal)
  {
    name: 'template_add',
    script: 'add-template.ps1',
    skill: 'template-add',
    title: 'Добавить макет',
    description:
      'Adds a template (макет) to any metadata object and registers it in that object\'s XML: a spreadsheet template, '
      + 'a text template, or a data composition schema. Use it to attach a template; to generate the template\'s own '
      + 'content use mxl_compile or skd_compile.'
  },
  {
    name: 'template_remove',
    script: 'remove-template.ps1',
    skill: 'template-remove',
    title: 'Удалить макет',
    description:
      'Removes a template from any metadata object: its files and its entry in the object XML. Use it instead of '
      + 'deleting the template directory by hand.'
  },
  {
    name: 'help_add',
    script: 'add-help.ps1',
    skill: 'help-add',
    title: 'Добавить справку объекту',
    description:
      'Adds built-in help to a metadata object: the Help.xml pointer, the Ext/Help/<lang>.html pages, and the '
      + 'IncludeHelpInContents property. Use it to give an object a help button; the help text itself is written into '
      + 'the generated HTML afterwards.'
  },
  {
    name: 'interface_edit',
    script: 'interface-edit.ps1',
    skill: 'interface-edit',
    title: 'Изменить командный интерфейс',
    description:
      'Edits a subsystem\'s CommandInterface.xml: command visibility, placement in the command panels and groups, and '
      + 'their order. Two modes: a JSON definition file, or a single inline operation. Use it to shape what a '
      + 'subsystem shows; to create the subsystem use subsystem_compile.'
  },
  {
    name: 'interface_validate',
    script: 'interface-validate.ps1',
    skill: 'interface-validate',
    title: 'Проверить командный интерфейс',
    description:
      'Validates a subsystem\'s CommandInterface.xml: element order, the visibility/placement/order sections, command '
      + 'references against the subsystem\'s objects, and the group definitions. Use it after editing the interface.'
  },

  // ----------------------------------------------------------- subsystems
  {
    name: 'subsystem_compile',
    script: 'subsystem-compile.ps1',
    title: 'Создать подсистему',
    description:
      'Creates a subsystem from a JSON definition: its XML with properties, child subsystems, the content list of '
      + 'objects it includes, and its registration in the parent\'s ChildObjects. Use it to add a subsystem; for the '
      + 'command interface use interface_edit.'
  },
  {
    name: 'subsystem_edit',
    script: 'subsystem-edit.ps1',
    title: 'Изменить подсистему',
    description:
      'Edits an existing subsystem: properties, child subsystems, and the content list of objects it includes. Two '
      + 'modes: a JSON definition file, or a single inline operation. Use it to change a subsystem that already exists.'
  },
  {
    name: 'subsystem_info',
    script: 'subsystem-info.ps1',
    title: 'Разобрать подсистему',
    description:
      'Reads a subsystem and reports its structure in a compact text form: properties, nested subsystems, the '
      + 'objects in its content, and its command interface sections. Use it before editing a subsystem.'
  },
  {
    name: 'subsystem_validate',
    script: 'subsystem-validate.ps1',
    title: 'Проверить подсистему',
    description:
      'Validates a subsystem: XML structure and element order, the content list against the objects present in the '
      + 'dump, child subsystem references, and the parent registration. Use it after editing a subsystem.'
  },

  // ----------------------------------------------------------------- roles
  {
    name: 'role_compile',
    script: 'role-compile.ps1',
    title: 'Создать роль',
    description:
      'Creates a role from a JSON definition: Rights.xml with the object rights, the RLS restriction templates, and '
      + 'registration in Configuration.xml. Use it to add a role instead of hand-writing Rights.xml.'
  },
  {
    name: 'role_edit',
    script: 'role-edit.ps1',
    title: 'Изменить роль',
    description:
      'Edits an existing role\'s rights: sets or clears rights on objects and their attributes, adds and removes RLS '
      + 'restriction templates, and changes role properties. Two modes: a JSON definition file, or a single inline '
      + 'operation. Use it for targeted changes; role_compile rewrites the whole Rights.xml.'
  },
  {
    name: 'role_info',
    script: 'role-info.ps1',
    title: 'Разобрать права роли',
    description:
      'Reads a role\'s Rights.xml and reports its rights in a compact readable form: which objects are granted or '
      + 'denied which rights, the RLS restrictions, and the templates they use. Use it to review a role instead of '
      + 'reading Rights.xml.'
  },
  {
    name: 'role_validate',
    script: 'role-validate.ps1',
    title: 'Проверить роль',
    description:
      'Validates a role\'s Rights.xml: element order, the right names against the object kinds present in the dump, '
      + 'RLS template references, and object references that resolve. Use it after editing a role.'
  },

  // ------------------------------------------------------- spreadsheet (MXL)
  {
    name: 'mxl_compile',
    script: 'mxl-compile.ps1',
    title: 'Создать макет табличного документа',
    description:
      'Compiles a spreadsheet template (MXL) from a JSON definition: cells, merges, named areas, column and row '
      + 'sizes, formatting, drawings, groups, print settings and the parameter list. Use it to build a printable form '
      + 'template instead of hand-writing Template.xml.'
  },
  {
    name: 'mxl_decompile',
    script: 'mxl-decompile.ps1',
    title: 'Макет табличного документа в JSON',
    description:
      'Converts an existing spreadsheet template (MXL) back into the JSON definition that mxl_compile accepts. Use '
      + 'it to clone a template or to see its definition form.'
  },
  {
    name: 'mxl_info',
    script: 'mxl-info.ps1',
    title: 'Разобрать макет табличного документа',
    description:
      'Reads a spreadsheet template (MXL) and reports its structure: areas, cells with their coordinates and values, '
      + 'merges, column and row sizes, and the parameter list, in a compact text form. Use it to understand a '
      + 'printable form template.'
  },
  {
    name: 'mxl_validate',
    script: 'mxl-validate.ps1',
    title: 'Проверить макет табличного документа',
    description:
      'Validates a spreadsheet template (MXL): XML structure and element order, cell coordinate consistency, merge '
      + 'rectangle validity, area references, format and font references, and version compatibility. Use it after '
      + 'editing or generating a template.'
  },

  // ------------------------------------------------------------------ XDTO
  {
    name: 'xdto_compile',
    script: 'xdto-compile.ps1',
    title: 'Создать пакет XDTO',
    description:
      'Creates an XDTO package from an XML schema: converts the XSD types, elements and attributes into a 1C XDTO '
      + 'package, generates Ext/Package.bin, and registers the package in Configuration.xml. Use it to bring an '
      + 'external XML schema into a configuration.'
  },
  {
    name: 'xdto_decompile',
    script: 'xdto-decompile.ps1',
    title: 'Пакет XDTO в XML-схему',
    description:
      'Converts an existing XDTO package back into an XML schema (XSD), so the package can be compared with or '
      + 'exported to other systems. Use it to check what a package actually contains.'
  },
  {
    name: 'xdto_edit',
    script: 'xdto-edit.ps1',
    title: 'Изменить пакет XDTO',
    description:
      'Edits an existing XDTO package through targeted operations: adds and removes types, properties and '
      + 'imports, and changes facets, defaults and annotations, without rewriting the package. Use it for a change '
      + 'that should not disturb the rest of the package.'
  },
  {
    name: 'xdto_info',
    script: 'xdto-info.ps1',
    title: 'Разобрать пакет XDTO',
    description:
      'Reads an XDTO package and reports its structure: namespaces, types with their properties and base types, '
      + 'value types and their facets, and how types reference each other, in a compact text form. Use it to '
      + 'understand a package before using or editing it.'
  },
  {
    name: 'xdto_validate',
    script: 'xdto-validate.ps1',
    title: 'Проверить пакет XDTO',
    description:
      'Validates an XDTO package: element order, type and property consistency, unresolved type references, facet '
      + 'conflicts, and the package registration in Configuration.xml. Use it after generating or editing a package.'
  },

  // ------------------------------------------------- external processors (EPF)
  {
    name: 'epf_init',
    script: 'init.ps1',
    skill: 'epf-init',
    title: 'Создать внешнюю обработку',
    description:
      'Creates an external data processor (EPF) source tree: the root XML, the object\'s internal info and '
      + 'properties, an empty object module, and the directory layout the platform expects. Use it to start an EPF '
      + 'from scratch; epf_build assembles it into a .epf file.'
  },
  {
    name: 'epf_build',
    script: 'epf-build.ps1',
    title: 'Собрать внешнюю обработку',
    description:
      'Builds an external data processor (EPF) from its XML sources by running the 1C platform in batch mode, '
      + 'optionally checking the sources first. Requires an installed 1C platform; when no infobase is given it '
      + 'creates a temporary stub base.'
  },
  {
    name: 'epf_dump',
    script: 'epf-dump.ps1',
    title: 'Разобрать внешнюю обработку',
    description:
      'Disassembles an external data processor (.epf file) into XML sources by running the 1C platform in batch mode, '
      + 'so the result can be read, diffed and version-controlled. Requires an installed 1C platform.'
  },
  {
    name: 'epf_validate',
    script: 'epf-validate.ps1',
    title: 'Проверить внешнюю обработку',
    description:
      'Validates an external data processor\'s XML sources without running the platform: root file structure, the '
      + 'form and template references, generated UUIDs and their uniqueness, and the element order the platform '
      + 'expects.'
  },
  {
    name: 'erf_init',
    script: 'init.ps1',
    skill: 'erf-init',
    title: 'Создать внешний отчёт',
    description:
      'Creates an external report (ERF) source tree: the root XML, the report\'s properties, an empty object module, '
      + 'and optionally a main data composition schema template. Use it to start an ERF from scratch.'
  },

  // --------------------------------------------------------- support state
  {
    name: 'support_edit',
    script: 'support-edit.ps1',
    title: 'Изменить состояние поддержки',
    description:
      'Changes how an object or the whole configuration is supported by the vendor: enables editing of an object on '
      + 'the vendor lock, takes an object off support, or turns on the ability to change the configuration. Use it '
      + 'deliberately: it affects whether vendor updates apply cleanly.'
  },

  // ------------------------------------------------------- platform XSD schemas
  {
    name: 'v8_xsd_fetch',
    script: 'v8-xsd-fetch.ps1',
    skill: 'v8-xsd-fetch',
    title: 'Загрузить XSD-схемы платформы',
    description:
      'Downloads the 1C dump-format XSD schemas for given format versions into a local directory, which the '
      + 'validators then use to check element order and types. Requires network access. The schemas are 1C\'s '
      + 'property and are not redistributed with this bundle.'
  },

  // ------------------------------------------------------------------ infobase
  {
    name: 'db_create',
    script: 'db-create.ps1',
    title: 'Создать информационную базу',
    description:
      'Creates an infobase: a file base at a given path or a client-server base on a 1C server, optionally from a '
      + 'configuration template (.cf or .cfe). Requires an installed 1C platform.'
  },
  {
    name: 'db_dump_cf',
    script: 'db-dump-cf.ps1',
    title: 'Выгрузить конфигурацию в CF',
    description:
      'Dumps an infobase\'s configuration (or an extension) into a single .cf/.cfe file using the 1C platform in '
      + 'batch mode. Requires an installed 1C platform.'
  },
  {
    name: 'db_load_cf',
    script: 'db-load-cf.ps1',
    title: 'Загрузить конфигурацию из CF',
    description:
      'Loads a configuration (or an extension) from a .cf/.cfe file into an infobase using the 1C platform in batch '
      + 'mode, optionally applying it to the database. Requires an installed 1C platform.'
  },
  {
    name: 'db_dump_xml',
    script: 'db-dump-xml.ps1',
    title: 'Выгрузить конфигурацию в XML',
    description:
      'Dumps an infobase\'s configuration into XML sources — the whole configuration, chosen objects, or an '
      + 'extension — using the 1C platform in batch mode. This is the operation that produces the tree the other '
      + 'tools work on. Requires an installed 1C platform.'
  },
  {
    name: 'db_load_xml',
    script: 'db-load-xml.ps1',
    title: 'Загрузить конфигурацию из XML',
    description:
      'Loads XML sources into an infobase — the whole configuration, chosen files, or an extension — using the 1C '
      + 'platform in batch mode, optionally updating the database configuration afterwards. Requires an installed 1C '
      + 'platform.'
  },
  {
    name: 'db_dump_dt',
    script: 'db-dump-dt.ps1',
    title: 'Выгрузить базу в DT',
    description:
      'Dumps a whole infobase — configuration and data — into a .dt file using the 1C platform in batch mode. '
      + 'Requires an installed 1C platform.'
  },
  {
    name: 'db_load_dt',
    script: 'db-load-dt.ps1',
    title: 'Загрузить базу из DT',
    description:
      'Restores a whole infobase — configuration and data — from a .dt file using the 1C platform in batch mode. '
      + 'This replaces the base\'s current contents. Requires an installed 1C platform.'
  },
  {
    name: 'db_update',
    script: 'db-update.ps1',
    title: 'Обновить конфигурацию базы данных',
    description:
      'Applies the infobase\'s stored configuration to its database, optionally in dynamic mode, and applies the '
      + 'extensions. This is what makes a loaded configuration take effect. Requires an installed 1C platform.'
  },
  {
    name: 'db_load_git',
    script: 'db-load-git.ps1',
    title: 'Загрузить изменения из Git',
    description:
      'Loads into an infobase only the objects changed in a Git commit range, using the 1C platform in batch mode; '
      + 'optionally updates the database afterwards. Requires an installed 1C platform and a Git working tree.'
  },
  {
    name: 'db_run',
    script: 'db-run.ps1',
    title: 'Запустить 1С:Предприятие',
    description:
      'Launches the 1C thick or thin client against an infobase, optionally in a chosen run mode, with extra '
      + 'command-line parameters or a URL. Returns immediately: the client keeps running in the background. '
      + 'Requires an installed 1C platform.'
  },
  {
    name: 'db_repo',
    script: 'db-repo.ps1',
    title: 'Хранилище конфигурации',
    description:
      'Works with a 1C configuration repository: binds and unbinds a base, lists versions and their comments, shows '
      + 'object history, compares versions and gets reports. A base bound to a repository refuses every other '
      + 'designer operation without repository credentials.'
  },
  {
    name: 'db_cfe_admin',
    script: 'db-cfe-admin.ps1',
    title: 'Расширения в базе',
    description:
      'Manages extensions inside an infobase: lists what is installed and applied, checks applicability after a '
      + 'change, reads and sets extension properties, and deletes an extension from the base. Requires an installed '
      + '1C platform.'
  },

  // -------------------------------------------------------------- web publish
  {
    name: 'web_publish',
    script: 'web-publish.ps1',
    title: 'Опубликовать базу на веб-сервере',
    description:
      'Publishes an infobase through a portable Apache installation: writes the publication descriptor and the '
      + 'web-server configuration, wires the 1C web extension module, and starts the server. Requires an installed '
      + '1C platform; the Apache distribution is downloaded on first use when absent.'
  },
  {
    name: 'web_info',
    script: 'web-info.ps1',
    title: 'Статус веб-публикаций',
    description:
      'Reports the state of the portable Apache installation and the 1C publications it serves: whether the server '
      + 'is running, which publications exist, and what each one points at.'
  },
  {
    name: 'web_stop',
    script: 'web-stop.ps1',
    title: 'Остановить веб-сервер',
    description:
      'Stops the portable Apache server, leaving the publications in place so they can be started again. Use '
      + 'web_unpublish to remove a publication.'
  },
  {
    name: 'web_unpublish',
    script: 'web-unpublish.ps1',
    title: 'Удалить веб-публикацию',
    description:
      'Removes a publication: its descriptor, its entry in the web-server configuration, and optionally the '
      + 'publication\'s directory. The infobase itself is not touched.'
  },
]
