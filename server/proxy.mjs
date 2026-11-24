import http from 'node:http';
import net from 'node:net';

/**
 * A minimal reverse proxy between the studio and engine services (same machine):
 * plain HTTP requests and WebSocket upgrades are passed through unchanged, with the
 * original Host and Origin, so each service's own origin checks still apply.
 */

/** Express-style handler: forwards the request to host:port. Mount before body parsers. */
export function proxyHttp(host, port, { onDown = 'The other vStream service is not running.' } = {}) {
  return (req, res) => {
    const up = http.request({ host, port, method: req.method, path: req.originalUrl || req.url, headers: req.headers }, (r) => {
      res.writeHead(r.statusCode || 502, r.headers);
      r.pipe(res);
    });
    up.on('error', () => {
      if (res.headersSent) return res.destroy();
      res.status ? res.status(503).json({ error: onDown }) : res.writeHead(503).end(onDown);
    });
    req.pipe(up);
  };
}

/** WebSocket upgrade: replays the handshake to host:port and joins the two sockets. */
export function proxyUpgrade(req, socket, head, host, port) {
  const up = net.connect(port, host, () => {
    const lines = [`${req.method} ${req.url} HTTP/${req.httpVersion}`];
    for (let i = 0; i < req.rawHeaders.length; i += 2) lines.push(`${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}`);
    up.write(`${lines.join('\r\n')}\r\n\r\n`);
    if (head?.length) up.write(head);
    up.pipe(socket);
    socket.pipe(up);
  });
  const close = () => { up.destroy(); socket.destroy(); };
  up.on('error', close);
  socket.on('error', close);
  up.on('close', () => socket.destroy());
  socket.on('close', () => up.destroy());
}
