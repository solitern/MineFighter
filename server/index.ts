import { networkInterfaces } from 'node:os';
import { resolve } from 'node:path';
import { createApp } from './app.ts';

const port = Number(process.env.PORT ?? 8787);
createApp(resolve(import.meta.dirname, '../dist')).listen(port, () => {
  const ips = Object.values(networkInterfaces()).flat().filter((a) => a && a.family === 'IPv4' && !a.internal).map((a) => a!.address);
  console.log(`MineFighter 已启动：http://localhost:${port}`);
  for (const ip of ips) console.log(`同一网络内的手机可访问：http://${ip}:${port}`);
});
