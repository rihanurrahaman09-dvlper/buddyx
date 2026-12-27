export type FrameLumaSample = Uint8Array;

/**
 * Computes average normalized absolute brightness difference [0..1]
 * between two equal-length tiny grayscale frame samples so continuous
 * camera/screen guiding only triggers on meaningful scene changes.
 */
export function computeFrameDelta(
  prev: FrameLumaSample | null | undefined,
  next: FrameLumaSample | null | undefined,
): number {
  if (!prev || !next || prev.length === 0 || prev.length !== next.length) return 1;
  let diffSum = 0;
  for (let i = 0; i < prev.length; i++) {
    diffSum += Math.abs((prev[i] ?? 0) - (next[i] ?? 0));
  }
  return Number((diffSum / (prev.length * 255)).toFixed(4));
}

export function extractClipboardImageFile(
  clipboardData:
    | {
        items?: ArrayLike<{ type: string; kind?: string; getAsFile: () => File | null }>;
        files?: ArrayLike<File>;
      }
    | null
    | undefined,
): File | null {
  if (!clipboardData) return null;
  if (clipboardData.items) {
    for (let i = 0; i < clipboardData.items.length; i++) {
      const item = clipboardData.items[i];
      if (!item) continue;
      if (item.type.startsWith("image/")) {
        const file = item.getAsFile();
        if (file) return file;
      }
    }
  }
  if (clipboardData.files) {
    for (let i = 0; i < clipboardData.files.length; i++) {
      const file = clipboardData.files[i];
      if (file && file.type.startsWith("image/")) {
        return file;
      }
    }
  }
  return null;
}

export function buildImageAttachmentName(fileName: string | undefined, mimeType: string): string {
  const trimmed = fileName?.trim();
  if (trimmed) return trimmed.slice(0, 120);
  const ext = mimeType.split("/")[1]?.replace(/[^a-z0-9]/gi, "") || "png";
  return `pasted-image-${Date.now()}.${ext}`;
}

export async function readClipboardImageFromNavigator(): Promise<Blob | null> {
  if (typeof navigator === "undefined" || typeof navigator.clipboard?.read !== "function") {
    return null;
  }
  try {
    const items = await navigator.clipboard.read();
    for (const item of items) {
      const imageType = item.types.find((type) => type.startsWith("image/"));
      if (imageType) {
        return await item.getType(imageType);
      }
    }
    return null;
  } catch {
    return null;
  }
}

export function isScreenCaptureCanceled(error: unknown): boolean {
  const errName = error && typeof error === "object" && "name" in error ? String(error.name) : "";
  const errMsg =
    error && typeof error === "object" && "message" in error ? String(error.message) : "";
  const lower = `${errName} ${errMsg}`.toLowerCase();
  if (lower.includes("display-capture") || lower.includes("disallowed")) return false;
  return (
    errName === "AbortError" ||
    (errName === "NotAllowedError" &&
      (lower.includes("permission denied") ||
        lower.includes("cancel") ||
        lower.includes("dismiss")))
  );
}

export function formatCameraOrScreenError(error: unknown, source: "camera" | "screen"): string {
  const errName = error && typeof error === "object" && "name" in error ? String(error.name) : "";
  const errMsg =
    error && typeof error === "object" && "message" in error ? String(error.message) : "";
  const lower = `${errName} ${errMsg}`.toLowerCase();

  if (source === "screen") {
    if (
      lower.includes("display-capture") ||
      lower.includes("disallowed") ||
      lower.includes("security")
    ) {
      return "Screen share is blocked inside this embedded frame — paste a screenshot (Ctrl+V), choose a screenshot, or open in a full browser tab.";
    }
    if (lower.includes("notallowed") || lower.includes("permission") || lower.includes("abort")) {
      return "Screen share was canceled or blocked. You can paste a screenshot (Ctrl+V) or choose an image below.";
    }
    if (
      lower.includes("notsupported") ||
      lower.includes("not supported") ||
      lower.includes("notfound") ||
      lower.includes("unavailable")
    ) {
      return "Live screen capture isn't enabled in this window — use Paste Screen (Ctrl+V) or choose a screenshot below.";
    }
    return "Could not start live screen capture here — use Paste Screen (Ctrl+V) or choose a screenshot below.";
  }

  if (lower.includes("notallowed") || lower.includes("permission")) {
    return "Camera permission was denied. Allow camera access or snap a photo from the upload menu.";
  }
  if (lower.includes("notfound") || lower.includes("devices")) {
    return "No camera was detected on this device. You can paste a picture (Ctrl+V) or upload one.";
  }
  return "Could not access the camera right now — try pasting or attaching a picture instead.";
}
