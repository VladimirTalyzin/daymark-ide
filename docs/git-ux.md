> **Статус.** Commit создаёт объекты Git, а Push обновляет ветку. Diff открывается в основной области. В GitHub-проекте можно создать и переключить ветку. Правки, снимки файлов для следующего коммита и ожидающие Push коммиты хранятся отдельно для каждой ветки. После Push рабочей ветки можно открыть форму Pull Request на GitHub. Для входа используется PAT, который сохраняется на устройстве.
>
> Реализовано: `src/git/github.ts`, `src/git/controller.ts`, `src/git/diff.ts`, `src/git/storage.ts`, Git-панель и диалоги в `src/app.ts`, стили в `src/style.css`, тесты `src/git.test.ts`.

# Daymark Git: UX и архитектура

> Реализованный MVP. Задача — опубликовать сам проект Daymark в GitHub, не выходя из IDE.

## 0. Коротко

- **Remote — параметр проекта.** Его видно и можно менять в шапке Git-панели; для нового проекта — задать, для старого — посмотреть/исправить.
- **GitHub access — глобальная настройка.** Аккаунт и токен живут отдельно от проекта; вход через токен (v1) или OAuth-браузер (позже).
- **Commit и Push разделены по-настоящему.** Commit создаёт объекты blob/tree/commit в GitHub, **не двигая ветку**. Push двигает ref ветки на последний commit. Поэтому pending-коммиты можно показать списком и они не потеряются при закрытии вкладки.
- **Дерево «глазами Git»** — слева. Клик по файлу открывает diff **справа от дерева**, в основной области. Справа в tool window — детали коммита/история, а не сам diff: diff нужен широкий.
- **Staging — локальный.** «Добавить» и «Добавить все» сохраняют снимки выбранных файлов для следующего коммита. Новые правки видны отдельно в рабочей копии.
- **Коммит-композер внизу Git-панели.** `Commit` + split-кнопка `Push` со стрелкой вниз, списком pending-коммитов и disabled-состояниями.
- **Публикация проекта** — отдельный мастер: создать репозиторий / подключить существующий → initial commit → push.

---

## 1. Модель работы

В браузере нет `.git`, но GitHub Git Data API позволяет сделать честную модель:

```text
working tree (OPFS / File System Access / overlay)
        │
        ├── staged (снимки файлов в IndexedDB)
        │
        ├── local HEAD ── commit SHA (может быть dangling, ещё не на ветке)
        │       │
        │       └── parent chain: commit 1 ← commit 2 ← commit 3
        │
        └── origin/main ── ветка на GitHub (ref)
```

### Commit

1. Для каждого staged-файла: `POST /git/blobs` с сохранённым снимком.
2. `POST /git/trees` с `base_tree` = дерево текущего HEAD; удалённые файлы — `sha: null`.
3. `POST /git/commits` с `parents: [HEAD]`, message, author.
4. **Ref не двигаем.** Коммит существует в объектной базе GitHub, но ветка всё ещё указывает на старый commit.
5. В localStorage сохраняем данные ожидающего коммита `{sha, treeSha, parent, message, files, createdAt}`. HEAD указывает на новый SHA.
6. В панели появляется `1 commit ahead`; Push становится активным.

### Push

1. `PATCH /git/refs/heads/{branch}` с `sha = HEAD`, `force: false`.
2. Если ветка ушла вперёд — GitHub вернёт 422: показываем «Remote has new commits» и не делаем force push. Исключение — первичная замена bootstrap-коммита пустого репозитория (см. edge cases).
3. После успеха pending-очередь очищается, `origin/main` = HEAD.
4. Для рабочей ветки доступна команда «Открыть Pull Request». GitHub открывает сравнение с веткой по умолчанию и предлагает создать запрос.

Раздельные Commit и Push позволяют проверить ожидающие коммиты перед публикацией. Сами коммиты хранятся на GitHub, а Daymark восстанавливает список из localStorage при открытии проекта.

**Альтернатива на случай, если GitHub не примет цепочку от dangling-родителя:** создать временный ref (`refs/heads/daymark/pending-<id>`) или ветку `daymark/pending`; после push удалить. Это страховка на этапе spike, не основной UX.

### Staging

- Stage записывает содержимое сохранённых файлов в IndexedDB отдельно для каждой ветки. Commit использует эти снимки. Чтобы включить последующие правки того же файла, добавьте его заново.
- Удаления сохраняются в снимке и отображаются как `D`. Для такого пути в дерево коммита уходит `sha: null`.
- `.gitignore` применяется к рабочему дереву и к staged: заигноренные файлы не попадают в коммит.
- Прежняя версия запоминала только пути. После обновления Daymark предложит проверить эти изменения и добавить нужные файлы заново.

---

## 2. Раскладка

### 2.1. Основной экран Git

```text
┌ titlebar ────────────────────────────────────────────────────────────────┐
│ Daymark IDE   project ▾   search…                         EN  theme  Core │
├────┬───────────────────────┬───────────────────────────────────┬─────────┤
│rail│ Git panel (340px)     │ Diff: src/main.ts                 │ Details │
│    │                       │                                   │ (opt.)  │
│ ▣  │ owner/repo  main ↑2   │ [HEAD ▾] [Split] [Unified]        │ commit  │
│ ⌕  │ ───────────────────── │ ───────────────────────────────── │ details │
│ ⑂  │ ▾ Staged (2)          │  1  import …         1  import …  │ /       │
│    │  ☑ src/main.ts   M    │  2  …                2  …         │ history │
│    │ ▾ Changes (4)         │                                   │         │
│    │  ☐ README.md     M    │  + additions       − deletions    │         │
│    │  ☐ src/new.ts    A    │                                   │         │
│    │ ▾ Ignored (3)         │                                   │         │
│    │ ───────────────────── │                                   │         │
│    │ [Commit message…]     │                                   │         │
│    │ [Commit 2]  [Push ↑2 ▾]│                                  │         │
└────┴───────────────────────┴───────────────────────────────────┴─────────┘
```

- **Git-панель слева** (шире обычной, ~340 px, можно ресайзить).
- **Diff — в основной области справа от дерева**, как отдельная вкладка `Diff: <file>`. Так diff получает 700–900 px и не ломает редактор.
- **Правая tool window** — опционально: детали выбранного коммита, автор, дата, список файлов; по умолчанию закрыта.
- **Edge-кнопка Git** на левом rail открывает/закрывает панель; на ней badge с числом изменений/pending.
- **Diff в правой панели** технически возможен как «dock», но 340 px для diff мало. Если нужен буквально правый док — сделаем resizable-режим, но рекомендую центр.

### 2.2. Панель Git

```text
┌ Git ───────────────────────────────────────────────┐
│ ◉ owner/repo        main ▾        ↑2 ↓0    ⚙  ⟳  │
│ [Stage all 6]  [.gitignore ▾]  [History]           │
│ ────────────────────────────────────────────────── │
│ ▾ Staged (2)                              Unstage  │
│   ☑ src/main.ts                        M           │
│   ☑ src/git/client.ts                  A           │
│ ▾ Changes (4)                             Stage all │
│   ☐ README.md                          M           │
│   ☐ src/old.ts                         D           │
│   ☐ assets/logo.png                    A  binary   │
│   ☐ .env                               I  ignored  │
│ ▾ Ignored (3)                                      │
│ ────────────────────────────────────────────────── │
│ Commit message *                                   │
│ [ Update Git panel and publish flow…            ]  │
│ [ optional description…                        ]   │
│ 2 files staged · Ctrl+Enter to commit              │
│ [ Commit ]                        [ Push ↑2  ▾ ]  │
└────────────────────────────────────────────────────┘
```

- **Header:** repo chip, branch dropdown, ahead/behind, account avatar, settings, refresh.
- **Repo chip:** `owner/repo`; клик — popover с remote URL, branch, «Open on GitHub», «Change remote», «Publish» если remote нет.
- **Account avatar:** глобальный GitHub access; при отсутствии — иконка «Connect GitHub».
- **Stage all:** staged все не-ignored изменения; в скобках количество.
- **.gitignore меню:** «Create .gitignore», «Open .gitignore», «Apply ignore rules», «Add pattern…».
- **History:** переключатель `Changes | History` или отдельная секция; pending-коммиты сверху с badge «pending push».
- **Дерево:** папки с агрегированными статусами; файлы с чекбоксом, именем и статусной буквой. Клик по имени — diff, клик по чекбоксу — stage/unstage.
- **Контекстное меню:** Open diff, Stage/Unstage, Discard changes (danger), Ignore file, Copy path, Reveal in tree.
- **Ignored** сворачиваемая секция; по умолчанию свернута.
- **Commit composer** фиксирован внизу панели, не уезжает при скролле дерева.

### 2.3. Diff-вкладка

```text
┌ Diff: src/main.ts ──────────────────────────────────────────────┐
│ M  src/main.ts     Compare: [HEAD (local) ▾]  [Split] [Unified] │
│ +12 −3   [Ignore whitespace]  [Previous change] [Next change]   │
├─────────────────────────────────────────────────────────────────┤
│  1  import …                         1  import …               │
│  2  old line                        2  new line                │
│                                     3  added line              │
│  4  removed line                                            −   │
└─────────────────────────────────────────────────────────────────┘
```

- Заголовок: путь, статус, селектор базы, режим, статистика, навигация по хункам.
- В разделе подготовленных файлов клик показывает изменения между HEAD и снимком для коммита. Если тот же файл изменился после добавления, раздел рабочих изменений показывает разницу между снимком и рабочей копией.
- В селекторе также доступны сравнения рабочей копии с `HEAD (local)`, `origin/main` и коммитом из истории.
- `Choose commit…` открывает поисковый список коммитов: SHA, message, author, date; pending-коммиты помечены.
- Для выбранного старого коммита diff показывает working tree против этого коммита — ровно то, что просил пользователь.
- В History клик по коммиту открывает его детали и файлы; клик по файлу — diff `commit^..commit` (позже; в v1 можно working tree vs commit).
- Split по умолчанию; Unified — для узких экранов. Word-level highlights, collapse unchanged, +/− статистика.
- Бинарные файлы: «Binary file changed» с размерами; изображения — превью позже.
- Удалённые/новые файлы — полноценный diff.

---

## 3. Commit и Push

### 3.1. Commit

- Активен, когда: есть remote, есть токен, есть staged-файлы, непустое сообщение.
- Disabled-подсказки:
  - нет remote → «Set a remote first»;
  - нет токена → «Connect GitHub»;
  - нет staged → «Stage files to commit»;
  - пустое сообщение → «Add a commit message».
- Во время коммита: прогресс по файлам (`Uploading 3/12`), кнопка spinner, дерево блокируется, но UI остаётся отзывчивым.
- Ошибка: inline banner над композером + «Retry»; staged не сбрасывается.
- После успеха: сообщение очищается, staged очищается, HEAD = новый SHA, Push активируется, toast «Commit created on GitHub · Push to publish» с action `Push`.
- Несколько коммитов подряд — цепочка pending; Push отправит все.

### 3.2. Push

```text
[ Push ↑2  ▾ ]
      │
      ▼
┌ Push 2 commits to origin/main ─────────────────────┐
│ a1b2c3d  Update Git panel          2 min ago  4 files │
│ d4e5f6a  Add publish flow          1 min ago  7 files │
│ ─────────────────────────────────────────────────── │
│ [ Push 2 commits ]                                  │
│ [ Open branch on GitHub ]                           │
└─────────────────────────────────────────────────────┘
```

- Основная кнопка Push disabled, если pending = 0 или нет remote.
- Стрелка открывает список ожидающих коммитов. После отклонённого Push из этого меню можно перейти к сравнению веток.
- Список: short SHA, message, relative time, files count; pending-коммиты только локальные (но объекты уже на GitHub).
- Если GitHub отклоняет Push из-за новых коммитов, панель предлагает «Загрузить и сравнить». В сравнении видны счётчики коммитов в обеих ветках и ссылка на GitHub. Ожидающие коммиты можно опубликовать отдельной веткой.
- После успеха: pending очищается, ahead = 0, toast с ссылкой на commit/branch.
- `Push` не делает commit; staged/working tree не меняются.

### 3.3. Состояния

| Состояние | Commit | Push | Подсказка |
|---|---|---|---|
| Нет remote | disabled | disabled | «Publish to GitHub» |
| Нет токена | disabled | disabled | «Connect GitHub» |
| Рабочее дерево чистое | disabled | по pending | «Working tree clean» |
| Есть staged, нет сообщения | disabled | по pending | «Add a commit message» |
| Готово к commit | enabled | по pending | — |
| Есть pending | disabled/по staged | enabled | «2 commits ahead» |
| Remote ушёл вперёд | по staged | disabled | «Загрузить и сравнить» |
| Ошибка сети/токена | disabled | disabled | actionable error |

---

## 4. Remote и GitHub access

### 4.1. Remote — параметр проекта

Popover по клику на repo chip:

```text
┌ Remote ─────────────────────────────────────┐
│ Repository  owner/repo                      │
│ URL         https://github.com/owner/repo   │
│ Branch      main ▾                          │
│ [Open on GitHub] [Copy URL]                 │
│ [Change remote]                             │
│ [Publish to GitHub…]  (если remote нет)     │
└─────────────────────────────────────────────┘
```

- Remote хранится в метаданных проекта (localStorage), а не только в памяти.
- Для GitHub-проекта remote берётся из открытого репозитория; для local/demo — задаётся вручную или через publish.
- «Change remote»: URL + branch, «Test connection», проверка доступа.
- «Open on GitHub» — обычная ссылка.
- В GitHub-проекте меню «Ветки» показывает ветки репозитория. Создание ветки использует актуальный опубликованный коммит выбранной ветки. Переключение открывает её рабочую копию вместе с ранее сохранёнными правками.

### 4.2. Глобальный GitHub access

Открывается по аватару/«Connect GitHub»; один на все проекты.

```text
┌ GitHub access ─────────────────────────────────────┐
│ ● Signed in as @vladimir         [Sign out]        │
│ Token: …••••  scopes: repo                         │
│                                                    │
│ [Sign in with GitHub]   (OAuth, later)             │
│                                                    │
│ Or use a personal access token:                    │
│ [ Create a token on GitHub ↗ ]                     │
│ [ ghp_…                                  ] [Save]  │
│ ✅ Stored on this device        [Forget token]      │
│ Required: Contents read/write, Metadata read       │
└────────────────────────────────────────────────────┘
```

- **Create a token on GitHub** сразу открывает:
  `https://github.com/settings/tokens/new?scopes=repo&description=Daymark%20IDE`
  (классический PAT; для public-only можно `public_repo`).
- После вставки — `GET /user`: показываем логин/аватар; проверяем доступ к repo.
- **Хранение:** токен сохраняется в `localStorage` на устройстве по явному выбору пользователя и переживает reload. Аккаунт-диалог показывает предупреждение и кнопку **Forget token**. OAuth (без токена в браузере) — позже, через крошечный Worker для обмена кода, потому что GitHub OAuth token endpoint не отдаёт CORS.
- **Scope:** classic `repo` для приватных и создания репозиториев; `public_repo` — только публичные. Fine-grained PAT: Contents R/W + Metadata R; создание нового репозитория может потребовать classic PAT — подскажем.
- Ошибки 401/403: «Token expired or insufficient permissions» + ссылка на GitHub settings.

### 4.3. Publish to GitHub

Мастер из Git-панели, если remote нет:

```text
┌ Publish project to GitHub ─────────────────────────┐
│ 1. Account        @vladimir  ✓                     │
│ 2. Repository                                      │
│    ○ Create new     owner [vladimir▾]              │
│      name [daymark-ide]  description […]            │
│      ◉ Public  ○ Private                           │
│    ○ Connect existing  [owner/repo]  [Check]       │
│ 3. Branch [main]   Initial commit [Initial commit] │
│ [Publish]                                          │
└────────────────────────────────────────────────────┘
```

- Create new: `POST /user/repos` (или `/orgs/{org}/repos`), `auto_init: false`; затем initial commit + ref.
- Connect existing: fetch tree; если репозиторий пуст — initial commit; если нет — сравнить local/remote и предложить варианты:
  - remote как база (локальные файлы станут изменениями);
  - локальные как новая ветка/коммит;
  - отмена.
- Publish показывает прогресс по файлам и в конце ссылку на репозиторий.

---

## 5. Дерево «глазами Git»

- **Полное дерево** проекта с папками; у папок — агрегированные счётчики (`M 2`, `A 1`).
- **Статусы:** `M` modified, `A` added, `D` deleted, `R` renamed (позже), `U` untracked, `I` ignored.
- **Staged** секция сверху; **Changes** ниже; **Ignored** — сворачиваемая.
- **Чекбокс** у файла и папки (indeterminate у папки, если выбрана часть).
- **Stage all** — все не-ignored изменения; **Unstage all** — в overflow.
- **Фильтр** по имени; переключатель «Changes only / All files».
- **Клик по имени** — diff; **клик по чекбоксу** — stage/unstage; **двойной клик** — открыть файл в редакторе.
- **Контекстное меню:** Open diff, Open file, Stage/Unstage, Discard changes, Ignore file, Copy path.
- **Discard** восстанавливает файл из HEAD; для untracked — удаляет; всегда confirm.
- **Badge на Git rail** — количество изменений + pending.

### 5.1. Визуальный язык

- **Статусы:** `M` — amber, `A` — green, `D` — red, `R` — blue, `U` — teal, `I` — muted. Цвет никогда не единственный сигнал: рядом буква и подпись в tooltip.
- **Staged:** заливка чекбокса accent, тонкий accent-фон строки, счётчик в заголовке секции.
- **Папки:** агрегированные пилюли `M 2 · A 1`; у выбранной части — indeterminate checkbox.
- **Diff:** добавления — зелёный фон 10–14%, удаления — красный; номера строк; для дальтоников — `+`/`−` и фон.
- **Заголовок панели:** repo chip с GitHub-иконкой, branch chip, ahead/behind; account avatar 22 px.
- **Микродвижения:** 120–160 ms; прогресс коммита — тонкая полоса под header, не блокирующий overlay.
- **Пустые состояния:** «Working tree clean» с галочкой; «No remote — Publish to GitHub»; «Connect GitHub to commit».
- **Плотность:** строки 28 px, как в дереве файлов; панель Git шире обычной (340 px), чтобы длинные имена не обрезались.

### 5.2. Клавиатура

- `Alt+3` — открыть/закрыть Git.
- `Ctrl/Cmd+Enter` — Commit (когда доступен).
- `Ctrl/Cmd+Shift+Enter` — Push (когда доступен).
- `Space` на строке — stage/unstage; `Enter` — diff; `Esc` — закрыть popover.
- `Ctrl/Cmd+Shift+P` уже занят закреплением вкладки — не переиспользуем.

---

## 6. .gitignore

- **Create .gitignore:** шаблоны `Node`, `Python`, `PHP`, `Generic`; пишем в корень; сразу stage.
- **Apply ignore rules:** прогоняем staged/working paths через парсер; снимаем со staging совпавшие; показываем «Excluded N files from this commit».
- **Ignore file** в контекстном меню: добавляет конкретный путь или шаблон (`*.log`, `node_modules/`), stage `.gitignore`.
- **Show ignored** — секция дерева; по умолчанию скрыта.
- Уже закоммиченные файлы не удаляются из Git автоматически: подсказка «Already tracked; remove from index separately» (v1.1).
- Парсер: `ignore` npm package или свой; правила `**`, `!`, `/`, `dir/`.

**Для публикации самого Daymark:** открыть локальную папку проекта → создать `.gitignore` (Node) → Apply → Stage all → Commit «Initial commit» → Push. `node_modules`, `dist`, `.npm-cache` не попадут.

---

## 7. Сценарии

### 7.1. Опубликовать новый проект

1. Open local folder (Chrome) или demo.
2. Git panel → «Publish to GitHub» → create repo.
3. `.gitignore` (если нужно) → Apply.
4. Stage all → commit message → Commit.
5. Push ↑1 → выбрать/подтвердить → Push.
6. Remote chip показывает `owner/repo`, ahead 0.

### 7.2. Подключить существующий репозиторий

1. Git panel → repo chip → Change remote / Publish → Connect existing.
2. Fetch tree; если remote не пуст, показать сравнение.
3. Выбрать базу; stage; commit; push.

### 7.3. Посмотреть diff со старым коммитом

1. Открыть diff файла.
2. Compare with → Choose commit… → поиск/выбор.
3. Diff working tree vs commit; база отображается в заголовке.
4. Можно вернуться к HEAD/origin.

### 7.4. Исключить файл

- Контекстное меню → Unstage / Ignore file.
- Или `.gitignore` → Apply → заигноренные снимаются со staged.
- Текущий commit больше не включает эти пути.

### 7.5. Remote ушёл вперёд

1. GitHub отклоняет Push, если удалённая ветка получила новые коммиты и истории разошлись.
2. «Загрузить и сравнить» обновляет сведения о ветке и показывает, сколько коммитов есть с каждой стороны.
3. «Опубликовать ожидающие коммиты в новой ветке» создаёт ветку на последнем коммите цепочки. После публикации доступны ссылки на новую ветку и форму Pull Request. Исходная рабочая копия и список ожидающих коммитов сохраняются для дальнейшего согласования.

---

## 8. API-мэппинг

| Действие | GitHub REST |
|---|---|
| Repo info / branch | `GET /repos/{owner}/{repo}`, `GET /repos/{owner}/{repo}/branches/{branch}` |
| HEAD tree | `GET /git/trees/{sha}?recursive=1` |
| File content | `GET /git/blobs/{sha}` |
| Commit history | `GET /repos/{owner}/{repo}/commits?sha={branch}` |
| Create commit | `POST /git/blobs` → `POST /git/trees` → `POST /git/commits` |
| Bootstrap empty repo | `PUT /contents/.gitkeep` (Git Data returns 409 until a ref exists) |
| Push | `PATCH /git/refs/heads/{branch}` (`force:false`; `force:true` only to replace the empty-repo bootstrap) |
| Create repo | `POST /user/repos`, `POST /orgs/{org}/repos` |
| Current user | `GET /user` |
| Rate limit | `GET /rate_limit` |
| Compare (optional) | `GET /repos/{owner}/{repo}/compare/{base}...{head}` |

**Commit payload:** `message`, `tree`, `parents:[headSha]`, `author {name,email,date}`, `committer`.
**Tree:** `base_tree`, `tree:[{path, mode:'100644', type:'blob', sha} | {path, sha:null}]`.
**Push:** update ref to `headSha`; if 422 — conflict.

---

## 9. Edge cases

- **Dangling commits**: объекты на GitHub, но не на ветке. Метаинформация в IndexedDB; при потере — коммит недостижим. Проверять `GET /git/commits/{sha}` при открытии; если 404 — очистить pending.
- **GC**: GitHub может со временем собирать недостижимые объекты; pending лучше не держать месяцами; подсказывать push.
- **Проверка удаления.** Для локальной папки удаление требует подтверждения, что файла нет на диске. Файлы, отфильтрованные из дерева, и ошибки чтения сами по себе не считаются удалением. GitHub-проект отмечает удаление явно, например для старого пути после переименования.
- **Empty repo**: GitHub Git Data API возвращает `409 Git Repository is empty` даже на создание первого commit. Поэтому сначала создаётся временный `.gitkeep` через Contents API, затем root-commit заменяет его одним force-update; если ветка защищена — fallback-коммит поверх bootstrap.
- **Branch protected**: 403/422; сообщение.
- **Token scopes**: 401/403; ссылка на token settings.
- **Rate limit**: 403/429; показать reset time, кэшировать GET.
- **Large file**: GitHub blob limit ~100 MB; предупреждать; binary.
- **Tree truncated**: GitHub tree API `truncated`; fallback Contents API по папкам.
- **Renames**: v1 — added/deleted; rename detection позже.
- **Multiple tabs**: Web Locks + BroadcastChannel; один writer для ref/IndexedDB.
- **Unsaved editor buffers**: commit использует сохранённые файлы; перед commit автосохранение/предупреждение.
- **Ignored `.env`**: не попадает в коммит, даже если staged ранее.
- **No network**: Commit требует API; offline commit — later.
- **Private repo**: token scope `repo`.
- **Org**: repo creation needs permissions; owner dropdown.

---

## 10. Этапы

| Этап | Что | Результат |
|---|---|---|
| 0 | Spike: dangling commit + CORS + PATCH ref + token | подтверждение модели |
| 1 | Git panel: remote chip, account/token, status tree, history, diff | готово |
| 2 | Staging, .gitignore, Commit (dangling), Push, pending dropdown | готово |
| 3 | Publish wizard (create/connect), initial commit | готово |
| 4 | Рабочая копия каждой ветки, создание и переключение веток, сравнение после отклонённого Push и публикация в новую ветку | готово |
| 5 | OAuth через Worker, PR/reviews | later |

**MVP для публикации Daymark:** этапы 1–3. Dogfood: открыть локальную папку Daymark, создать `.gitignore`, stage all, commit, push в новый репозиторий.

---

## 11. Решения (согласованы)

1. **Commit-модель:** dangling-коммиты + отдельный Push — реализовано; Commit требует сети.
2. **Diff:** основная область справа от Git-дерева — реализовано.
3. **Токен:** сохраняется на устройстве (localStorage) с предупреждением и Forget — реализовано.
4. **OAuth:** v1 только PAT; OAuth через Worker — позже.
5. **GitHub-проекты:** редактируются сразу через working-copy overlay и коммитятся — реализовано.
6. **Publish:** создание нового репозитория и подключение существующего — реализовано.
7. **Ветки.** Список, создание и переключение реализованы. PR и согласование историй через merge/rebase остаются в дорожной карте.
8. **Discard changes** — не входит в MVP, следующий этап.
