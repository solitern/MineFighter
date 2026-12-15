<div align="center">

<img src="public/icon-192.png" width="96" alt="MineFighter 图标">

# MineFighter

**2–3 人实时对战扫雷：同屏、人机、联机都能玩。**

[![CI](https://github.com/solitern/MineFighter/actions/workflows/ci.yml/badge.svg)](https://github.com/solitern/MineFighter/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Node](https://img.shields.io/badge/node-%E2%89%A522.12-339933?logo=node.js&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)
![PWA](https://img.shields.io/badge/PWA-offline-5A0FC8)

[**在线试玩**](https://mine.dsnode.online) · [设计文档](docs/DESIGN.md) · [参与贡献](CONTRIBUTING.md)

[English](README.md) | **简体中文**

<img src="docs/images/home.jpg" alt="MineFighter 标题画面" width="720">

</div>

## 目录

- [特点](#特点)
- [模式](#模式)
- [操作](#操作)
- [快速开始](#快速开始)
- [自行部署](#自行部署)
- [开发](#开发)
- [参与贡献](#参与贡献)
- [致谢](#致谢)
- [许可证](#许可证)

## 特点

- **四种模式**：移花接雷、竞速、抢地盘、生存，玩法各不相同，机器人也各有走法。
- **雷区公平**：除抢地盘外，每人拿到的是**同一张图**的旋转或镜像。难度完全一致，又没法照抄旁边的人。
- **不用猜**：每张开局雷区都验证过，只靠推理就能解完。
- **怎么玩都行**：
  - 同屏 2–3 人，支持键盘、鼠标和触屏；一部手机竖放，两人可以面对面坐着玩。
  - 人机分三档水平。
  - 联机房间可以发邀请链接，断线自动重连。
- **联机防作弊**：规则只在服务端跑，客户端只收到自己看得见的盘面，雷的位置不会下发。
- **可安装、能离线**：可作为 PWA 装到手机上，人机和同屏不联网也能玩。
- **画面全靠代码**：像素画面和音效都由程序生成，雷区用 Canvas 2D 绘制。
- **不存任何数据**：没有账号、日志或玩家资料，房间只存在内存里。

## 模式

| 模式 | 玩法 | 胜负 |
|---|---|---|
| **移花接雷** | 拆掉自己的雷，它会开成一朵花，飞进对手的雷区。雷快落到你这边时，抢先拆掉自己一颗雷就能把它挡下。 | 先清空自己的雷 |
| **竞速** | 经典扫雷，大家同时扫同一张图。 | 先挖开所有安全格 |
| **抢地盘** | 大家共用一张大图，从各自的角落往外扫，挖开的格子归自己。 | 地盘最大 |
| **生存** | 雷从天上一波波落下，越落越快；雷区装满后，再落下的雷直接砸在你身上。 | 活到最后 |

| 移花接雷 | 竞速 |
|---|---|
| ![移花接雷](docs/images/bot.jpg) | ![竞速](docs/images/race.jpg) |
| **抢地盘** | **生存** |
| ![抢地盘](docs/images/turf.jpg) | ![生存](docs/images/survive.jpg) |

| 踩爆 | 手机面对面 |
|---|---|
| <img src="docs/images/boom.jpg" width="560" alt="踩爆"> | <img src="docs/images/m-duel.jpg" width="220" alt="一部手机两人对战"> |

完整规则、数值和每条设计的理由见[设计文档](docs/DESIGN.md)。

## 操作

| | 移动 | 挖 | 拆（竞速为插旗） | 换目标（移花接雷三人局） |
|---|---|---|---|---|
| 蓝方 | `W A S D` | `F` | `G` | `R` |
| 红方 | 方向键 | `K` | `L` | `O` |
| 鼠标 | 指向格子 | 左键 | 右键 | 盘下按钮 |
| 触屏 | – | 点按 | 长按，或切换按钮后点按 | 盘下按钮 |

在电脑上同屏玩抢地盘时，大家共用一张图，鼠标归最后一位玩家。

## 快速开始

需要 [Node.js](https://nodejs.org) 22.12 或以上。

```bash
git clone https://github.com/solitern/MineFighter.git
cd MineFighter
npm install
npm start
```

打开 <http://localhost:8787>。网页和联机服务是同一个程序，终端还会列出同一 Wi-Fi 下手机能打开的地址。

> [!TIP]
> 在 WSL2 里运行时，手机默认访问不到。可以在 Windows 的 `%UserProfile%\.wslconfig` 中设置 `networkingMode=mirrored`，并在防火墙放行 8787 端口；也可以直接在 Windows 里运行。

## 自行部署

MineFighter 只有一个 Node.js 进程，任何能跑 Node 的地方都能部署。

```bash
npm ci
npm run build
PORT=8787 npm run server
```

- **反向代理**：放在任何支持 WebSocket 的反向代理后面即可，联机走 `/ws` 路径。
- **HTTPS**：请用 HTTPS 提供服务，浏览器才允许安装 PWA 和离线游玩。
- **分开部署**：网页与联机服务分开部署时，在 `npm run build` 之前设置 `VITE_SERVER=wss://你的域名/ws`。
- **重启**：房间只在内存里，重启服务会中断进行中的联机对局。

## 开发

| 命令 | 作用 |
|---|---|
| `npm run dev` + `npm run dev:server` | 热更新开发：网页在 5173 端口，联机服务在 8787 端口 |
| `npm test` | 规则引擎与联机服务的单元测试（[Vitest](https://vitest.dev)） |
| `npm run e2e` | 浏览器端到端测试（[Playwright](https://playwright.dev)）。先运行 `npm run build`，截图存在 `.shots/`。后面加网址可以测已部署的站点：`npm run e2e -- https://example.com/` |
| `npm run sim` | 机器人批量对打，改数值后用它检查节奏与平衡 |
| `npm run fonts` | 界面新增文字后，重新裁剪像素字体 |
| `npm run icons` | 重新生成应用图标（需要先运行 `npm run dev`） |

```text
src/core/     规则引擎、求解器、机器人、联机协议（纯 TypeScript，不依赖浏览器）
              match.ts 是公共规则，shift.ts、race.ts、turf.ts、survive.ts 各实现一种模式
src/client/   Canvas 绘制、特效、输入、音效、菜单
server/       房间逻辑（room.ts、peer.ts）和 Node.js 服务外壳（app.ts、index.ts）
scripts/      端到端测试、平衡模拟、字体与图标生成
tests/        单元测试
docs/         设计文档与截图
```

**加一种新模式**的步骤：

1. 继承 `Match` 写一个类，登记到 `src/core/modes.ts`。
2. 教机器人怎么玩。
3. 给它的雷区补上"不用猜"的验证。
4. 补上菜单文案。

房间、画面、输入都是各模式通用的。

## 参与贡献

欢迎提 issue 和 pull request，动手前请先看 [CONTRIBUTING.md](CONTRIBUTING.md)。

## 致谢

像素字体是 TakWolf 的[缝合像素字体](https://github.com/TakWolf/fusion-pixel-font)（12px），使用 [SIL Open Font License 1.1](src/client/fonts/LICENSE) 授权。`pixel.woff2` 只含界面用到的字；`pixel-full.woff2` 是完整字体，玩家名字用到生僻字时浏览器才会下载。

## 许可证

[MIT](LICENSE)。随附的字体文件沿用其自身的 [OFL 1.1](src/client/fonts/LICENSE) 许可。
