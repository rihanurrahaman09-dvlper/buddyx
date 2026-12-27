import { ShieldAlert, ShieldCheck, ShieldOff, ShieldQuestion } from "lucide-react";
import type { PrivacyPolicyResult } from "../privacy/privacyPolicy";

export interface PrivacyStatusProps {
  privacy: PrivacyPolicyResult;
}

export function PrivacyStatus({ privacy }: PrivacyStatusProps) {
  let tone = "border-border bg-card/60 text-muted-foreground";
  let Icon = ShieldOff;
  let heading = "Privacy Gate: Inactive (Camera Off)";

  if (privacy.ruleApplied === "RULE_C_VERIFIED_OWNER_ALONE") {
    tone = "border-emerald-500/45 bg-emerald-500/10 text-emerald-300";
    Icon = ShieldCheck;
    heading = "Privacy Gate: Verified Owner Alone";
  } else if (
    privacy.ruleApplied === "RULE_H_CAMERA_ERROR" ||
    privacy.ruleApplied === "RULE_UNAUTHENTICATED" ||
    privacy.ruleApplied === "RULE_D_UNKNOWN_PRESENT" ||
    privacy.ruleApplied === "RULE_E_NON_OWNER_PRESENT" ||
    privacy.ruleApplied === "RULE_F_OWNER_AND_OTHER"
  ) {
    tone = "border-red-500/45 bg-red-500/10 text-red-300";
    Icon = ShieldAlert;
    heading = "Privacy Gate: Sensitive Data Locked";
  } else if (privacy.cameraEnabled) {
    tone = "border-amber-500/45 bg-amber-500/10 text-amber-300";
    Icon = ShieldQuestion;
    heading = "Privacy Gate: Verification Pending";
  }

  return (
    <section
      className={`rounded-2xl border p-4 ${tone}`}
      data-testid="privacy-status-panel"
      data-privacy-rule={privacy.ruleApplied}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <Icon className="mt-0.5 size-5 shrink-0" />
          <div>
            <h3 className="text-sm font-semibold text-foreground">{heading}</h3>
            <p className="mt-0.5 text-xs text-muted-foreground">{privacy.reason}</p>
          </div>
        </div>
        <span className="shrink-0 rounded border border-current/30 bg-background/50 px-2 py-0.5 font-mono text-[10px] font-medium">
          {privacy.ruleApplied}
        </span>
      </div>

      <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1 text-[11px] sm:grid-cols-3">
        <div>
          <dt className="text-muted-foreground">Camera</dt>
          <dd className="font-medium text-foreground">{privacy.cameraEnabled ? "ON" : "OFF"}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Owner Present</dt>
          <dd className="font-medium text-foreground">{privacy.ownerPresent ? "Yes" : "No"}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Owner Verified</dt>
          <dd className="font-medium text-foreground">{privacy.ownerVerified ? "Yes" : "No"}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Unknown Present</dt>
          <dd className="font-medium text-foreground">{privacy.unknownPresent ? "Yes" : "No"}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Non-Owner Present</dt>
          <dd className="font-medium text-foreground">{privacy.nonOwnerPresent ? "Yes" : "No"}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Sensitive Visible</dt>
          <dd className="font-medium text-foreground">
            {privacy.sensitiveDataVisible ? "Visible" : "Hidden"}
          </dd>
        </div>
      </dl>
    </section>
  );
}
