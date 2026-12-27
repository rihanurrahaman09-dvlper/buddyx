export type CameraStatus =
  "idle" | "requesting" | "active" | "stopping" | "permission_denied" | "unavailable" | "error";

export type VisionErrorCode =
  | "PERMISSION_DENIED"
  | "DEVICE_NOT_FOUND"
  | "DEVICE_IN_USE"
  | "UNSUPPORTED_BROWSER"
  | "SANDBOXED_PREVIEW"
  | "WASM_INIT_FAILED"
  | "MODEL_LOAD_FAILED"
  | "UNKNOWN_CAMERA_ERROR";

export interface VisionError {
  code: VisionErrorCode;
  message: string;
  detail?: string;
}

export interface VisionModelHealth {
  detector: "idle" | "loading" | "ready" | "unavailable";
  landmarker: "idle" | "loading" | "ready" | "unavailable";
  embedder: "idle" | "loading" | "ready" | "unavailable";
  detectorMessage?: string;
  embedderMessage?: string;
}

export interface VisionCameraState {
  status: CameraStatus;
  consentGranted: boolean;
  error: VisionError | null;
  deviceLabel: string | null;
  facingMode: "user" | "environment" | "unknown";
  width: number;
  height: number;
}
