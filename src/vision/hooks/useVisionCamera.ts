import { useCallback, useEffect, useRef, useState } from "react";
import { requestFrontCameraStream, stopCameraStream } from "../services/cameraService";
import type { VisionCameraState, VisionError } from "../types/vision.types";

const INITIAL_CAMERA_STATE: VisionCameraState = {
  status: "idle",
  consentGranted: false,
  error: null,
  deviceLabel: null,
  facingMode: "unknown",
  width: 0,
  height: 0,
};

/**
 * Manages explicit user-initiated camera activation and complete teardown.
 * NEVER calls `getUserMedia()` automatically on mount or startup.
 */
export interface UseVisionCameraOptions {
  onTrackEnded?: () => void;
}

export function useVisionCamera(options?: UseVisionCameraOptions) {
  const [cameraState, setCameraState] = useState<VisionCameraState>(INITIAL_CAMERA_STATE);
  const [stream, setStream] = useState<MediaStream | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const mountedRef = useRef(true);
  const onTrackEndedRef = useRef<(() => void) | undefined>(options?.onTrackEnded);
  const endedCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    onTrackEndedRef.current = options?.onTrackEnded;
  }, [options?.onTrackEnded]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      endedCleanupRef.current?.();
      endedCleanupRef.current = null;
      stopCameraStream(streamRef.current);
      streamRef.current = null;
    };
  }, []);

  const startCamera = useCallback(
    async (consentConfirmed: boolean, deviceId?: string): Promise<boolean> => {
      if (!consentConfirmed) {
        return false;
      }
      if (streamRef.current) {
        return true;
      }

      setCameraState((prev) => ({
        ...prev,
        status: "requesting",
        consentGranted: true,
        error: null,
      }));

      const result = await requestFrontCameraStream(deviceId ? { deviceId } : undefined);
      if (!mountedRef.current) {
        if (result.ok) stopCameraStream(result.stream);
        return false;
      }

      if (!result.ok) {
        setCameraState({
          status: result.error.code === "PERMISSION_DENIED" ? "permission_denied" : "unavailable",
          consentGranted: false,
          error: result.error,
          deviceLabel: null,
          facingMode: "unknown",
          width: 0,
          height: 0,
        });
        return false;
      }

      // Listen for physical camera disconnect so PrivacyGate locks immediately (Rule H).
      endedCleanupRef.current?.();
      const videoTrack = result.stream.getVideoTracks()[0];
      if (videoTrack && typeof videoTrack.addEventListener === "function") {
        const handleEnded = () => {
          stopCameraStream(streamRef.current);
          streamRef.current = null;
          if (mountedRef.current) {
            setStream(null);
            setCameraState({
              status: "error",
              consentGranted: false,
              error: {
                code: "DEVICE_NOT_FOUND",
                message: "Camera detection unavailable: camera disconnected.",
              },
              deviceLabel: null,
              facingMode: "unknown",
              width: 0,
              height: 0,
            });
          }
          onTrackEndedRef.current?.();
        };
        videoTrack.addEventListener("ended", handleEnded);
        endedCleanupRef.current = () => videoTrack.removeEventListener("ended", handleEnded);
      }

      streamRef.current = result.stream;
      setStream(result.stream);
      setCameraState({
        status: "active",
        consentGranted: true,
        error: null,
        deviceLabel: result.deviceLabel,
        facingMode: result.facingMode,
        width: result.width,
        height: result.height,
      });
      return true;
    },
    [],
  );

  const stopCamera = useCallback(() => {
    endedCleanupRef.current?.();
    endedCleanupRef.current = null;
    stopCameraStream(streamRef.current);
    streamRef.current = null;
    if (mountedRef.current) {
      setStream(null);
      setCameraState(INITIAL_CAMERA_STATE);
    }
  }, []);

  const reportError = useCallback((error: VisionError) => {
    if (!mountedRef.current) return;
    setCameraState((prev) => ({
      ...prev,
      status: "error",
      error,
    }));
  }, []);

  return {
    cameraState,
    stream,
    streamRef,
    startCamera,
    stopCamera,
    reportError,
  };
}
