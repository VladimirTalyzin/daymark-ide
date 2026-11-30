# Local agent

The optional agent lets Daymark search a local folder, run the project's tests, and collect diagnostics from Ruff and PHPStan. It uses the Node.js installation already required for Daymark.

1. Open the local folder in Daymark.
2. From the Daymark checkout, run the agent with the absolute path of the same folder.

   ```sh
   node agent/index.mjs --workspace "/path/to/your/project" --origin http://localhost:4173
   ```

   Use the origin from Daymark's browser address if it differs, such as `http://localhost:5173` for the Vite development server. On Windows, a workspace argument can look like `"C:\Projects\my-project"`. Omit the trailing slash in the origin.

3. In Daymark, open **Capabilities** (`Alt+4`), connect the local agent, paste the token printed in the terminal and confirm the workspace path. Stop the agent with `Ctrl+C` in the terminal. Restarting the agent generates a new token.

The browser may ask whether Daymark can contact software on this device. [Local Network Access in Chrome](https://developer.chrome.com/blog/local-network-access)

## Project tools

- **Tests** uses the first available configured runner. It checks `package.json` for an npm `test` script, looks for pytest configuration or tests in the root or `tests` folder, then checks Composer's `test` script and `vendor/bin/phpunit`. The runner uses the project folder as its working directory. Python uses `.venv` or `venv` when present, then the system interpreter. Install the project's usual test dependencies beforehand.
- **Ruff** uses the executable in `.venv` or `venv`, or the one available on `PATH`. It runs `ruff check` and uses Ruff's regular configuration discovery. [Ruff configuration](https://docs.astral.sh/ruff/configuration/)
- **PHPStan** uses PHP from `PATH` and `vendor/bin/phpstan` from the project. When a conventional PHPStan configuration is present, set its `paths` and `level` in that file. Without a configuration, the agent checks `src`, `app`, `lib`, or the project folder, in that order. [PHPStan configuration](https://phpstan.org/config-reference)
- **Search** matches literal text, using case-sensitive matching when the query contains an uppercase letter. It uses `rg` when available. The built-in fallback uses the `ignore` package from `npm ci` for `.gitignore` rules. Search skips symlinks, dependency and build folders, private `.env` files, and text files larger than the editor's 2 MiB limit. It includes `.env.example` and shows up to 250 matches with navigable line numbers.

The agent runs one project tool at a time. Choose a tool in **Run** (`Alt+8`) to stream its output to the bottom panel and stop it when needed. Test runners that print supported file and line locations and both analyzers can supply results to the Problems panel. Tools read saved files from disk. Run tests and analyzers in projects whose scripts and tool configurations you trust.

The service listens on this computer at `127.0.0.1:7331`. It accepts the token for the one workspace chosen at launch and only allows requests from the configured IDE origin in browsers.
