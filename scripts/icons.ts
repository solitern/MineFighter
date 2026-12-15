/** 用游戏自身的图形生成应用图标：先 npm run dev，再 npm run icons */
import { chromium } from 'playwright';

const browser = await chromium.launch();
const page = await browser.newPage();
await page.goto(process.argv[2] ?? 'http://localhost:5173/');
await page.waitForTimeout(2000); // 开发服务器首次启动时会自动刷新一次页面
for (const size of [180, 192, 512]) {
  const data = await page.evaluate(async (s) => {
    const path = '/src/client/sprites.ts';
    const art = await import(/* @vite-ignore */ path) as typeof import('../src/client/sprites.ts');
    const c = document.createElement('canvas'); c.width = c.height = s;
    const x = c.getContext('2d')!, u = s / 16;
    x.imageSmoothingEnabled = false;
    // 蓝红两方各占一半，一颗雷夹在中间；整张图是 16×16 的像素格
    x.fillStyle = art.SIDES[0]!.base; x.fillRect(0, 0, s / 2, s);
    x.fillStyle = art.SIDES[1]!.base; x.fillRect(s / 2, 0, s / 2, s);
    x.drawImage(art.mine(), u * 2.5, u * 2.5, u * 11, u * 11);
    return c.toDataURL('image/png').split(',')[1]!;
  }, size);
  await (await import('node:fs/promises')).writeFile(`public/icon-${size}.png`, Buffer.from(data, 'base64'));
}
await browser.close();
