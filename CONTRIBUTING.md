# Contributing / 参与贡献

**English** | [简体中文](#简体中文)

Thanks for your interest in MineFighter! Bug reports, ideas and pull requests are all welcome.

## Before you start

- **Bugs.** Please [open an issue](https://github.com/solitern/MineFighter/issues/new/choose) with your device, browser and steps to reproduce.
- **Rule changes and new modes.** Open an issue first to discuss them. Every rule has to stay fair between players and guarantee that a game ends. [docs/DESIGN.md](docs/DESIGN.md) explains the reasoning behind the current rules.

## Setup

```bash
npm install
npm run dev          # web page on http://localhost:5173
npm run dev:server   # room server on 8787, in a second terminal
```

## Before sending a pull request

```bash
npm test
npm run build
npm run e2e
```

`npm run e2e` needs a Chromium build for Playwright the first time: `npx playwright install chromium-headless-shell`.

- **Rules or numbers.** If you change them, update `docs/DESIGN.md` and run `npm run sim` to check pacing and balance. Put the numbers in the PR.
- **New UI text.** Run `npm run fonts` so the font subset includes the new characters.
- **Code style.** Keep it consistent with the code around it: TypeScript strict mode, 2-space indentation. The rules engine in `src/core/` must not touch the DOM.
- **Commits.** Messages use a `type: summary` prefix, such as `feat:`, `fix:`, `test:` or `docs:`.

## 简体中文

感谢关注 MineFighter！欢迎反馈问题、提建议和提交代码。

**动手之前**

- **报告问题**：请[提 issue](https://github.com/solitern/MineFighter/issues/new/choose)，写清设备、浏览器和复现步骤。
- **规则调整与新模式**：请先开 issue 讨论。每条规则都要保证对各位玩家公平，对局一定会结束。现有规则背后的考虑见 [docs/DESIGN.md](docs/DESIGN.md)。

**提交 PR 前**

- 运行 `npm test`、`npm run build`、`npm run e2e`，确认都通过。首次运行 e2e 需要先执行 `npx playwright install chromium-headless-shell`。
- **规则或数值**：改动后同步更新设计文档，用 `npm run sim` 检查节奏与平衡，并把数据写进 PR。
- **界面文字**：新增文字后运行 `npm run fonts`，让裁剪后的字体包含新字。
- **代码风格**：与周围代码保持一致（TypeScript 严格模式，两格缩进）。`src/core/` 里的规则引擎不能依赖浏览器。
- **提交说明**：用 `类型: 摘要` 的格式，如 `feat:`、`fix:`、`test:`、`docs:`。
