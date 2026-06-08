// Dynamic free-port allocation. Internal service ports (Postgres, PostgREST,
// MinIO) are chosen at launch to avoid conflicts on the user's machine.

import net from "node:net";

export function getFreePort(host = "127.0.0.1") {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, host, () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

export async function getFreePorts(count, host = "127.0.0.1") {
  const ports = [];
  for (let i = 0; i < count; i++) {
    // Sequential so two calls don't race onto the same ephemeral port.
    ports.push(await getFreePort(host));
  }
  return ports;
}
