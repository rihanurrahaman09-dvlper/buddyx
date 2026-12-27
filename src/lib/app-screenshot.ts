/**
 * Pure zero-taint Canvas screenshot & app-viewport video stream capture.
 * Works across Desktop browsers, iOS Safari, Android Chrome, and locked iframes
 * without requiring OS `getDisplayMedia` permissions or SVG `<foreignObject>`
 * (which fails with SecurityError when cross-origin fonts/styles are loaded).
 */

function readCssColor(style: CSSStyleDeclaration | null, name: string, fallback: string): string {
  const val = style?.getPropertyValue(name)?.trim();
  return val || fallback;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function wrapLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number,
): string[] {
  const words = text.replace(/\s+/g, " ").trim().split(" ");
  const lines: string[] = [];
  let line = "";

  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      line = candidate;
    } else {
      if (line) lines.push(line);
      line = word.length > 48 ? `${word.slice(0, 45)}…` : word;
      if (lines.length >= maxLines) break;
    }
  }
  if (line && lines.length < maxLines) lines.push(line);
  return lines.slice(0, maxLines);
}

export function renderAppViewportToCanvas(targetCanvas?: HTMLCanvasElement): HTMLCanvasElement {
  const canvas = targetCanvas ?? document.createElement("canvas");
  const vw = Math.max(360, Math.min(1440, window.innerWidth || 1080));
  const vh = Math.max(480, Math.min(960, window.innerHeight || 720));
  canvas.width = vw;
  canvas.height = vh;

  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Canvas unavailable.");
  }

  const rootStyle =
    typeof getComputedStyle === "function" ? getComputedStyle(document.documentElement) : null;
  const bodyBg =
    (typeof getComputedStyle === "function"
      ? getComputedStyle(document.body).backgroundColor
      : "") || "#0b1020";
  const resolvedBg = bodyBg && bodyBg !== "rgba(0, 0, 0, 0)" ? bodyBg : "#0b1020";
  const fgColor = readCssColor(rootStyle, "--foreground", "#f8fafc");
  const cardBg = "rgba(15, 23, 42, 0.72)";
  const accent = "#22d3ee";

  // 1. Background gradient
  const grad = ctx.createLinearGradient(0, 0, vw, vh);
  grad.addColorStop(0, resolvedBg);
  grad.addColorStop(1, "#0f172a");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, vw, vh);

  const pad = vw < 520 ? 16 : 28;
  let cursorY = pad;

  // 2. Top BuddyX bar
  const titleText = document.title || "BuddyX AI Companion";
  const routePath = window.location?.pathname || "/chat";
  const stamp = new Date().toLocaleString([], {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });

  ctx.fillStyle = "rgba(255, 255, 255, 0.08)";
  drawRoundedRect(ctx, pad, cursorY, vw - pad * 2, 48, 12);
  ctx.fill();

  ctx.fillStyle = accent;
  ctx.font = "600 15px system-ui, -apple-system, sans-serif";
  ctx.fillText("BuddyX", pad + 14, cursorY + 29);

  ctx.fillStyle = fgColor;
  ctx.font = "500 14px system-ui, -apple-system, sans-serif";
  ctx.fillText(`${titleText} · ${routePath}`, pad + 80, cursorY + 29);

  ctx.fillStyle = "rgba(226, 232, 240, 0.7)";
  ctx.font = "400 12px system-ui, -apple-system, sans-serif";
  const stampWidth = ctx.measureText(stamp).width;
  if (vw - pad * 2 - stampWidth > 260) {
    ctx.fillText(stamp, vw - pad - 14 - stampWidth, cursorY + 29);
  }
  cursorY += 62;

  // 3. Draw any active visible <video> (camera/screen/media) cleanly if untainted
  const videos = Array.from(document.querySelectorAll("video")).filter((v) => {
    const rect = v.getBoundingClientRect();
    return v.readyState >= 2 && v.videoWidth > 0 && rect.width > 40 && rect.height > 40;
  });
  if (videos[0] && cursorY + 180 < vh - pad) {
    const v = videos[0];
    const boxW = Math.min(vw - pad * 2, 460);
    const ratio = v.videoHeight / Math.max(1, v.videoWidth);
    const boxH = Math.min(220, Math.max(120, Math.round(boxW * ratio)));
    try {
      ctx.save();
      drawRoundedRect(ctx, pad, cursorY, boxW, boxH, 14);
      ctx.clip();
      ctx.drawImage(v, pad, cursorY, boxW, boxH);
      ctx.restore();
      cursorY += boxH + 14;
    } catch {
      ctx.restore();
    }
  }

  // 4. Draw visible text cards / headings / messages from <main>
  const mainEl = document.querySelector("main") ?? document.body;
  const textBlocks: string[] = [];
  const candidates = mainEl.querySelectorAll("h1, h2, h3, article, [data-testid], p");
  const seen = new Set<string>();
  for (const el of candidates) {
    if (textBlocks.length >= 12) break;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0 || rect.bottom < 0 || rect.top > vh + 80) {
      continue;
    }
    const raw = (el.textContent ?? "").replace(/\s+/g, " ").trim();
    if (raw.length < 3 || seen.has(raw)) continue;
    seen.add(raw);
    textBlocks.push(raw.slice(0, 260));
  }

  if (textBlocks.length === 0) {
    textBlocks.push("BuddyX workspace active view.");
  }

  ctx.fillStyle = cardBg;
  const contentHeight = Math.max(160, vh - cursorY - pad);
  drawRoundedRect(ctx, pad, cursorY, vw - pad * 2, contentHeight, 16);
  ctx.fill();
  ctx.strokeStyle = "rgba(148, 163, 184, 0.25)";
  ctx.lineWidth = 1;
  ctx.stroke();

  let textY = cursorY + 28;
  const maxTextW = vw - pad * 2 - 36;
  for (let i = 0; i < textBlocks.length; i++) {
    const block = textBlocks[i]!;
    const isHeading = i === 0;
    ctx.fillStyle = isHeading ? accent : fgColor;
    ctx.font = isHeading
      ? "600 17px system-ui, -apple-system, sans-serif"
      : "400 14px system-ui, -apple-system, sans-serif";
    const lines = wrapLines(ctx, block, maxTextW, 3);
    for (const ln of lines) {
      if (textY > vh - pad - 18) break;
      ctx.fillText(ln, pad + 18, textY);
      textY += isHeading ? 24 : 20;
    }
    textY += 8;
    if (textY > vh - pad - 20) break;
  }

  return canvas;
}

export async function captureAppViewportToBlob(
  mimeType = "image/png",
  quality = 0.94,
): Promise<{ canvas: HTMLCanvasElement; blob: Blob }> {
  const canvas = renderAppViewportToCanvas();
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, mimeType, quality),
  );
  if (!blob) {
    throw new Error("Could not encode app view screenshot.");
  }
  return { canvas, blob };
}

export function createAppViewportVideoStream(fps = 12): {
  stream: MediaStream;
  stop: () => void;
} {
  const canvas = renderAppViewportToCanvas();
  const captureFn = (
    canvas as HTMLCanvasElement & { captureStream?: (frameRate?: number) => MediaStream }
  ).captureStream;

  if (typeof captureFn !== "function") {
    throw new Error("In-app canvas video recording is not supported in this browser.");
  }

  const stream = captureFn.call(canvas, fps);
  const timer = window.setInterval(
    () => {
      try {
        renderAppViewportToCanvas(canvas);
      } catch {
        // ignore repaint frame errors
      }
    },
    Math.max(80, Math.round(1000 / Math.max(4, fps))),
  );

  const stop = () => {
    window.clearInterval(timer);
    stream.getTracks().forEach((t) => {
      try {
        t.stop();
      } catch {
        // ignore
      }
    });
  };

  stream.getTracks()[0]?.addEventListener("ended", () => {
    window.clearInterval(timer);
  });

  return { stream, stop };
}
