import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import {
  CheckCircle2,
  Eye,
  EyeOff,
  Lock,
  RefreshCw,
  ScanFace,
  SwitchCamera,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useOptionalVisionContext } from "../context/VisionContext";
import type { TrackedFace } from "../types/face.types";
import { FaceOverlay } from "./FaceOverlay";

export interface InlineCameraFacePanelProps {
  stream: MediaStream;
  facingMode: "user" | "environment";
  onFlipCamera: () => void;
  onStopCamera: () => void;
  compact?: boolean;
  /** Optional ref mirror so parent components can keep reading live video frames for Gemini Live. */
  videoRefCallback?: (el: HTMLVideoElement | null) => void;
}

function isUnknownTrack(track: TrackedFace): boolean {
  return (
    track.confirmed &&
    track.match.state !== "HIGH_CONFIDENCE_MATCH" &&
    track.match.state !== "LOW_QUALITY_FACE"
  );
}

/**
 * Embedded live multi-face AR recognition panel rendered directly inside BuddyX's own camera.
 * Shares the exact same VisionContext MediaPipe Full-Range + 478-pt Mesh + SFace pipeline,
 * with pixel-locked object-cover projection, live landmark constellation, match % readout,
 * and 3-frame burst enrollment for instant rock-solid recognition of every new face.
 */
export function InlineCameraFacePanel({
  stream,
  facingMode,
  onFlipCamera,
  onStopCamera,
  compact = false,
  videoRefCallback,
}: InlineCameraFacePanelProps) {
  const vision = useOptionalVisionContext();
  const videoElRef = useRef<HTMLVideoElement | null>(null);
  const [videoNode, setVideoNode] = useState<HTMLVideoElement | null>(null);
  const [showLandmarks, setShowLandmarks] = useState(true);
  const [enrollingTrackId, setEnrollingTrackId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [relationship, setRelationship] = useState("Friend");
  const [consent, setConsent] = useState(false);
  const [saving, setSaving] = useState(false);
  const [captureProgress, setCaptureProgress] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [scanningPulse, setScanningPulse] = useState(false);

  const attachExternalCamera = vision?.attachExternalCamera;

  useEffect(() => {
    const el = videoElRef.current;
    if (!el) return;
    setVideoNode(el);
    if (el.srcObject !== stream) {
      el.srcObject = stream;
    }
    void el.play().catch(() => {});
    videoRefCallback?.(el);
    if (attachExternalCamera) {
      void attachExternalCamera(el, stream);
    }
    return () => {
      videoRefCallback?.(null);
      if (attachExternalCamera) {
        void attachExternalCamera(null, null);
      }
    };
  }, [attachExternalCamera, stream, videoRefCallback]);

  const tracks = useMemo(() => vision?.tracks ?? [], [vision?.tracks]);
  const unknownTracks = useMemo(() => tracks.filter(isUnknownTrack), [tracks]);
  const matchedCount = useMemo(
    () => tracks.filter((t) => t.match.state === "HIGH_CONFIDENCE_MATCH").length,
    [tracks],
  );
  const ownerProfile = vision?.ownerProfile ?? null;
  const ownerEditAuthorized = vision?.ownerEditAuthorized ?? false;
  const mirrored = facingMode === "user";

  const statusText = useMemo(() => {
    if (!vision) return "Live Cam";
    if (vision.modelHealth.detector === "loading") return "Loading Face AI…";
    if (vision.modelHealth.detector === "unavailable") return "Detector offline";
    if (vision.modelHealth.embedder === "loading") return "Loading SFace…";
    if (tracks.length === 0) return "Ready · Scan face";
    if (matchedCount === tracks.length) {
      return `${matchedCount} recognized`;
    }
    if (unknownTracks.length > 0) {
      return `${tracks.length} faces · ${unknownTracks.length} new`;
    }
    return `${tracks.length} scanning…`;
  }, [matchedCount, tracks.length, unknownTracks.length, vision]);

  const handleRecognizeNow = () => {
    if (!vision) return;
    setScanningPulse(true);
    setFeedback(null);
    vision.recheckTracks();
    setTimeout(() => setScanningPulse(false), 700);
  };

  const openEnroll = (trackId: string) => {
    setEnrollingTrackId(trackId);
    setName("");
    setRelationship("Friend");
    setConsent(false);
    setCaptureProgress(null);
    setFeedback(null);
  };

  const closeEnroll = () => {
    setEnrollingTrackId(null);
    setName("");
    setConsent(false);
    setCaptureProgress(null);
    setFeedback(null);
  };

  const handleSaveNewFace = async () => {
    if (!vision || !enrollingTrackId) return;
    const cleanName = name.trim();
    if (!cleanName) {
      setFeedback({ kind: "error", text: "Enter a name first." });
      return;
    }
    if (!consent) {
      setFeedback({ kind: "error", text: "Please confirm permission to save this face." });
      return;
    }
    setSaving(true);
    setFeedback(null);
    try {
      // Smart 3-sample burst capture with flip-TTA for instant rock-solid recognition.
      const captured: Array<{
        vector: Float32Array;
        angle: "straight" | "left" | "right" | "single";
        qualityScore: number;
      }> = [];
      const maxBurst = 3;

      for (let i = 0; i < maxBurst; i++) {
        setCaptureProgress(`Capturing ${i + 1}/${maxBurst}…`);
        const sample = await vision.capturePersonSample({ trackId: enrollingTrackId });
        if (sample.ok && sample.vector) {
          captured.push({
            vector: sample.vector,
            angle: i === 0 ? "straight" : i === 1 ? "left" : "right",
            qualityScore: sample.qualityScore ?? 0.5,
          });
        } else if (i === 0) {
          setFeedback({ kind: "error", text: sample.error ?? "Hold face steady and try again." });
          return;
        }
        if (i < maxBurst - 1) {
          await new Promise((r) => setTimeout(r, 180));
        }
      }

      if (captured.length === 0) {
        setFeedback({ kind: "error", text: "Could not capture a clear face sample." });
        return;
      }

      setCaptureProgress("Saving profile…");
      const saved = await vision.savePersonEnrollment({
        name: cleanName,
        relationship: relationship.trim() || "Friend",
        consentConfirmed: true,
        samples: captured.length === 1 ? [{ ...captured[0]!, angle: "single" }] : captured,
      });
      for (const s of captured) s.vector.fill(0);
      if (!saved.ok) {
        setFeedback({ kind: "error", text: saved.error ?? "Could not save this face." });
        return;
      }
      vision.recheckTracks();
      setFeedback({
        kind: "ok",
        text: `Saved ${cleanName} (${captured.length} sample${captured.length === 1 ? "" : "s"}). Recognizing now.`,
      });
      setEnrollingTrackId(null);
      setName("");
      setConsent(false);
    } finally {
      setCaptureProgress(null);
      setSaving(false);
    }
  };

  return (
    <div
      data-testid="inline-camera-face-panel"
      className={`w-full overflow-hidden rounded-2xl border border-primary/35 bg-card/95 text-left shadow-lg ${
        compact ? "p-2" : "max-w-lg p-2.5"
      }`}
    >
      <div
        className={`relative w-full overflow-hidden rounded-xl border border-border/70 bg-black ${
          compact ? "aspect-[4/3]" : "aspect-video"
        }`}
      >
        <video
          ref={videoElRef}
          autoPlay
          playsInline
          muted
          className={`size-full object-cover ${mirrored ? "-scale-x-100" : ""}`}
        />

        {vision && (
          <FaceOverlay
            faces={tracks}
            ownerVerified={vision.ownerVerification.ownerVerified}
            mirrored={mirrored}
            showDebugScore={vision.debugScores}
            showLandmarks={showLandmarks}
            videoEl={videoNode}
            fit="cover"
          />
        )}

        {/* Top HUD bar */}
        <div className="pointer-events-none absolute inset-x-2 top-2 flex items-center justify-between gap-1.5">
          <div className="flex items-center gap-1.5">
            <span className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-black/70 px-1.5 py-0.5 text-[10px] font-semibold text-white backdrop-blur-sm">
              <span className="size-1.5 animate-pulse rounded-full bg-red-500 shadow-[0_0_6px_rgba(239,68,68,0.9)]" />
              Live
            </span>
            {tracks.length > 0 && (
              <span className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-black/70 px-1.5 py-0.5 text-[10px] font-medium text-white backdrop-blur-sm">
                <Users className="size-2.5 text-primary" />
                {tracks.length}
              </span>
            )}
          </div>
          <span className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-black/70 px-2 py-0.5 text-[10px] font-medium text-white backdrop-blur-sm">
            <ScanFace className="size-3 text-emerald-400" />
            {statusText}
          </span>
        </div>

        {/* Bottom quick controls */}
        <div className="absolute right-2 bottom-2 flex items-center gap-1">
          <Button
            type="button"
            size="sm"
            variant="secondary"
            className="h-6 rounded-lg border border-white/10 bg-black/70 px-1.5 text-[10px] text-white backdrop-blur-sm hover:bg-black/85"
            onClick={() => setShowLandmarks((v) => !v)}
            title={showLandmarks ? "Hide face mesh dots" : "Show face mesh dots"}
            aria-label={showLandmarks ? "Hide face mesh" : "Show face mesh"}
          >
            {showLandmarks ? (
              <Eye className="size-3 text-emerald-300" />
            ) : (
              <EyeOff className="size-3" />
            )}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            className="h-6 rounded-lg border border-white/10 bg-black/70 px-2 text-[10px] text-white backdrop-blur-sm hover:bg-black/85"
            onClick={onFlipCamera}
            aria-label="Switch front or back camera"
          >
            <SwitchCamera className="size-3" />
            {facingMode === "user" ? "Front" : "Rear"}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            className="h-6 rounded-lg border border-red-500/35 bg-black/70 px-2 text-[10px] text-red-300 backdrop-blur-sm hover:bg-red-500/20"
            onClick={onStopCamera}
          >
            Stop
          </Button>
        </div>
      </div>

      {/* Multi-face live roster chips */}
      {tracks.length > 0 && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5" data-testid="inline-face-chips">
          {tracks.map((track) => {
            const matched = track.match.state === "HIGH_CONFIDENCE_MATCH";
            const unknown = isUnknownTrack(track);
            const pct =
              track.match.similarity !== null && track.match.similarity > 0
                ? `${Math.round(Math.min(1, track.match.similarity) * 100)}%`
                : null;
            return (
              <div
                key={track.trackId}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors ${
                  matched && track.match.isOwner
                    ? "border-emerald-500/45 bg-emerald-500/12 text-emerald-200"
                    : matched
                      ? "border-sky-500/45 bg-sky-500/12 text-sky-200"
                      : unknown
                        ? "border-amber-500/45 bg-amber-500/12 text-amber-200"
                        : "border-border bg-background/60 text-muted-foreground"
                }`}
              >
                <span
                  className={`size-1.5 rounded-full ${
                    matched && track.match.isOwner
                      ? "bg-emerald-400"
                      : matched
                        ? "bg-sky-400"
                        : unknown
                          ? "bg-amber-400"
                          : "bg-zinc-400 animate-pulse"
                  }`}
                />
                <span className="max-w-36 truncate">
                  {matched
                    ? `${track.match.personName ?? track.label}${track.match.isOwner ? " · Owner" : ""}`
                    : track.label}
                </span>
                {matched && pct && <span className="font-mono text-[10px] opacity-85">{pct}</span>}
                {unknown && (
                  <button
                    type="button"
                    className="inline-flex items-center gap-0.5 rounded bg-primary/25 px-1.5 py-0.5 text-[10px] font-semibold text-primary hover:bg-primary/35"
                    onClick={() => openEnroll(track.trackId)}
                  >
                    <UserPlus className="size-2.5" /> Add
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}

      {vision && (unknownTracks.length > 0 || tracks.length > 0) && (
        <div className="mt-2 flex flex-wrap items-center justify-between gap-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-7 rounded-lg px-2 text-[11px]"
              onClick={handleRecognizeNow}
            >
              <RefreshCw className={`size-3 ${scanningPulse ? "animate-spin" : ""}`} />
              Recognize
            </Button>
            {unknownTracks[0] && !enrollingTrackId && (
              <Button
                type="button"
                size="sm"
                className="h-7 rounded-lg px-2 text-[11px]"
                onClick={() => openEnroll(unknownTracks[0]!.trackId)}
              >
                <UserPlus className="size-3" />
                Add new face
              </Button>
            )}
          </div>
          {ownerProfile && !ownerEditAuthorized && (
            <Link
              to="/vision"
              className="inline-flex items-center gap-1 text-[10px] font-medium text-amber-300 hover:underline"
            >
              <Lock className="size-3" /> Unlock owner
            </Link>
          )}
        </div>
      )}

      {feedback && (
        <p
          className={`mt-1.5 flex items-center gap-1 text-[11px] ${
            feedback.kind === "ok" ? "text-emerald-300" : "text-amber-300"
          }`}
        >
          {feedback.kind === "ok" && <CheckCircle2 className="size-3 shrink-0" />}
          <span>{feedback.text}</span>
        </p>
      )}

      {enrollingTrackId && vision && (
        <div
          data-testid="inline-enroll-form"
          className="mt-2 space-y-2 rounded-xl border border-primary/30 bg-background/85 p-2.5"
        >
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] font-semibold text-foreground">
              Save new face ({enrollingTrackId})
            </p>
            <button
              type="button"
              className="rounded p-0.5 text-muted-foreground hover:text-foreground"
              aria-label="Close add face form"
              onClick={closeEnroll}
            >
              <X className="size-3.5" />
            </button>
          </div>

          {ownerProfile && !ownerEditAuthorized ? (
            <div className="space-y-2 text-[11px] text-amber-200">
              <p className="flex items-start gap-1.5">
                <Lock className="mt-0.5 size-3.5 shrink-0" />
                <span>
                  Unlock with {ownerProfile.name}&apos;s face first (look at the camera or open
                  Vision settings) to save new people.
                </span>
              </p>
              <Button type="button" size="sm" variant="outline" className="h-7 text-[11px]" asChild>
                <Link to="/vision">Open Face Settings</Link>
              </Button>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-1.5">
                <Input
                  placeholder="Name"
                  aria-label="Person name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="h-8 text-xs"
                />
                <Input
                  placeholder="Relation (Friend)"
                  aria-label="Relationship"
                  value={relationship}
                  onChange={(e) => setRelationship(e.target.value)}
                  className="h-8 text-xs"
                />
              </div>
              <label className="flex items-start gap-1.5 text-[10px] text-muted-foreground">
                <input
                  type="checkbox"
                  checked={consent}
                  onChange={(e) => setConsent(e.target.checked)}
                  className="mt-0.5 size-3 accent-primary"
                />
                <span>
                  I confirm permission to save this face on my device (3-frame HD capture).
                </span>
              </label>
              <div className="flex items-center justify-end gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-7 text-[11px]"
                  onClick={closeEnroll}
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  size="sm"
                  disabled={saving}
                  className="h-7 text-[11px]"
                  onClick={() => void handleSaveNewFace()}
                >
                  {saving ? (captureProgress ?? "Saving…") : "Capture & Save"}
                </Button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
