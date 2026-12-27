import { CameraOff, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { VisionError } from "../types/vision.types";

export interface CameraUnavailableProps {
  error: VisionError | null;
  onRetry: () => void;
}

export function CameraUnavailable({ error, onRetry }: CameraUnavailableProps) {
  return (
    <div
      role="alert"
      data-testid="camera-unavailable"
      className="flex min-h-[260px] flex-col items-center justify-center rounded-2xl border border-red-500/35 bg-red-500/5 px-6 py-10 text-center"
    >
      <div className="mb-3 flex size-12 items-center justify-center rounded-full border border-red-500/40 bg-red-500/10 text-red-400">
        <CameraOff className="size-6" />
      </div>
      <h3 className="text-base font-semibold text-foreground">Camera detection unavailable</h3>
      <p className="mt-1.5 max-w-md text-xs leading-relaxed text-muted-foreground">
        {error?.message ??
          "Camera permissions were denied, hardware is unavailable, or detection models could not load in this environment."}
      </p>
      <Button type="button" variant="outline" size="sm" className="mt-4" onClick={onRetry}>
        <RotateCcw className="size-3.5" /> Retry
      </Button>
    </div>
  );
}
