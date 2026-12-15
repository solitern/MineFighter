import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  // 常用字的像素字体内嵌进 CSS，免得在慢线路上比画面晚到十几秒；完整字体仍单独下载
  build: { assetsInlineLimit: (file: string) => (file.endsWith('/pixel.woff2') ? true : undefined) },
  server: { proxy: { '/ws': { target: 'ws://localhost:8787', ws: true } } },
});
