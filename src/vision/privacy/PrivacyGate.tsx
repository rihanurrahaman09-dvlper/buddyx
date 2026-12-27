import type { ReactNode } from "react";
import { EyeOff, ShieldAlert } from "lucide-react";
import { usePrivacyGate } from "../hooks/usePrivacyGate";

export interface PrivacyGateProps {
  children: ReactNode;
  className?: string;
  title?: string;
}

/**
 * Reusable Privacy Gate wrapper for explicitly designated sensitive/private panels.
 *
 * SECURITY GUARANTEES:
 * - Unmounts sensitive children completely when `sensitiveDataVisible === false` so no
 *   private text leaks through hidden CSS, previews, or accessibility trees.
 * - Fails closed if rendered outside `<VisionProvider>`.
 * - Complements (never replaces) Supabase authentication and authorization.
 */
export function PrivacyGate({ children, className = "", title }: PrivacyGateProps) {
  const gate = usePrivacyGate();

  if (gate.sensitiveDataVisible) {
    return <>{children}</>;
  }

  const isCritical =
    gate.ruleApplied === "RULE_H_CAMERA_ERROR" ||
    gate.ruleApplied === "RULE_UNAUTHENTICATED" ||
    gate.ruleApplied === "RULE_D_UNKNOWN_PRESENT" ||
    gate.ruleApplied === "RULE_E_NON_OWNER_PRESENT" ||
    gate.ruleApplied === "RULE_F_OWNER_AND_OTHER";

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="privacy-gate-mask"
      data-privacy-rule={gate.ruleApplied}
      className={`flex flex-col items-center justify-center rounded-2xl border px-6 py-8 text-center ${
        isCritical ? "border-red-500/35 bg-red-500/5" : "border-amber-500/35 bg-amber-500/5"
      } ${className}`}
    >
      <div
        className={`mb-3 flex size-11 items-center justify-center rounded-full border ${
          isCritical
            ? "border-red-500/40 bg-red-500/10 text-red-400"
            : "border-amber-500/40 bg-amber-500/10 text-amber-400"
        }`}
      >
        {isCritical ? <ShieldAlert className="size-5" /> : <EyeOff className="size-5" />}
      </div>
      <p className="text-sm font-semibold text-foreground">
        {title ? `${title}: Private information is hidden` : "Private information is hidden"}
      </p>
      <p className="mt-1 max-w-sm text-xs text-muted-foreground">
        Only the verified owner can view sensitive information.
      </p>
    </div>
  );
}
