import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Check, X } from "lucide-react";
import { toast } from "sonner";
import { getCurrentFirebaseUser } from "@/lib/firebase-auth";
import { updateUserProfile } from "@/lib/firebase-profile";
import { changeWorkspace } from "@/lib/workspace.functions";
import type { BotGender, WorkspaceSettings } from "@/lib/workspace";
import { BuddyAvatar } from "./BuddyAvatar";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Label } from "./ui/label";

export function OnboardingModal({
  settings,
  initialName,
  onClose,
}: {
  settings: WorkspaceSettings;
  initialName: string;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const change = useServerFn(changeWorkspace);
  const [name, setName] = useState(initialName);
  const [className, setClassName] = useState(settings.userInfo.className);
  const [goals, setGoals] = useState(settings.userInfo.goals);
  const [botGender, setBotGender] = useState<BotGender>(settings.botGender);
  const [busy, setBusy] = useState(false);

  async function skip() {
    setBusy(true);
    try {
      await change({
        data: { settings: { userInfo: { onboardingDone: true } }, undo: false },
      });
      await qc.invalidateQueries({ queryKey: ["workspace"] });
      onClose();
    } catch {
      onClose();
    } finally {
      setBusy(false);
    }
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const user = getCurrentFirebaseUser();
      if (user && name.trim()) {
        await updateUserProfile(user.uid, {
          name: name.trim(),
          nickname: name.trim().split(" ")[0] ?? name.trim(),
        }).catch(() => {});
      }
      await change({
        data: {
          settings: {
            botGender,
            userInfo: {
              className: className.trim(),
              goals: goals.trim(),
              onboardingDone: true,
            },
          },
          undo: false,
        },
      });
      await qc.invalidateQueries();
      toast.success("BuddyX personalized!");
      onClose();
    } catch {
      toast.error("Could not save details right now.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-background/85 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="onboarding-title"
    >
      <div className="buddy-panel-enter w-full max-w-md rounded-2xl border border-primary/30 bg-card p-5 shadow-glow">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="size-12 shrink-0 overflow-hidden rounded-xl border bg-background/70 p-0.5">
              <BuddyAvatar
                state="listening"
                gender={botGender}
                avatarKind={settings.avatarKind}
                animeCharacterId={settings.animeCharacterId}
                robotStyle={settings.robotStyle}
                robotColor={settings.robotColor}
                className="!h-full !w-full"
              />
            </div>
            <div>
              <h2 id="onboarding-title" className="font-display text-lg font-semibold">
                Meet BuddyX
              </h2>
              <p className="text-xs text-muted-foreground">
                Quick optional details so answers fit you better.
              </p>
            </div>
          </div>
          <Button
            size="icon"
            variant="ghost"
            aria-label="Skip personalization"
            onClick={() => void skip()}
          >
            <X className="size-4" />
          </Button>
        </div>

        <form className="mt-4 space-y-3" onSubmit={(e) => void save(e)}>
          <div className="space-y-1">
            <Label htmlFor="ob-name">Your name</Label>
            <Input
              id="ob-name"
              placeholder="e.g. Alex"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>

          <div className="space-y-1">
            <Label htmlFor="ob-class">Class, school, or role</Label>
            <Input
              id="ob-class"
              placeholder="e.g. Class 11 · Computer Science"
              value={className}
              onChange={(e) => setClassName(e.target.value)}
            />
          </div>

          <div className="space-y-1">
            <Label htmlFor="ob-goals">Main goal right now</Label>
            <Input
              id="ob-goals"
              placeholder="e.g. Math revision & 6 AM wake-up"
              value={goals}
              onChange={(e) => setGoals(e.target.value)}
            />
          </div>

          <div className="space-y-1.5">
            <Label>Companion voice style</Label>
            <div className="grid grid-cols-3 gap-2">
              {(["neutral", "male", "female"] as const).map((g) => (
                <Button
                  key={g}
                  type="button"
                  size="sm"
                  variant={botGender === g ? "default" : "outline"}
                  onClick={() => setBotGender(g)}
                >
                  {g === "neutral" ? "Neutral" : g === "male" ? "Male" : "Female"}
                </Button>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={() => void skip()}
            >
              Skip
            </Button>
            <Button type="submit" size="sm" disabled={busy}>
              <Check className="size-4" /> Save &amp; start
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
