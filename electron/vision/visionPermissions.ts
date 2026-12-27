/**
 * Narrow camera permission handlers and restrictive CSP helper for Electron Vision.
 *
 * SECURITY GUARANTEES:
 * - Only allows video camera requests from explicitly trusted app origins.
 * - Never grants microphone/audio permissions through this handler.
 * - Never grants camera access to external websites or arbitrary WebContentsView tabs.
 * - Preserves non-camera permission behavior by delegating to `fallbackHandler` when provided.
 */

export interface VisionPermissionDetailsLike {
  mediaTypes?: readonly string[];
  requestingUrl?: string;
}

export interface VisionSessionLike {
  setPermissionRequestHandler: (
    handler:
      | ((
          webContents: unknown,
          permission: string,
          callback: (permissionGranted: boolean) => void,
          details?: VisionPermissionDetailsLike,
        ) => void)
      | null,
  ) => void;
  setPermissionCheckHandler?: (
    handler:
      | ((
          webContents: unknown,
          permission: string,
          requestingOrigin: string,
          details?: VisionPermissionDetailsLike,
        ) => boolean)
      | null,
  ) => void;
}

function normalizeOrigin(rawUrl: string | undefined): string | null {
  if (!rawUrl || typeof rawUrl !== "string") return null;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol === "file:") return "file://";
    return parsed.origin.toLowerCase();
  } catch {
    return null;
  }
}

export function isTrustedVisionOrigin(
  rawUrl: string | undefined,
  trustedOrigins: readonly string[],
): boolean {
  const origin = normalizeOrigin(rawUrl);
  if (!origin) return false;
  return trustedOrigins.some((allowed) => normalizeOrigin(allowed) === origin);
}

function isVideoOnlyMediaRequest(details?: VisionPermissionDetailsLike): boolean {
  const mediaTypes = details?.mediaTypes;
  if (!Array.isArray(mediaTypes) || mediaTypes.length === 0) return false;
  const hasVideo = mediaTypes.includes("video");
  const hasAudio = mediaTypes.includes("audio");
  return hasVideo && !hasAudio;
}

export interface InstallVisionCameraPermissionsParams {
  session: VisionSessionLike;
  trustedOrigins: readonly string[];
  /**
   * Optional fallback for non-camera permissions (e.g., notifications, clipboard, fullscreen)
   * so unrelated desktop app functionality is preserved untouched.
   */
  fallbackPermissionRequestHandler?: (
    webContents: unknown,
    permission: string,
    callback: (permissionGranted: boolean) => void,
    details?: VisionPermissionDetailsLike,
  ) => void;
  fallbackPermissionCheckHandler?: (
    webContents: unknown,
    permission: string,
    requestingOrigin: string,
    details?: VisionPermissionDetailsLike,
  ) => boolean;
}

export function installVisionCameraPermissions(params: InstallVisionCameraPermissionsParams): {
  dispose: () => void;
} {
  const { session, trustedOrigins } = params;

  session.setPermissionRequestHandler((webContents, permission, callback, details) => {
    if (permission === "media") {
      const originAllowed = isTrustedVisionOrigin(details?.requestingUrl, trustedOrigins);
      const videoOnly = isVideoOnlyMediaRequest(details);
      if (originAllowed && videoOnly) {
        callback(true);
        return;
      }
      // Explicitly deny microphone/audio requests or untrusted origins for Vision camera access.
      if (params.fallbackPermissionRequestHandler) {
        params.fallbackPermissionRequestHandler(webContents, permission, callback, details);
        return;
      }
      callback(false);
      return;
    }

    if (params.fallbackPermissionRequestHandler) {
      params.fallbackPermissionRequestHandler(webContents, permission, callback, details);
      return;
    }
    callback(false);
  });

  if (session.setPermissionCheckHandler) {
    session.setPermissionCheckHandler((webContents, permission, requestingOrigin, details) => {
      if (permission === "media") {
        const originAllowed = isTrustedVisionOrigin(
          requestingOrigin || details?.requestingUrl,
          trustedOrigins,
        );
        const videoOnly = isVideoOnlyMediaRequest(details);
        if (originAllowed && videoOnly) return true;
        if (params.fallbackPermissionCheckHandler) {
          return params.fallbackPermissionCheckHandler(
            webContents,
            permission,
            requestingOrigin,
            details,
          );
        }
        return false;
      }
      if (params.fallbackPermissionCheckHandler) {
        return params.fallbackPermissionCheckHandler(
          webContents,
          permission,
          requestingOrigin,
          details,
        );
      }
      return false;
    });
  }

  return {
    dispose: () => {
      session.setPermissionRequestHandler(null);
      session.setPermissionCheckHandler?.(null);
    },
  };
}

/**
 * Generates a restrictive CSP compatible with MediaPipe/ONNX WebAssembly without
 * disabling webSecurity or allowing arbitrary remote code execution.
 */
export function getVisionContentSecurityPolicy(
  options: {
    supabaseOrigin?: string;
    allowExternalModelFallback?: boolean;
    assetScheme?: string;
  } = {},
): string {
  const assetSrc = options.assetScheme ? `${options.assetScheme}:` : "";
  const supabaseSrc = options.supabaseOrigin ? (normalizeOrigin(options.supabaseOrigin) ?? "") : "";
  const modelOrigins = options.allowExternalModelFallback
    ? "https://cdn.jsdelivr.net https://storage.googleapis.com https://huggingface.co"
    : "";

  const connectSrc = ["'self'", assetSrc, supabaseSrc, modelOrigins].filter(Boolean).join(" ");
  const scriptSrc = [
    "'self'",
    "'wasm-unsafe-eval'",
    assetSrc,
    options.allowExternalModelFallback ? "https://cdn.jsdelivr.net" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return [
    "default-src 'self'",
    `script-src ${scriptSrc}`,
    `connect-src ${connectSrc}`,
    `img-src 'self' data: blob: ${assetSrc}`.trim(),
    "media-src 'self' mediastream: blob:",
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
}
