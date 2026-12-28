import http from "node:http";
import { sanitizeDesktopCallbackUrl } from "./desktopProtocol";
import {
  DEFAULT_LOOPBACK_HOST,
  DEFAULT_LOOPBACK_PATH,
  DEFAULT_LOOPBACK_PORT,
} from "./desktopTypes";

export interface DesktopLoopbackServerHandle {
  port: number;
  callbackUrl: string;
  close: () => Promise<void>;
}

const MAX_REQUEST_URL_BYTES = 16384;

const SUCCESS_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width,initial-scale=1" />
    <title>BuddyX Desktop Sign-In</title>
    <style>
      body { font-family: system-ui, -apple-system, sans-serif; background: #0f1115; color: #f4f4f5; display: grid; place-items: center; min-height: 100vh; margin: 0; padding: 24px; }
      .card { max-width: 400px; background: #181b22; border: 1px solid #2b303b; border-radius: 16px; padding: 28px; text-align: center; }
      h1 { margin: 0 0 10px; font-size: 20px; }
      p { margin: 0; color: #a1a1aa; font-size: 14px; line-height: 1.5; }
    </style>
  </head>
  <body>
    <main class="card">
      <h1>Signed in to BuddyX</h1>
      <p>Your account is connected. You can close this browser tab and return to BuddyX Desktop.</p>
    </main>
  </body>
</html>`;

const ERROR_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width,initial-scale=1" />
    <title>BuddyX Desktop Sign-In</title>
    <style>
      body { font-family: system-ui, -apple-system, sans-serif; background: #0f1115; color: #f4f4f5; display: grid; place-items: center; min-height: 100vh; margin: 0; padding: 24px; }
      .card { max-width: 400px; background: #181b22; border: 1px solid #2b303b; border-radius: 16px; padding: 28px; text-align: center; }
      h1 { margin: 0 0 10px; font-size: 20px; }
      p { margin: 0; color: #a1a1aa; font-size: 14px; line-height: 1.5; }
    </style>
  </head>
  <body>
    <main class="card">
      <h1>Return to BuddyX Desktop</h1>
      <p>This sign-in callback could not be completed. Return to BuddyX Desktop to try again.</p>
    </main>
  </body>
</html>`;

function securityHeaders(extra: Record<string, string> = {}): Record<string, string> {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Allow-Private-Network": "true",
    "Cache-Control": "no-store, max-age=0",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'",
    ...extra,
  };
}

function listenOnPort(server: http.Server, port: number, host: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const onError = (err: NodeJS.ErrnoException) => {
      server.removeListener("listening", onListening);
      reject(err);
    };
    const onListening = () => {
      server.removeListener("error", onError);
      const addr = server.address();
      if (!addr || typeof addr === "string") {
        reject(new Error("Loopback server did not bind a TCP port."));
        return;
      }
      resolve(addr.port);
    };
    server.once("error", onError);
    server.once("listening", onListening);
    server.listen(port, host);
  });
}

export async function startDesktopLoopbackServer(options: {
  port?: number;
  host?: string;
  onCallback: (callbackUrl: string) => void;
}): Promise<DesktopLoopbackServerHandle> {
  const host = options.host ?? DEFAULT_LOOPBACK_HOST;
  const preferredPort = options.port ?? DEFAULT_LOOPBACK_PORT;

  const server = http.createServer((req, res) => {
    if (req.method === "OPTIONS") {
      res.writeHead(204, securityHeaders());
      res.end();
      return;
    }

    if (req.method !== "GET") {
      res.writeHead(405, securityHeaders({ "Content-Type": "text/plain; charset=utf-8" }));
      res.end("Method Not Allowed");
      return;
    }

    const rawReqUrl = req.url ?? "/";
    if (Buffer.byteLength(rawReqUrl, "utf8") > MAX_REQUEST_URL_BYTES) {
      res.writeHead(414, securityHeaders({ "Content-Type": "text/plain; charset=utf-8" }));
      res.end("URI Too Long");
      return;
    }

    const addr = server.address();
    const activePort = addr && typeof addr !== "string" ? addr.port : preferredPort;
    const baseOrigin = `http://${host}:${activePort}`;

    let parsed: URL;
    try {
      parsed = new URL(rawReqUrl, baseOrigin);
    } catch {
      res.writeHead(400, securityHeaders({ "Content-Type": "text/html; charset=utf-8" }));
      res.end(ERROR_HTML);
      return;
    }

    if (parsed.pathname !== DEFAULT_LOOPBACK_PATH) {
      res.writeHead(404, securityHeaders({ "Content-Type": "text/plain; charset=utf-8" }));
      res.end("Not Found");
      return;
    }

    const sanitized = sanitizeDesktopCallbackUrl(parsed.toString());
    if (!sanitized) {
      res.writeHead(400, securityHeaders({ "Content-Type": "text/html; charset=utf-8" }));
      res.end(ERROR_HTML);
      return;
    }

    options.onCallback(sanitized);
    res.writeHead(200, securityHeaders({ "Content-Type": "text/html; charset=utf-8" }));
    res.end(SUCCESS_HTML);
  });

  let boundPort: number;
  try {
    boundPort = await listenOnPort(server, preferredPort, host);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | undefined)?.code;
    if (code === "EADDRINUSE" && preferredPort !== 0) {
      boundPort = await listenOnPort(server, 0, host);
    } else {
      throw err;
    }
  }

  return {
    port: boundPort,
    callbackUrl: `http://${host}:${boundPort}${DEFAULT_LOOPBACK_PATH}`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}
