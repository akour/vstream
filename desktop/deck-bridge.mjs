// Deck mode helper for this computer: finishes YouTube sign-in on the Deck.
//
// Google's sign-in for a "Desktop app" client always returns to http://127.0.0.1:4410/oauth/youtube/callback.
// With the studio on the Deck, that address on this computer used to be empty ("This site can't be reached").
// This tiny service listens there instead and hands Google's answer to the Deck's studio over Tailscale,
// then shows the Deck's own "YouTube connected" page. Everything else on this port redirects to the Deck.
//
// Run by the vstream-bridge user service (desktop/install.sh, Deck mode only). No dependencies.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';

const PORT = Number(process.env.PORT || 4410);
const REMOTE = path.join(os.homedir(), '.config/vstream/remote');

const deckUrl = () => {
  const m = /^URL=(.+)$/m.exec(fs.readFileSync(REMOTE, 'utf8'));
  if (!m) throw new Error(`No URL in ${REMOTE}`);
  return new URL(m[1].trim());
};

// The Deck's Tailscale IP: this computer may not use Tailscale DNS, so the name alone may not resolve.
let ipCache = { ip: '', at: 0 };
const deckIp = (host) => new Promise((resolve) => {
  if (ipCache.ip && Date.now() - ipCache.at < 60_000) return resolve(ipCache.ip);
  execFile('tailscale', ['ip', '-4', host.split('.')[0]], { timeout: 5000 }, (err, out) => {
    const ip = err ? '' : String(out).trim().split('\n')[0];
    if (ip) ipCache = { ip, at: Date.now() };
    resolve(ip || host);
  });
});

const page = (title, msg) => `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title>
<main style="font:16px system-ui;max-width:34rem;margin:15vh auto;padding:1rem"><h1>${title}</h1><p>${msg}</p></main>`;

const server = http.createServer(async (req, res) => {
  let deck;
  try { deck = deckUrl(); } catch (e) { res.writeHead(500, { 'Content-Type': 'text/html' }).end(page('vStream', String(e.message))); return; }
  const url = new URL(req.url, 'http://127.0.0.1');
  if (req.method !== 'GET' || url.pathname !== '/oauth/youtube/callback') {
    res.writeHead(302, { Location: new URL(url.pathname + url.search, deck).href }).end();
    return;
  }
  const ip = await deckIp(deck.hostname);
  const up = https.get({ host: ip, servername: deck.hostname, port: deck.port || 443, path: url.pathname + url.search, headers: { Host: deck.host }, timeout: 30_000 }, (r) => {
    res.writeHead(r.statusCode || 502, { 'Content-Type': r.headers['content-type'] || 'text/html; charset=utf-8' });
    r.pipe(res);
  });
  up.on('timeout', () => up.destroy(new Error('The Deck took too long to answer.')));
  up.on('error', (e) => {
    if (res.headersSent) return res.end();
    res.writeHead(502, { 'Content-Type': 'text/html; charset=utf-8' })
      .end(page('Couldn’t reach the Deck', `vStream on this computer couldn’t pass the sign-in to the Steam Deck (${e.message}). Check that the Deck is on and on Tailscale, then sign in again from vStream.`));
  });
});
server.listen(PORT, '127.0.0.1', () => console.log(`vStream Deck bridge on 127.0.0.1:${PORT}`));
