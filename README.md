# Daymark Demo

A small project to try the editor. Everything runs locally: the files live in
memory and your edits are saved on this device.

## Things to try

- Open `src/main.ts` — highlighting, autocomplete and formatting.
- Press `Ctrl/Cmd + K` — the command palette and quick file switching.
- Pin a tab with the pin button: pinned tabs are never closed automatically.
- Open `Alt + 4` — Capability Center. Heavy features load only on demand.
- Press `Alt + 5` — the Python console after enabling the browser runtime.
- Look at `scripts/hello.py`, `scripts/api.php` and `data/config.json`.

## Structure

```text
src/        a tiny TypeScript app
styles/     CSS tokens and layout
scripts/    Python and PHP examples
data/       settings
notebooks/  a demo .ipynb
docs/       keyboard shortcuts
```

## The idea

Daymark is a fast code editor that opens instantly. Debugging, the terminal,
SFTP and other server-side capabilities are connected separately — only when
you actually need them.
