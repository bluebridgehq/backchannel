/**
 * The `peer` Sprites service. Sprites runs one command per service, and the agent keeps its
 * vote state in one process, so this forwards the granted peer port to that process.
 */
import { createServer, request } from "node:http";

const inner = Number(process.env.BC_PEER_INNER ?? 9081);
const port = Number(process.env.BC_PEER_PORT ?? 8081);

createServer((req, res) => {
  const up = request({ host: "127.0.0.1", port: inner, method: req.method, path: req.url, headers: req.headers }, (r) => {
    res.writeHead(r.statusCode ?? 502, r.headers);
    r.pipe(res);
  });
  up.on("error", () => {
    res.writeHead(503, { "content-type": "application/json" });
    res.end('{"error":"agent is starting"}');
  });
  req.pipe(up);
}).listen(port, "0.0.0.0");
