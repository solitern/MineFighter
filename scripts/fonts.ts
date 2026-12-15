/** 扫描源码里出现的文字，把中文字体裁到只剩用得上的字：npm run fonts */
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
// @ts-expect-error 该包没有类型声明
import subsetFont from 'subset-font';

const ascii = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i)).join('');
let text = ascii + '×·–…，。、：；？！“”（）';
for (const dir of ['src/client', 'src/core', 'server']) for (const f of await readdir(dir)) if (f.endsWith('.ts') || f.endsWith('.css')) text += await readFile(`${dir}/${f}`, 'utf8');
const chars = [...new Set(text)].join('');
const src = await readFile('node_modules/@fontsource/fusion-pixel-12px-proportional-sc/files/fusion-pixel-12px-proportional-sc-latin-400-normal.woff2');
await mkdir('src/client/fonts', { recursive: true });
const out = await subsetFont(src, chars, { targetFormat: 'woff2' });
await writeFile('src/client/fonts/pixel.woff2', out);
// 玩家名字可能用到任何字，完整字体留作后备，浏览器只在缺字时才下载
await writeFile('src/client/fonts/pixel-full.woff2', src);
console.log(`常用 ${(out.length / 1024).toFixed(0)} KB，完整 ${(src.length / 1024).toFixed(0)} KB`);
