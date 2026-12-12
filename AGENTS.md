# Repository Guidelines

## Project Structure

- `app/` contains the Bun backend, static HTML and CSS, and fnOS desktop and file-opening configuration in `app/ui/config`.
- `web/` contains the TypeScript player, Cubism renderer, controls, and authorization UI. `test/` contains backend and browser tests.
- `package/` holds the FPK manifest, lifecycle scripts, icons, and localized descriptions. `scripts/` builds and packs the app. `.github/workflows/main.yml` defines the manual build and optional prerelease.

## Developer Reference

- General reference for Fygo OS application development. [Fygo OS developer documentation (full text)](https://developer.fygonas.com/llms-full.txt)

## Build and Development

Use Node.js 22 or newer and Python 3 to build. The packaged backend probes Bun 1.3.9 or newer first, then tries App Center Node.js 22, 24, and 26 in order.

- `npm ci` installs the locked dependencies.
- `npm run build` verifies the Cubism SDK archive, bundles the browser code, and creates the FPK and SHA-256 file in `dist/`.
- `npm test` runs the backend tests with Node's test runner.
- `npm run test:browser` starts a local test server and runs the Playwright smoke test against the built assets. Build first. Windows uses Edge by default. Set `LIVE2D_BROWSER` to use a specific Chromium executable.

For local builds and CI, use `npm run build`. It calls the repository's `scripts/pack.py` to create FPK archives directly. Do not invoke official packaging tools such as `fnpack` or `fygopack`.

## Coding Style

Use LF line endings, two-space indentation in JavaScript, TypeScript, and JSON, and four spaces in Python and shell scripts. Follow the existing single-quoted strings and semicolons in JavaScript and TypeScript. Use descriptive `camelCase` names in those modules and `snake_case` in Python. Run `actionlint .github/workflows/main.yml` for workflow changes.

Preserve fnOS user and directory authorization checks and the destination checks for remote URLs. Keep generated files in `.cache/` or `dist/`. When changing the package version, update `package/manifest`, `package.json`, and `package-lock.json` together.

## File Format Modules

- Give each format that requires custom parsing or rendering its own directory under `web/formats/` or `app/formats/`. For example, put Cubism model project decoding and rendering in `web/formats/cmo3/`.
- Keep routing and dispatch in the player and server entry points. Place shared container readers in their own directory, such as `web/formats/caff/`, and keep parsers, rendering, and view controls in focused modules.

## Localization

- Use the locale's generic term for “system” when referring to either edition in the app. Markdown documentation may name the platforms.
- Update all ten `web/locales/*.json` catalogs together. Use `data-i18n` bindings for markup and `msg()` with `localize()` for dynamic UI. App Center descriptions live in `package/i18n/`. Packaging copies `en` to `en-US` for the international App Center.
- Use calling codes as internal catalog keys in `web/messages.ts`. Keep standard language tags in the SDK, HTML `lang`, and authorization callbacks.
- Read the host language through `getPlatformConfig()` and apply web-host `os/language` events in place, preserving scene and control state. Standalone players follow the browser locale. Authorization callbacks inherit the player's locale. English is the fallback. See the [international developer documentation](https://developer.fygonas.com/api/platform-config).
- Localize lifecycle errors written to `TRIM_TEMP_LOGFILE` using `TRIM_SYS_LANGUAGE` and the catalogs under `app/lifecycle/i18n/`. Raw runtime diagnostics belong in `player.log`.
- After building, run `npm run test:browser` to verify standalone language detection, simulated host switching with scene state intact, and localized authorization. Record whether the change was tested on a NAS.

## Testing

WSL storage is limited. Run from the Windows checkout under `/mnt/d/` and keep downloads, dependencies, samples, caches, and build outputs on the Windows drive in the repository. Use a dedicated WSL temporary directory only when Linux filesystem semantics are required. Remove it after use, including on failure, without keeping a backup in WSL. Never remove shared tools or unrelated files.

Split automated tests by feature or format. Use `test/<feature>.test.mjs` for backend regressions and `test/<feature>-browser.mjs` for dedicated browser flows. Keep `test/browser.mjs` for cross-feature smoke coverage and register new routine suites in `package.json`.

Record online reproduction cases in `test/README.md` with the model URL, the steps to reproduce, and the expected behavior. Keep routine tests reproducible with local fixtures. Run the backend suite on Linux for changes to filesystem access or lifecycle scripts. On Windows, run it through WSL with `wsl.exe --cd /mnt/d/git/fnnas/appstore.live2d.player -- npm test` when Node.js and npm are installed in the distribution. Use the browser suite for playback, scene controls, and PNG export changes.

Keep `.cache/` out of Git. Build regression fixtures from synthetic data or extract only the smallest fragment that reproduces the behavior. Commit only that fixture, with its source and purpose documented if it was extracted. Never copy complete models or their original assets into the repository. Use build-provided SDK samples or an explicitly configured external fixture for full rendering tests.

## Markdown Formatting

- Leave a blank line after headings and between paragraphs. Separate lists and fenced code blocks from surrounding text with a blank line.
- Put each file-group label in its own paragraph with a blank line before its bullets. Keep consecutive bullets in the same list together. Apply this to commit bodies because the Release workflow reuses them as Markdown.
- For Release workflow changes, generate the notes locally and check the resulting Markdown for heading, paragraph, and list spacing.

## App Center Screenshots

- Regenerate screenshots only when the user explicitly requests a new capture.
- Capture eight full application views. Use 1920 × 1080 px for desktop, 750 × 1624 px for phone, and 1600 × 1200 px for tablet. The current set uses three desktop, three phone, and two tablet views.
- Use PNG or JPG. Keep each image at or below 5 MB and verify the final dimensions.
- When a new capture is requested, run `npm run screenshots` against the installed player with an authorized model. The script writes PNGs to `dist/app-center-screenshots/`. Copy curated images into `docs/screenshots/` for the README gallery.

## App Center Changelog

- Keep `changelog=${manifest.changelog}` in `package/manifest`. Update the `changelog` value under `[manifest]` in all ten `package/i18n/` files when the `major.minor.patch` version increases or when the user explicitly requests a changelog refresh. Package revision suffixes such as `-1` and `-2` do not trigger a refresh or create a version boundary.
- Find the preceding `major.minor.patch` version in the release tags or manifest history. Review the commits and diff from that version through the target release, including any pending changes intended for it. If commit `A` set `1.0.1` and commits `B` and `C` follow it before the bump to `1.0.2`, summarize the user-facing changes from `B` and `C`.
- Include only user-facing changes to the application itself, such as features, fixes, and changes to behavior or compatibility. Omit all documentation changes, including `AGENTS.md` and `README.md`, as well as test and packaging workflow changes.
- Keep the notes short and preserve the same entries and order across languages. Give each distinct change its own display line. Use `<br/>` between entries while keeping each localized assignment on one physical line.

## Commits and Pull Requests

Follow the Grafana, Alloy, and Loki repositories' commit style.

- Use `<type>: <中文变更摘要>`. Match the change, for example `feat` for features or `fix` for bugs.
- Open the body with brief Chinese paragraphs that explain the change and resulting behavior.
- Group changes by repository-relative path. Files that share a change can share a group. Separate groups with blank lines and use `- <主题> <动作>：<具体变化>` with `新增`, `修改`, `修复`, or `删除`.

```text
feat: 新增飞牛安装包构建流程

在 GitHub Actions 中手动构建飞牛安装包，并上传安装包和校验文件。

.github/workflows/main.yml

- 打包流程 新增：运行后端测试并上传构建产物。

README.md

- 使用说明 修改：记录手动构建和可选预发布的操作步骤。
```

Keep validation results in the pull request or work report. Pull requests should describe the resulting behavior, link related issues, and include screenshots for UI changes.

### Version Boundaries for Fixups

- Before merging a fix into an earlier commit, check the version changes in `package/manifest` and any release tags. Restrict the search to the current version's development range.
- Within that range, fold the fix into the commit that introduced or last changed the behavior. Make a standalone fix commit if the current range has no corresponding change.
- For example, given `A → 1.0.0 → B → 1.0.1 → C`, only commits in `C` are eligible fixup targets. After the next version boundary, search only the new range.
