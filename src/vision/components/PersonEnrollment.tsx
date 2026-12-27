import { useState } from "react";
import {
  AlertTriangle,
  Camera,
  Check,
  Loader2,
  Pencil,
  RefreshCw,
  Trash2,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { FaceStorageStatus } from "../adapters/FaceStorageAdapter";
import { VISION_CONFIG } from "../config/vision.config";
import type { EnrollmentAngle, GenderHint, PublicPersonSummary } from "../types/person.types";

const QUICK_ANGLES: readonly EnrollmentAngle[] = ["straight", "left", "right"];

interface DraftSample {
  vector: Float32Array;
  angle: EnrollmentAngle;
  qualityScore: number;
}

export interface PersonEnrollmentProps {
  people: readonly PublicPersonSummary[];
  incompatibleProfileCount?: number;
  storageStatus: FaceStorageStatus;
  cameraActive?: boolean;
  embedderReady?: boolean;
  authorized?: boolean;
  onCapturePersonSample?: (opts?: {
    angle?: EnrollmentAngle;
  }) => Promise<{ ok: boolean; vector?: Float32Array; qualityScore?: number; error?: string }>;
  onSavePersonEnrollment?: (input: {
    personId?: string;
    name: string;
    relationship: string;
    consentConfirmed: boolean;
    genderHint?: GenderHint;
    samples: Array<{
      vector: Float32Array;
      angle: EnrollmentAngle | "single";
      qualityScore: number;
    }>;
  }) => Promise<{ ok: boolean; error?: string }>;
  onUpdatePerson: (input: {
    personId: string;
    name?: string;
    relationship?: string;
    genderHint?: GenderHint;
  }) => Promise<boolean>;
  onDeletePerson: (personId: string) => Promise<boolean>;
}

export function PersonEnrollment({
  people,
  incompatibleProfileCount = 0,
  storageStatus,
  cameraActive = false,
  embedderReady = false,
  authorized = true,
  onCapturePersonSample,
  onSavePersonEnrollment,
  onUpdatePerson,
  onDeletePerson,
}: PersonEnrollmentProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftName, setDraftName] = useState("");
  const [draftRel, setDraftRel] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [enrollOpen, setEnrollOpen] = useState(false);
  const [reenrollPerson, setReenrollPerson] = useState<PublicPersonSummary | null>(null);
  const [newName, setNewName] = useState("");
  const [newRel, setNewRel] = useState("Brother");
  const [newConsent, setNewConsent] = useState(false);
  const [newSamples, setNewSamples] = useState<DraftSample[]>([]);
  const [capturing, setCapturing] = useState(false);
  const [captureStep, setCaptureStep] = useState<string | null>(null);
  const [savingNew, setSavingNew] = useState(false);
  const [enrollMsg, setEnrollMsg] = useState<string | null>(null);
  const [enrollErr, setEnrollErr] = useState<string | null>(null);

  const canEnrollFromPanel = Boolean(onCapturePersonSample && onSavePersonEnrollment);

  function resetEnrollForm() {
    for (const s of newSamples) {
      s.vector.fill(0);
    }
    setNewSamples([]);
    setNewConsent(false);
    setNewName("");
    setNewRel("Brother");
    setReenrollPerson(null);
    setEnrollOpen(false);
    setCaptureStep(null);
    setEnrollMsg(null);
    setEnrollErr(null);
  }

  function openAddPerson() {
    resetEnrollForm();
    setEnrollOpen(true);
  }

  function openReenroll(person: PublicPersonSummary) {
    resetEnrollForm();
    setReenrollPerson(person);
    setNewName(person.name);
    setNewRel(person.relationship);
    setEnrollOpen(true);
  }

  async function handleQuickCapturePerson() {
    if (!onCapturePersonSample) return;
    if (!cameraActive || !embedderReady) {
      setEnrollErr(
        !cameraActive ? "Start the camera first." : "Recognition model is still loading.",
      );
      return;
    }
    setCapturing(true);
    setEnrollErr(null);
    setEnrollMsg(null);

    const collected: DraftSample[] = [];
    for (let i = 0; i < QUICK_ANGLES.length; i++) {
      const angle = QUICK_ANGLES[i]!;
      setCaptureStep(`Capturing ${i + 1}/3...`);
      if (i > 0) {
        await new Promise((r) => setTimeout(r, 550));
      }
      const res = await onCapturePersonSample({ angle });
      if (res.ok && res.vector) {
        collected.push({ vector: res.vector, angle, qualityScore: res.qualityScore ?? 0 });
      }
    }
    setCaptureStep(null);
    setCapturing(false);

    if (collected.length === 0) {
      setEnrollErr("No clear face found. Keep only this person in frame and retry.");
      return;
    }
    setNewSamples((prev) => {
      for (const s of prev) s.vector.fill(0);
      return collected;
    });
    setEnrollMsg(`Captured ${collected.length}/3 clear samples.`);
  }

  async function handleSaveNewPerson(e: React.FormEvent) {
    e.preventDefault();
    if (!onSavePersonEnrollment || !authorized || !newConsent || newSamples.length === 0) return;
    setSavingNew(true);
    setEnrollErr(null);
    setEnrollMsg(null);
    const res = await onSavePersonEnrollment({
      ...(reenrollPerson ? { personId: reenrollPerson.personId } : {}),
      name: newName.trim(),
      relationship: newRel.trim() || "Friend",
      consentConfirmed: newConsent,
      samples: newSamples,
    });
    setSavingNew(false);
    if (!res.ok) {
      setEnrollErr(res.error ?? "Could not save profile.");
      return;
    }
    resetEnrollForm();
  }

  function startEdit(person: PublicPersonSummary) {
    setEditingId(person.personId);
    setDraftName(person.name);
    setDraftRel(person.relationship);
    setConfirmDeleteId(null);
  }

  async function saveEdit(personId: string) {
    if (!draftName.trim()) return;
    setBusyId(personId);
    const ok = await onUpdatePerson({
      personId,
      name: draftName.trim(),
      relationship: draftRel.trim() || "Known",
    });
    setBusyId(null);
    if (ok) {
      setEditingId(null);
    }
  }

  async function removePerson(personId: string) {
    setBusyId(personId);
    await onDeletePerson(personId);
    setBusyId(null);
    setConfirmDeleteId(null);
  }

  return (
    <section
      className="space-y-2.5 rounded-2xl border border-border bg-card/60 p-3.5"
      data-testid="known-people-panel"
    >
      <div className="flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
          <Users className="size-4 text-primary" /> Saved People ({people.length})
        </h3>
        {canEnrollFromPanel && (
          <Button
            type="button"
            size="sm"
            variant="secondary"
            className="h-7 px-2 text-xs"
            disabled={!authorized}
            onClick={openAddPerson}
          >
            <UserPlus className="size-3.5" /> Add
          </Button>
        )}
      </div>

      {incompatibleProfileCount > 0 && (
        <div className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-2 text-[11px] text-amber-200">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-amber-400" />
          <p>{incompatibleProfileCount} older profile(s) need re-enrollment.</p>
        </div>
      )}

      {enrollOpen && canEnrollFromPanel && (
        <form
          onSubmit={(e) => void handleSaveNewPerson(e)}
          className="space-y-2.5 rounded-xl border border-primary/35 bg-primary/5 p-3"
        >
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-xs font-semibold text-foreground">
              {reenrollPerson ? `Re-enroll ${reenrollPerson.name}` : "Add person"}
            </h4>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-6 px-1.5 text-[11px]"
              onClick={resetEnrollForm}
            >
              <X className="size-3.5" />
            </Button>
          </div>

          <div className="grid gap-2">
            <div className="space-y-1">
              <Label htmlFor="add-person-name" className="text-[11px] text-muted-foreground">
                Name
              </Label>
              <Input
                id="add-person-name"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="e.g., Brother, Apu"
                className="h-8 text-xs"
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="add-person-rel" className="text-[11px] text-muted-foreground">
                Relationship
              </Label>
              <Input
                id="add-person-rel"
                value={newRel}
                onChange={(e) => setNewRel(e.target.value)}
                placeholder="Brother, Family, Friend"
                className="h-8 text-xs"
              />
            </div>
          </div>

          <Button
            type="button"
            size="sm"
            variant={newSamples.length > 0 ? "outline" : "secondary"}
            className="w-full"
            disabled={!cameraActive || !embedderReady || capturing}
            onClick={() => void handleQuickCapturePerson()}
          >
            {capturing ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <Camera className="size-3.5" />
            )}
            {capturing
              ? (captureStep ?? "Capturing...")
              : newSamples.length > 0
                ? `Retake (${newSamples.length}/3 ready)`
                : "Capture Face (3 quick snaps)"}
          </Button>

          <label className="flex cursor-pointer items-center gap-2 text-[11px] text-muted-foreground">
            <input
              type="checkbox"
              checked={newConsent}
              onChange={(e) => setNewConsent(e.target.checked)}
              className="size-3.5 accent-primary"
            />
            <span>Person consents to saving their separate profile.</span>
          </label>

          {enrollMsg && <p className="text-[11px] text-emerald-300">{enrollMsg}</p>}
          {enrollErr && (
            <p role="alert" className="text-[11px] text-red-400">
              {enrollErr}
            </p>
          )}

          <Button
            type="submit"
            size="sm"
            className="w-full"
            disabled={!newConsent || !newName.trim() || newSamples.length === 0 || savingNew}
          >
            {savingNew ? "Saving..." : "Save Person"}
          </Button>
        </form>
      )}

      {people.length === 0 ? (
        <p className="py-2 text-center text-[11px] text-muted-foreground">No faces saved yet.</p>
      ) : (
        <div className="space-y-1.5">
          {people.map((person) => {
            const isEditing = editingId === person.personId;
            const isConfirmingDelete = confirmDeleteId === person.personId;
            const busy = busyId === person.personId;
            const incompatible =
              person.modelId !== VISION_CONFIG.embeddingModel.id ||
              person.modelVersion !== VISION_CONFIG.embeddingModel.version;

            return (
              <div
                key={person.personId}
                className={`rounded-xl border px-2.5 py-2 ${
                  incompatible
                    ? "border-amber-500/40 bg-amber-500/5"
                    : "border-border/80 bg-background/50"
                }`}
              >
                {isEditing ? (
                  <div className="space-y-1.5">
                    <Input
                      value={draftName}
                      onChange={(e) => setDraftName(e.target.value)}
                      aria-label="Edit person name"
                      className="h-7 text-xs"
                    />
                    <Input
                      value={draftRel}
                      onChange={(e) => setDraftRel(e.target.value)}
                      aria-label="Edit relationship"
                      className="h-7 text-xs"
                    />
                    <div className="flex gap-1.5">
                      <Button
                        type="button"
                        size="sm"
                        className="h-6 px-2 text-[11px]"
                        disabled={busy || !draftName.trim()}
                        onClick={() => void saveEdit(person.personId)}
                      >
                        <Check className="size-3" /> Save
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-6 px-2 text-[11px]"
                        onClick={() => setEditingId(null)}
                      >
                        Cancel
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-xs font-medium text-foreground">
                          {person.name}
                        </span>
                        {person.isOwner && (
                          <span className="rounded bg-primary/15 px-1 py-0.5 text-[9px] font-medium text-primary">
                            Owner
                          </span>
                        )}
                      </div>
                      <p className="text-[10px] text-muted-foreground">
                        {person.relationship} · {person.embeddingCount}/
                        {VISION_CONFIG.adaptiveLearning.maxGallerySize} learned
                      </p>
                      <div className="mt-1 h-1 w-28 overflow-hidden rounded-full bg-border/60">
                        <div
                          className="h-full rounded-full bg-primary transition-all duration-300"
                          style={{
                            width: `${Math.min(
                              100,
                              Math.round(
                                (person.embeddingCount /
                                  Math.max(1, VISION_CONFIG.adaptiveLearning.maxGallerySize)) *
                                  100,
                              ),
                            )}%`,
                          }}
                        />
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-0.5">
                      {isConfirmingDelete ? (
                        <>
                          <Button
                            type="button"
                            size="sm"
                            variant="destructive"
                            className="h-6 px-2 text-[10px]"
                            disabled={busy || !authorized}
                            onClick={() => void removePerson(person.personId)}
                          >
                            Delete
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            className="h-6 px-1.5 text-[10px]"
                            onClick={() => setConfirmDeleteId(null)}
                          >
                            No
                          </Button>
                        </>
                      ) : (
                        <>
                          {canEnrollFromPanel && !person.isOwner && (
                            <Button
                              type="button"
                              size="icon"
                              variant="ghost"
                              className="size-6"
                              aria-label={`Re-enroll ${person.name}`}
                              disabled={busy}
                              onClick={() => openReenroll(person)}
                            >
                              <RefreshCw className="size-3" />
                            </Button>
                          )}
                          <Button
                            type="button"
                            size="icon"
                            variant="ghost"
                            className="size-6"
                            aria-label={`Edit ${person.name}`}
                            disabled={busy || !authorized}
                            onClick={() => startEdit(person)}
                          >
                            <Pencil className="size-3" />
                          </Button>
                          <Button
                            type="button"
                            size="icon"
                            variant="ghost"
                            className="size-6 text-destructive hover:text-destructive"
                            aria-label={`Delete ${person.name}`}
                            disabled={busy || !authorized}
                            onClick={() => setConfirmDeleteId(person.personId)}
                          >
                            <Trash2 className="size-3" />
                          </Button>
                        </>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      <p className="text-[10px] text-muted-foreground">
        {storageStatus.persistentEncryptionActive
          ? "Saved encrypted in this browser — persists across refreshes."
          : "Session memory only (fail-closed)."}
      </p>
    </section>
  );
}
