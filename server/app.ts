import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { extname, join, normalize, sep } from 'node:path';
import { WebSocketServer, type WebSocket } from 'ws';
import { Peer, type Rooms } from './peer.ts';
import { randomInt, Room } from './room.ts';

const MAX_ROOMS = 500;
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.json': 'application/json',
};

export function createApp(root: string): Server {
  const rooms = new Map<string, Room>();
  const server = createServer(async (req, res) => {
    if (req.url === '/healthz') { res.end('ok'); return; }
    let path: string;
    try { path = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname); } catch { res.writeHead(400).end(); return; }
    let file = normalize(join(root, path));
    if (file !== root && !file.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    let info = await stat(file).catch(() => null);
    if (info?.isDirectory()) { file = join(file, 'index.html'); info = await stat(file).catch(() => null); }
    if (!info?.isFile()) { res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('找不到页面。若刚拉取代码，请先运行 npm run build'); return; }
    res.writeHead(200, {
      'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
      'cache-control': path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
      'x-content-type-options': 'nosniff',
    });
    createReadStream(file).pipe(res);
  });

  const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 2048 });
  const peers = new Map<WebSocket, Peer>();
  const host: Rooms = {
    find: (code) => rooms.get(code),
    create(mode, size) {
      if (rooms.size >= MAX_ROOMS) return null;
      let code: string;
      do code = String(1000 + randomInt(9000)); while (rooms.has(code));
      const r = new Room(code, mode, size);
      rooms.set(code, r);
      return r;
    },
  };

  wss.on('connection', (ws) => {
    const peer = new Peer({ send: (m) => { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(m)); } }, host, () => ws.terminate());
    peers.set(ws, peer);
    ws.on('error', () => ws.terminate());
    ws.on('message', (raw) => peer.message(String(raw)));
    ws.on('close', () => { peers.delete(ws); peer.closed(); });
  });

  const sweep = setInterval(() => {
    for (const p of peers.values()) p.check();
    for (const [code, r] of rooms) { r.sweep(); if (r.empty) rooms.delete(code); }
  }, 10_000);
  server.on('close', () => { clearInterval(sweep); for (const r of rooms.values()) r.stop(); });
  return server;
}
