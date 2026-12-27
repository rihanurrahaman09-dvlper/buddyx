import { createReadStream, existsSync, readFileSync } from "node:fs";
import { stat } from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { WebSocket, WebSocketServer } from "ws";

const staleLovableCloud =
  process.env["SUPABASE_URL"]?.includes("lovable.cloud") ||
  process.env["VITE_SUPABASE_URL"]?.includes("lovable.cloud");

for (const envFile of [".env", ".env.local"]) {
  const fullPath = path.resolve(process.cwd(), envFile);
  if (!existsSync(fullPath)) continue;
  for (const line of readFileSync(fullPath, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    const val = trimmed
      .slice(eq + 1)
      .trim()
      .replace(/^(['"])(.*)\1$/, "$2");
    const isSupabaseMigrationKey =
      key === "VITE_SUPABASE_URL" ||
      key === "VITE_SUPABASE_PUBLISHABLE_KEY" ||
      key === "SUPABASE_URL" ||
      key === "SUPABASE_PUBLISHABLE_KEY";
    if (!process.env[key] || (staleLovableCloud && isSupabaseMigrationKey)) {
      process.env[key] = val;
    }
  }
}

const PUBLIC_DIR = path.resolve(process.cwd(), ".output", "public");

const CONTENT_TYPES = {
  ".css": "text/css; charset=utf-8",
  ".gif": "image/gif",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".wasm": "application/wasm",
  ".webp": "image/webp",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
};

const runtimePromise = Promise.all([
  import("./.output/server/index.mjs"),
  import("./.output/live-relay.mjs"),
]).then(([serverMod, relay]) => ({
  middleware: serverMod.middleware,
  relay,
}));

runtimePromise.catch((err) => {
  console.error("Failed to initialize BuddyX production runtime:", err);
  process.exit(1);
});

async function tryServeStatic(req, res) {
  if (req.method !== "GET" && req.method !== "HEAD") return false;
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url ?? "/", "http://localhost").pathname);
  } catch {
    return false;
  }
  if (!pathname || pathname === "/" || pathname.endsWith("/")) return false;

  const filePath = path.resolve(PUBLIC_DIR, `.${pathname}`);
  if (!filePath.startsWith(`${PUBLIC_DIR}${path.sep}`)) return false;

  try {
    const info = await stat(filePath);
    if (!info.isFile()) return false;
    const ext = path.extname(filePath).toLowerCase();
    const contentType = CONTENT_TYPES[ext] ?? "application/octet-stream";
    const cacheControl = pathname.startsWith("/assets/")
      ? "public, max-age=31536000, immutable"
      : "public, max-age=3600";
    res.writeHead(200, {
      "Content-Type": contentType,
      "Content-Length": String(info.size),
      "Cache-Control": cacheControl,
    });
    if (req.method === "HEAD") {
      res.end();
      return true;
    }
    const stream = createReadStream(filePath);
    stream.on("error", () => {
      if (!res.headersSent) res.statusCode = 500;
      res.end();
    });
    stream.pipe(res);
    return true;
  } catch {
    return false;
  }
}

function liveSocket(socket) {
  return {
    get readyState() {
      return socket.readyState;
    },
    send(data) {
      if (socket.bufferedAmount > 256 * 1024) throw new Error("Voice connection is too slow");
      socket.send(data);
    },
    close(code = 1000, reason) {
      if (socket.readyState !== WebSocket.OPEN) return socket.terminate();
      socket.close(code, reason);
      const timer = setTimeout(() => socket.terminate(), 1000);
      timer.unref();
      socket.once("close", () => clearTimeout(timer));
    },
    onMessage(handler) {
      socket.on("message", (data, binary) => handler(binary ? data : data.toString()));
    },
    onClose(handler) {
      socket.on("close", handler);
    },
    onError(handler) {
      socket.on("error", handler);
    },
  };
}

function upgradeRequest(request) {
  const headers = new Headers();
  for (const [name, value] of Object.entries(request.headers)) {
    for (const item of Array.isArray(value) ? value : value === undefined ? [] : [value]) {
      headers.append(name, item);
    }
  }
  const forwardedHost = request.headers["x-forwarded-host"];
  const host =
    (typeof forwardedHost === "string" ? forwardedHost.split(",")[0]?.trim() : undefined) ||
    request.headers.host;
  if (!host) throw new Error("Missing voice request host");
  const forwardedProto = request.headers["x-forwarded-proto"];
  const rawProto =
    typeof forwardedProto === "string" ? forwardedProto.split(",")[0]?.trim() : undefined;
  const proto =
    rawProto === "https" || rawProto === "http"
      ? `${rawProto}:`
      : request.socket?.encrypted
        ? "https:"
        : "http:";
  const origin = new URL(`${proto}//${host}`).origin;
  const url = new URL(request.url ?? "/", origin);
  if (url.origin !== origin) throw new Error("Invalid voice request URL");
  return new Request(url, { method: request.method ?? "GET", headers });
}

function rejectUpgrade(socket, status) {
  if (!socket.destroyed) {
    socket.end(
      `HTTP/1.1 ${status} Voice connection rejected\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`,
    );
  }
}

const server = http.createServer((req, res) => {
  void (async () => {
    const pathname = req.url?.split("?", 1)[0];
    if (pathname === "/healthz" && (req.method === "GET" || req.method === "HEAD")) {
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      res.end(req.method === "HEAD" ? undefined : '{"ok":true}');
      return;
    }
    const served = await tryServeStatic(req, res);
    if (served) return;
    const { middleware } = await runtimePromise;
    await middleware(req, res);
  })().catch((err) => {
    console.error("Unhandled HTTP error:", err);
    if (!res.headersSent) {
      res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Internal Server Error");
    } else if (!res.writableEnded) {
      res.end();
    }
  });
});

const wss = new WebSocketServer({ noServer: true, maxPayload: 2 * 1024 * 1024 });

server.on("upgrade", (request, socket, head) => {
  if (request.url?.split("?", 1)[0] !== "/api/live") {
    socket.destroy();
    return;
  }
  socket.on("error", () => {
    // ignore socket errors during teardown
  });
  void (async () => {
    try {
      const { relay } = await runtimePromise;
      const config = relay.getLiveConfig();
      const rejection = relay.validateLiveUpgrade(upgradeRequest(request), {
        allowMissingOrigin: true,
      });
      if (rejection) return rejectUpgrade(socket, rejection.status);
      if (socket.destroyed) return;
      wss.handleUpgrade(request, socket, head, (connection) => {
        const browser = liveSocket(connection);
        relay.bindLiveConnection(browser, config, {
          waitUntil(task) {
            void task.catch(() => browser.close(1011, "Voice processing failed"));
          },
        });
      });
    } catch {
      rejectUpgrade(socket, 503);
    }
  })();
});

server.on("error", (err) => {
  console.error("BuddyX server failed to bind or encountered a fatal error:", err);
  process.exit(1);
});

for (const signal of ["SIGTERM", "SIGINT"]) {
  process.on(signal, () => {
    const forceTimer = setTimeout(() => process.exit(0), 5_000);
    forceTimer.unref();
    server.close(() => {
      clearTimeout(forceTimer);
      process.exit(0);
    });
  });
}

const parsedPort = Number.parseInt(process.env["PORT"] ?? "", 10);
const port = Number.isFinite(parsedPort) && parsedPort > 0 ? parsedPort : 3000;
server.listen(port, "0.0.0.0", () => {
  console.log(`BuddyX server listening on http://0.0.0.0:${port}`);
});
