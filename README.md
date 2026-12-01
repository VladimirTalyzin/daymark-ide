# Daymark IDE

Daymark aims to give everyone a fast, free IDE that runs in a browser and can be installed as a desktop web app. Open a local folder or a GitHub repository, edit your code with CodeMirror 6, and commit and push from the same window. Tools such as Python and code formatting load when you use them, keeping startup fast.

[Project website](https://daymark.pautina.net) · [Install locally](#install-locally) · [Contribute](#contribute) · [License](LICENSE) · [Инструкция на русском](#установка-и-участие)

![Daymark IDE — dark theme](docs/screenshot.png)

## Install locally

1. Install [Node.js LTS](https://nodejs.org/en/download) (22.12 or later). npm comes with it.
2. Install [Git](https://git-scm.com/downloads) and open the command line for your system.

   | System | Command line | Browser |
   |---|---|---|
   | macOS | Terminal | Chrome |
   | Windows | Command Prompt (`cmd`) | Microsoft Edge or Chrome |
   | Linux with KDE Plasma | Konsole | Chrome |

3. Run these commands one at a time. If you prefer to skip Git, use **Code → Download ZIP** on the [repository page](https://github.com/VladimirTalyzin/daymark-ide), extract the archive, open the extracted folder in your command line, and start with `npm ci`.

   ```sh
   git clone https://github.com/VladimirTalyzin/daymark-ide.git
   cd daymark-ide
   npm ci
   npm run build
   npm run preview
   ```

4. Open [http://localhost:4173](http://localhost:4173) in the browser. Choose **Local folder** from the project menu in the top left and allow access to the folder you want to edit. Chrome and Edge support opening local folders directly.

### Open Daymark in its own window

On the editor page, click **Install** in the address bar when it appears. In Chrome on macOS, Windows or Linux, you can also use **⋮ → Cast, save, and share → Install page as app**. In Edge on Windows, use **… → More tools → Apps → Install this site as an app**. [Chrome help](https://support.google.com/chrome/answer/9658361?hl=en) · [Edge help](https://support.microsoft.com/en-us/edge/install-manage-or-uninstall-apps-in-microsoft-edge)

Look for Daymark in Spotlight on macOS, Start on Windows, or the KDE Plasma application launcher on Linux. You can also find it at `chrome://apps` in Chrome or `edge://apps` in Edge.

For local use, keep the preview terminal open while you work. To start it again later, run `npm run preview` from the project folder. Run `npm ci` and `npm run build` again after downloading an update. GitHub access and the first download of browser Python need an internet connection.

## Contribute

- **Report a bug or suggest a feature.** Search [GitHub Issues](https://github.com/VladimirTalyzin/daymark-ide/issues), then [open an issue](https://github.com/VladimirTalyzin/daymark-ide/issues/new) if you don't find a match. For bugs, include your OS, browser version, steps to reproduce, and what you expected to happen.
- **Help build Daymark.** Improvements to code, translations and documentation are welcome. [Fork the repository](https://github.com/VladimirTalyzin/daymark-ide/fork), create a branch, run `npm test` and `npm run build`, and send a pull request describing your change.

## Установка и участие

Daymark IDE создаётся, чтобы у всех была быстрая и бесплатная среда разработки. Она открывается в браузере и может запускаться в отдельном окне. Редактор работает с локальными папками и репозиториями GitHub.

1. Установите [Node.js LTS](https://nodejs.org/en/download) версии 22.12 или новее и [Git](https://git-scm.com/downloads). Откройте «Терминал» на macOS, командную строку (`cmd`) на Windows или Konsole на Linux с KDE Plasma.
2. Выполните команды из [раздела установки](#install-locally). Если ставить Git не хочется, на [странице репозитория](https://github.com/VladimirTalyzin/daymark-ide) нажмите **Code → Download ZIP**, распакуйте архив и выполните команды с `npm ci` в распакованной папке.
3. Откройте [http://localhost:4173](http://localhost:4173) в Chrome или Microsoft Edge. В меню проектов слева вверху выберите **Локальная папка** и разрешите доступ к нужной папке.
4. Чтобы открыть редактор в отдельном окне, нажмите кнопку установки рядом с адресной строкой. В Chrome также можно выбрать **⋮ → Транслировать, сохранить, поделиться → Установить страницу как приложение**. В Edge на Windows откройте **… → Другие инструменты → Приложения** и выберите установку сайта как приложения. Ищите Daymark в Spotlight на macOS, в меню «Пуск» на Windows или в меню приложений KDE Plasma. [Справка Chrome](https://support.google.com/chrome/answer/9658361?hl=ru) · [Справка Edge](https://support.microsoft.com/ru-ru/edge/install-manage-or-uninstall-apps-in-microsoft-edge)

Во время работы оставляйте командную строку с запущенным `npm run preview` открытой. При следующем запуске снова выполните `npm run preview` в папке проекта.

Хотите помочь? Проверьте [GitHub Issues](https://github.com/VladimirTalyzin/daymark-ide/issues) и [создайте issue](https://github.com/VladimirTalyzin/daymark-ide/issues/new), если такой ошибки или предложения ещё нет. Для правки кода, перевода или документации [сделайте форк](https://github.com/VladimirTalyzin/daymark-ide/fork), проверьте изменения командами `npm test` и `npm run build` и отправьте pull request.

## Light theme

![Daymark IDE — light theme](docs/screenshot-light.png)

## Status: v0.1

The browser core opens as a PWA, edits and searches local folders and GitHub working copies, formats code, and runs Python. The optional local agent adds on-disk search, tests and diagnostics. Daymark ships in English, Russian and Simplified Chinese.

### What works

- **Backend-free core.** Vite + vanilla TypeScript + CodeMirror 6; no Express or native modules at startup.
- **Project dropdown at the top left.** Demo project, local folder through the File System Access API, GitHub repository by `owner/repo` or URL. The GitHub account is global and its token is saved on this device (classic PAT; see Security).
- **Restore the last project on startup.** Daymark remembers the selected GitHub branch or local folder. If the browser requires renewed access to a folder, use **Reopen project**.
- **Active project tree** with filtering, create and rename actions, and a refresh that reads the selected local folder again.
- **Tabs.** Single click opens a preview (italic), double click opens a permanent tab. Pin protects a tab from auto-closing. When space runs out, the oldest unpinned tabs close automatically; dirty tabs are never closed silently.
- **Editor.** Syntax highlighting for JS/TS, HTML, CSS, Python, PHP, JSON, Markdown, YAML; CodeMirror search and completion; `Ctrl/Cmd+S`; autosave for demo, local and GitHub working copies. Pending edits are saved before switching projects or applying an app update. If a write fails, Daymark can keep a recoverable browser draft.
- **Local file changes.** Returning to Daymark or refreshing the project reloads open files with no pending edits. If the file on disk differs from the version you started editing, Daymark keeps a browser draft. Use **Compare versions** on the tab to see the diff and choose a version. If the file was removed, you can restore the editor version.
- **Prettier.** `Ctrl/Cmd+Shift+F` for JS/TS, HTML, CSS, JSON, Markdown, YAML. Plugins load lazily in a separate chunk.
- **GitHub read/write.** Tree through the Git Trees API, files through Blobs, editable GitHub working copies, commit and push through the Git Data API.
- **Capability Center** (`Alt+4`). Cards follow the active file, then project markers such as `composer.json`, `pyproject.toml` and `tsconfig.json`. Enable syntax checks, Ruff or Mago browser analysis, browser Python or the local agent when needed.
- **Diagnostics and quick fixes.** Inspect warnings and errors, then review and apply available Python, PHP, JavaScript and TypeScript fixes from the editor's left strip. [Quick fixes](#quick-fixes)

![Capability Center](docs/screenshot-capabilities.png)

- **Git panel** (`Alt+3`): per-project remote and branch, a Git-status tree with staging, `.gitignore`, commit composer, push split-button, history and diffs. Stage captures the saved version of a file and keeps it independently of later edits. Staged snapshots and pending commits survive reloads.
- **GitHub branches.** Create or switch branches from the Git panel. Working copies and pending commits are stored by branch. If Push is rejected after the remote branch advances, fetch and compare the histories or publish your pending commits to a new branch.
- **Publish to GitHub.** Create an empty repository, add the initial commit and push without leaving the editor. Connect an existing repository the same way.
- **Diff in the main area.** Click a changed file to compare the working copy with local `HEAD`, `origin/<branch>`, or any commit from the picker.

- **Python in the browser.** Open a `.py` file and choose **Run** (`Alt+8`) → **Current file** to run the editor's current text as a standalone script. Output goes to the console and **Stop Python** resets the worker. Pyodide loads from a CDN on demand.
- **Project search** (`Alt+2` → **Contents**). Search demo and local files with unsaved edits included. GitHub search covers files loaded in the current project and the browser working copy. Select a match to jump to its line.
- **Optional local agent.** Search saved files with **On disk (agent)** (`Alt+2`) and run tests, Ruff or PHPStan (`Alt+8`). View output as it arrives, cancel the command, and click results in **Problems** (`Alt+7`) to open the file. [Agent setup](docs/agent.md)
- **Command palette** (`Ctrl/Cmd+K`): commands, project files, quick actions.
- **PWA.** Manifest, service worker, shell cache, offline mode, install button, update notice.
- **Panels pinned to the edges.** Every extra window opens and closes from a fixed icon on the left, right or bottom edge. Panels take no space until opened.
- **Themes.** System (follows `prefers-color-scheme`), light or dark. The switcher is in the top-right corner; the choice is saved in `localStorage` and applied before the first paint.
- **Languages.** System (follows the browser), English, Русский, 简体中文. The switcher is in the top-right corner; the choice is saved in `localStorage`.

### Not there yet

- Language servers, debugging, interactive terminal, SFTP and a remote agent.
- Merge/rebase with conflict resolution, pull request review in Daymark and org repository creation.
- OAuth browser sign-in. v0.1 uses a personal access token; OAuth needs a small token-exchange service.
- PHP and Jupyter runtimes in the browser.
- Tauri shell and one-click sidecar.

## Development commands

```bash
npm ci            # install the locked dependencies
npm run dev        # http://localhost:5173
npm run build      # typecheck + production build
npm run preview    # http://localhost:4173, test the PWA/SW
npm test           # unit tests: tabs, i18n catalogs, Git commit/push/publish
npm run typecheck
```

Use `npm run build` and `npm run preview` to test PWA installation and the service worker.

Run `node website/build.mjs` to generate the project website in `website/dist`, including the browser IDE under `ide/`. Serve the entire directory over HTTPS or localhost. **Try Daymark** opens the demo directly.

## Optional tools

Open **Capabilities** (`Alt+4`) and enable the syntax checker for your language. Daymark checks the active file as you edit and underlines syntax errors in the editor. Click the error count in the editor’s upper-right corner to open **Problems** (`Alt+7`). Select a result there or click a red marker on the editor scrollbar to jump to the error. The source stays in the browser. JavaScript, JSX, TypeScript and TSX use the editor’s grammar. PHP loads a separate PHP parser, and Python loads CPython through Pyodide to compile the file for syntax diagnostics.

An enabled tool lasts for the current session. Select **Load on startup** on a card to restore that tool after the editor opens. The local agent can reconnect in the same browser tab after reload if you opt in and the same local folder and agent are still available. Browser Python runs on demand in a separate worker from its syntax checker.

Enable **Ruff WASM (Python)** or **Mago WASM (PHP)** in **Capabilities** (`Alt+4`) to analyze the current file, including unsaved edits. The analyzers run in separate browser workers and look for unused code, likely bugs and selected style issues. **Problems** (`Alt+7`) shows their rule codes and locations. Yellow scrollbar markers open warnings, and red markers open errors. The local agent still offers project-wide Ruff and PHPStan checks with the project's configuration.

В «Возможностях» (`Alt+4`) можно включить **Ruff WASM (Python)** и **Mago WASM (PHP)**. Они проверяют открытую вкладку с несохранёнными правками прямо в браузере. В «Проблемах» (`Alt+7`) видны коды правил и места в файле. Жёлтые метки у полосы прокрутки ведут к предупреждениям, красные — к ошибкам.

Click an underlined diagnostic or its row in **Problems** to see the rule, the analyzer's explanation, and documentation when available. `Ctrl/Cmd+.` opens the same details at the cursor.

**TypeScript types (tsc)** is off by default and supports **Load on startup**. The checker loads the TypeScript 6.0.3 compiler and its standard type definitions in a worker. It follows `tsconfig.json` or `jsconfig.json` and project references, uses compiler defaults when no configuration is present and runs in `noEmit` mode. Enable `checkJs` in the project configuration for JavaScript diagnostics and fixes. **Problems** groups project diagnostics by file. `F2` and `Shift+F2` move between errors in the current file.

The check uses current text from open editors, including unsaved edits. For a local project, Daymark can read type declarations and package metadata from accessible `node_modules` folders inside the selected folder. For a GitHub project, dependency types come from the repository and its Daymark working copy. Packages that ship JavaScript alone may be reported as unresolved.

In a TypeScript file, place the cursor on a symbol and choose **Go to TypeScript definition** in the command palette. Daymark resolves imports and aliases using the project configuration and the latest text from open tabs. Use **Go back from definition** to return to the original cursor position. Navigation loads the compiler on demand and works with project diagnostics turned off.

Откройте «Возможности» (`Alt+4`) и включите проверку нужного языка. Редактор подчеркнёт синтаксические ошибки в текущем файле. Нажмите на счётчик ошибок в правом верхнем углу редактора, чтобы открыть панель «Проблемы» (`Alt+7`). Чтобы перейти к ошибке, выберите её в списке или нажмите на красную отметку на полосе прокрутки редактора. Для перехода к следующей ошибке нажмите `F2`, к предыдущей — `Shift+F2`. В macOS также работают `Control+Command+↓` и `Control+Command+↑`. Проверка JavaScript и TypeScript использует парсер редактора, PHP и Python загружают отдельные инструменты. Если инструмент нужен при каждом запуске, отметьте «Загружать при запуске» на его карточке.

Нажмите на подчёркивание в коде или на строку в «Проблемах», чтобы увидеть код правила, пояснение анализатора и ссылку на документацию, если они доступны. `Ctrl/Cmd+.` открывает ту же карточку под курсором.

«Типы TypeScript (tsc)» по умолчанию выключены. На карточке можно включить «Загружать при запуске». Компилятор и стандартные объявления типов загружаются в отдельный воркер. Компилятор учитывает `tsconfig.json` или `jsconfig.json` и ссылки на другие проекты, при отсутствии конфигурации использует стандартные настройки и работает в режиме `noEmit`. Для диагностики и исправлений JavaScript включите `checkJs` в конфигурации проекта. Панель «Проблемы» группирует диагностику проекта по файлам. `F2` и `Shift+F2` перемещают между ошибками текущего файла.

Поставьте курсор на имя в файле TypeScript и выберите в палитре команд «Перейти к определению в TypeScript». Daymark учитывает настройки импортов из `tsconfig.json` и несохранённый текст открытых вкладок. Команда «Вернуться после перехода к определению» возвращает курсор на исходное место. Для навигации компилятор загружается по запросу, даже если диагностика выключена.

Проверка учитывает несохранённые правки в открытых файлах. В локальном проекте Daymark читает объявления типов и метаданные из доступных каталогов `node_modules` внутри выбранной папки. Для проекта GitHub объявления типов берутся из репозитория и его рабочей копии в Daymark. Для зависимостей, содержащих только JavaScript, компилятор может сообщить об ошибке разрешения модуля.

### Quick fixes

1. In **Capabilities** (`Alt+4`), enable **Ruff WASM (Python)**, **Mago WASM (PHP)**, or **TypeScript types (tsc)** for TypeScript and JavaScript. For JavaScript diagnostics, enable `checkJs` in `jsconfig.json` or `tsconfig.json`.
2. Click a lightning marker in the editor's left strip. The strip covers the entire open file, including lines outside the viewport. Nearby fixes share a marker. If it opens a list, select the fix you want to review.
3. Compare **Before** and **After**, then choose **Apply** to change the current file or **Cancel** to close the preview. Press `Ctrl/Cmd+Z` to undo an applied fix.

For example, Ruff's **Organize imports** sorts the import block flagged by rule `I001`. The left strip disappears and gives the editor the full width when the active file has no applicable fixes.

### Быстрые исправления

1. В «Возможностях» (`Alt+4`) включите **Ruff WASM (Python)**, **Mago WASM (PHP)** или «Типы TypeScript (tsc)» для TypeScript и JavaScript. Для диагностики JavaScript включите `checkJs` в `jsconfig.json` или `tsconfig.json`.
2. Нажмите на метку с молнией слева от кода. Полоса показывает исправления по всему открытому файлу, включая строки за пределами видимой области. Близкие предложения объединяются в одну метку. Если открылся список, выберите нужное исправление.
3. Сравните «До» и «После». Нажмите «Применить», чтобы изменить текущий файл, или «Отмена», чтобы закрыть предпросмотр. Применённую правку можно отменить через `Ctrl/Cmd+Z`.

Например, действие **Organize imports** сортирует блок импортов, отмеченный правилом Ruff `I001`. Когда в активном файле нет применимых исправлений, левая полоса исчезает и освобождает место для кода.

## Keyboard shortcuts

| Action | Keys |
|---|---|
| Git panel | `Alt + 3` |
| Command palette | `Ctrl/Cmd + K` |
| Save | `Ctrl/Cmd + S` |
| Close tab | `Ctrl/Cmd + W` |
| Pin/unpin tab | `Ctrl/Cmd + Shift + P` |
| Format | `Ctrl/Cmd + Shift + F` |
| Files | `Alt + 1` |
| Search | `Alt + 2` |
| Git | `Alt + 3` |
| Capabilities | `Alt + 4` |
| Console | `Alt + 5` |
| Terminal | `Alt + 6` |
| Problems | `Alt + 7` |
| Problem details and quick fixes | `Ctrl/Cmd + .` |
| Next error | `F2`, or `Control + Command + ↓` on macOS |
| Previous error | `Shift + F2`, or `Control + Command + ↑` on macOS |
| Go to TypeScript definition | `Ctrl/Cmd + Shift + .`, or `F12` |
| Go back from definition | `Ctrl/Cmd + Shift + ,` |
| Run | `Alt + 8` |
| Outline | `Alt + 0` |
| About | `Alt + 9` |

## Git workflow

Open the Git panel with `Alt+3`.

1. **Connect GitHub.** Click the account bubble and paste a classic PAT, or use **Create a token on GitHub**. The token is validated with `/user` and stored on this device so the next session starts signed in.
2. **Set the remote.** For an existing project use the repo chip → **Connect existing**, or **Publish to GitHub** to create an empty repository. The remote is a project parameter: the current URL and branch are always visible in the panel.
3. **Review changes.** Click a staged file to compare it with `HEAD`. If you edit it again, it also appears under unstaged changes with a diff against the staged snapshot. Other views compare the working copy with `HEAD`, `origin/<branch>` or a selected commit. Checkboxes and **Stage all** capture the selected versions. If you upgraded with files staged in an older version of Daymark, review and stage them again to record their contents.
4. **Commit.** Type a message and press **Commit** (or `Ctrl/Cmd+Enter`). Commit creates `blob → tree → commit` objects on GitHub **without moving the branch**, so it is safe to create several commits and push later. Pending commits are stored in local browser metadata and survive a reload.
5. **Push.** When commits are pending, the split **Push** button becomes primary. Its chevron lists the commits waiting to be published; pushing moves `origin/<branch>` to the latest one. If the remote moved in the meantime, the push is rejected instead of force-updated. A repository with no commits is bootstrapped first through the Contents API; Daymark then replaces the temporary `.gitkeep` commit with the real root commit using one force update. The temporary commit is not left in the branch history.
6. **Open a pull request.** After pushing a feature branch, choose **Open Pull Request** to open its comparison against the default branch on GitHub.

![Git panel with a pending commit](docs/screenshot-git.png)

![Diff in the main editor area](docs/screenshot-git-diff.png)

GitHub projects are editable immediately: edits are kept in a browser working-copy overlay and committed through the same panel. The remote stays untouched until Push.

## Architecture

```text
Daymark Core (static PWA)
  shell + CodeMirror 6 + tree + tabs + command palette + i18n
  workspace: OPFS / File System Access / GitHub REST
  format: Prettier (lazy)
        │
  GitController
    ├─ status: local files vs HEAD tree (Git blob SHA-1)
    ├─ commit: GitHub blobs/tree/commit (branch ref untouched)
    ├─ push: PATCH refs/heads/<branch>
    └─ diff: HEAD / origin / any commit
        │
  CapabilityManager
    ├─ Syntax checks: editor grammars, PHP parser worker, CPython compile worker
    ├─ Active-file analysis: Ruff and Mago WASM workers
    ├─ TypeScript project check: compiler worker
    ├─ Browser runtimes: Pyodide worker, PHP and Jupyter planned
    ├─ Local agent: optional Node.js process for project search and tools
    └─ Integration: GitHub REST
```

- The core renders before starting any tools selected for autoload. Pyodide, the PHP parser, Ruff, Mago, the TypeScript compiler and Prettier load separately. Git objects are created only on Commit/Push.
- The `⚡` button in the right rail opens the Capability Center; cards show status, size, progress and actions.
- Pyodide loads from `pyodide/v314.0.8` into dedicated workers for syntax checking and console execution.
- The service worker caches only the public shell and static assets; GitHub API and private data are never cached.
- The design is an original theme with its own palette and icons, inspired by compact desktop IDEs but not copying JetBrains.

## Internationalization

The interface ships with **English**, **Russian** and **Simplified Chinese**. The selected language is stored under `daymark.locale`; the default “System” mode follows the browser language (`zh*` → `zh-CN`, `ru*` → `ru`, otherwise `en`). Language changes apply immediately without reloading the editor.

![Simplified Chinese interface](docs/screenshot-zh.png)

![Russian interface](docs/screenshot-ru.png)

Adding a language is intentionally mechanical:

1. Copy `src/i18n/en.ts` to `src/i18n/<tag>.ts`, rename the export, and translate the values. Keep placeholders such as `{file}`, `{count}`, `{line}` and `{col}` exactly as they are.
2. Add the locale to `Locale`/`LanguageMode`, the `catalogs` map, `LOCALE_LABELS` and `LOCALE_SHORT` in `src/i18n/index.ts`.
3. Add the language to `detectLocale()` if it needs a special browser mapping, to the language menu in `src/app.ts`, and to `src/editor/phrases.ts` for CodeMirror's built-in search/fold labels.
4. Run `npm test`. The catalog parity test fails if any locale is missing a key or has an extra one.

CJK fallbacks are deliberately placed after the system UI fonts, so Cyrillic and Latin use the platform font while Chinese still falls back to PingFang/YaHei/Noto. Russian uppercase labels use slightly tighter tracking than the Latin/CJK versions.

`src/i18n/en.ts` is the source catalog and the type source (`Catalog`); TypeScript also prevents a locale from silently missing a key at compile time. Use the `t('key', params)` helper from `src/i18n/index.ts` everywhere in the UI; no user-facing strings belong in components. CodeMirror's own dialogs are localized through the phrase map in `src/editor/phrases.ts`.

## Performance budget

- The main JavaScript chunk is about 234 KB gzip. CSS is about 12 KB gzip.
- Prettier, language packs and optional analyzers are separate chunks. The editor loads syntax highlighting for the open file as needed.
- Measure startup from navigation to the first editable file in the production preview. A cold launch without autoload should make no requests for optional tools.
- Optional tools load after a user action or after the first paint when autoload is enabled.
- To smoke-test offline editing, wait for the service worker to install in the production preview. Open a local folder and use **Go to TypeScript definition** once online. Disconnect, reload the app, search local contents, follow an imported definition and check that Daymark detects an external change to a file you're editing. If the browser asks for folder permission again, use **Reopen project**. Files open as plain text if their syntax highlighting package is unavailable offline.

## Roadmap

1. **Language servers.** Connect an LSP server for project-aware navigation and completion.
2. **Debugging, terminal and SFTP.** Build on the optional agent.
3. **Git depth.** Merge/rebase, conflict resolution, pull request review and org repositories.
4. **PHP/Jupyter.** php-wasm and a cell-based notebook.
5. **Tauri.** A sidecar started on demand for one-click power and offline work.

Ruff, PHPStan and project test runners use the local installation and configuration. See [agent setup and supported commands](docs/agent.md).

[Git panel UX and architecture](docs/git-ux.md)

## Security

- The GitHub PAT is stored in `localStorage` on this device by explicit choice, so the account survives reloads. Anyone with access to this browser profile can use it; the account dialog has **Forget token**, and tokens can be revoked on GitHub at any time.
- The token is never sent anywhere except `api.github.com`; it is not put in URLs or cached by the service worker.
- Normal pushes only touch the selected branch and are fast-forward only. The single exception is the one-time bootstrap of a repository with no commits: Daymark verifies that the temporary tree contains only `.gitkeep`, then force-replaces it with the real root commit.
- Python console code runs in a worker on the same origin as Daymark. Run code you trust.
- The service worker never caches API responses or private data.

## License / Лицензия

Daymark's original project files are available under the [Zero-Clause BSD license (0BSD)](LICENSE). It permits use, modification, and redistribution for any purpose, including commercial use, without requiring attribution. Third-party components are governed by their own licenses. The bundled [Ruff](public/licenses/ruff-wasm-web.txt) and [Mago](public/licenses/mago-1.62.0) notices are included in the repository.

Собственные материалы проекта Daymark доступны по [лицензии Zero-Clause BSD (0BSD)](LICENSE). Она разрешает использовать, изменять и распространять их в любых целях, в том числе коммерческих, без обязательного указания авторства. Для сторонних компонентов действуют их собственные лицензии. В репозитории есть лицензионные уведомления [Ruff](public/licenses/ruff-wasm-web.txt) и [Mago](public/licenses/mago-1.62.0).

## Credits

CodeMirror 6, Prettier, Pyodide, Vite. The design system and icons are original to Daymark.
