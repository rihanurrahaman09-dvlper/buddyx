import type { VisionError } from "../types/vision.types";

export interface CameraAcquisitionResult {
  ok: true;
  stream: MediaStream;
  deviceLabel: string | null;
  facingMode: "user" | "environment" | "unknown";
  width: number;
  height: number;
}

export interface CameraFailureResult {
  ok: false;
  error: VisionError;
}

export type StartCameraResult = CameraAcquisitionResult | CameraFailureResult;

function isRestrictedIframe(): boolean {
  try {
    return typeof window !== "undefined" && window.self !== window.top;
  } catch {
    return true;
  }
}

export function classifyCameraError(err: unknown): VisionError {
  const name =
    err && typeof err === "object" && "name" in err ? String((err as { name: unknown }).name) : "";
  const message =
    err && typeof err === "object" && "message" in err
      ? String((err as { message: unknown }).message)
      : String(err ?? "");

  if (name === "NotAllowedError" || name === "PermissionDeniedError") {
    return {
      code: isRestrictedIframe() ? "SANDBOXED_PREVIEW" : "PERMISSION_DENIED",
      message: isRestrictedIframe()
        ? "Camera detection unavailable in this embedded preview. Open the app in a full browser tab and allow camera access."
        : "Camera permission was denied. Allow camera access in your browser settings and try again.",
      detail: message,
    };
  }
  if (name === "NotFoundError" || name === "DevicesNotFoundError") {
    return {
      code: "DEVICE_NOT_FOUND",
      message: "No camera hardware was detected on this device.",
      detail: message,
    };
  }
  if (name === "NotReadableError" || name === "TrackStartError") {
    return {
      code: "DEVICE_IN_USE",
      message: "Your camera is currently busy in another application or tab.",
      detail: message,
    };
  }
  if (name === "SecurityError") {
    return {
      code: "SANDBOXED_PREVIEW",
      message: "Camera access requires a secure HTTPS context or localhost.",
      detail: message,
    };
  }
  return {
    code: "UNKNOWN_CAMERA_ERROR",
    message: "Camera detection unavailable. Could not start the video stream.",
    detail: message,
  };
}

/**
 * Requests a front-facing video-only camera stream with minimum permissions.
 * MUST ONLY be called from an explicit user action ("Start Camera").
 */
export async function requestFrontCameraStream(options?: {
  deviceId?: string;
}): Promise<StartCameraResult> {
  if (
    typeof navigator === "undefined" ||
    !navigator.mediaDevices ||
    typeof navigator.mediaDevices.getUserMedia !== "function"
  ) {
    return {
      ok: false,
      error: {
        code: "UNSUPPORTED_BROWSER",
        message: "Camera detection unavailable: this browser does not support getUserMedia.",
      },
    };
  }

  const videoConstraints: MediaTrackConstraints = options?.deviceId
    ? {
        deviceId: { exact: options.deviceId },
        width: { ideal: 1280, min: 320 },
        height: { ideal: 720, min: 240 },
      }
    : {
        facingMode: { ideal: "user" },
        width: { ideal: 1280, min: 320 },
        height: { ideal: 720, min: 240 },
      };

  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: videoConstraints,
      audio: false,
    });

    const track = stream.getVideoTracks()[0];
    const settings = track?.getSettings?.() ?? {};
    const facing =
      settings.facingMode === "user" || settings.facingMode === "environment"
        ? settings.facingMode
        : "unknown";

    return {
      ok: true,
      stream,
      deviceLabel: track?.label || null,
      facingMode: facing,
      width: settings.width ?? 0,
      height: settings.height ?? 0,
    };
  } catch (err) {
    return {
      ok: false,
      error: classifyCameraError(err),
    };
  }
}

export function stopCameraStream(stream: MediaStream | null): void {
  if (!stream) return;
  for (const track of stream.getTracks()) {
    try {
      track.stop();
    } catch {
      // Ignore already-stopped track errors during cleanup.
    }
  }
}
