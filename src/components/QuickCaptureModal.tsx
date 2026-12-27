import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Mic, MicOff, Plus, X, Zap } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useBuddyVoice } from "@/contexts/LiveVoiceContext";
import { supabase } from "@/integrations/supabase/client";
import { enqueueOfflineTask } from "@/lib/offline-store";

type BrowserSpeechRec = {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
};

export function QuickCaptureModal() {
  const qc = useQueryClient();
  const { quickCaptureOpen, setQuickCaptureOpen, isOnline } = useBuddyVoice();
  const [title, setTitle] = useState("");
  const [day, setDay] = useState(() => new Date().toLocaleDateString("en-CA"));
  const [saving, setSaving] = useState(false);
  const [listening, setListening] = useState(false);
  const recRef = useRef<BrowserSpeechRec | null>(null);

  if (!quickCaptureOpen) return null;

  function toggleVoiceNote() {
    if (listening && recRef.current) {
      recRef.current.stop();
      setListening(false);
      return;
    }
    const w = window as unknown as {
      SpeechRecognition?: new () => BrowserSpeechRec;
      webkitSpeechRecognition?: new () => BrowserSpeechRec;
    };
    const Rec = w.SpeechRecognition ?? w.webkitSpeechRecognition;
    if (!Rec) {
      toast.error("Voice dictation isn't available in this browser.");
      return;
    }
    const rec = new Rec();
    rec.continuous = false;
    rec.interimResults = false;
    rec.lang = "en-US";
    rec.onresult = (event) => {
      const spoken = Array.from(
        { length: event.results.length },
        (_, i) => event.results[i]?.[0]?.transcript ?? "",
      )
        .join(" ")
        .trim();
      if (spoken) {
        setTitle((prev) => (prev.trim() ? `${prev.trim()} ${spoken}` : spoken));
      }
    };
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);
    recRef.current = rec;
    setListening(true);
    rec.start();
  }

  async function saveQuickTask(e: React.FormEvent) {
    e.preventDefault();
    const clean = title.trim();
    if (!clean || saving) return;
    setSaving(true);
    try {
      if (!isOnline) {
        enqueueOfflineTask({ title: clean, day });
        toast.success(`Saved offline for ${day} — will sync automatically.`);
      } else {
        const res = await supabase.from("planner_tasks").insert({ title: clean, day });
        if (res.error) throw res.error;
        await qc.invalidateQueries({ queryKey: ["planner"] });
        await qc.invalidateQueries({ queryKey: ["planner-overview"] });
        toast.success(`Added "${clean}" to Planner (${day})`);
      }
      setTitle("");
      setQuickCaptureOpen(false);
    } catch {
      enqueueOfflineTask({ title: clean, day });
      toast.info(`Saved to offline queue for ${day}.`);
      setTitle("");
      setQuickCaptureOpen(false);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="quick-capture-heading"
      className="fixed inset-0 z-[95] grid place-items-center bg-background/75 p-4 backdrop-blur-sm"
    >
      <div className="buddy-panel-enter w-full max-w-md space-y-4 rounded-2xl border bg-card p-5 shadow-glow">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Zap className="size-4 text-primary" />
            <h2 id="quick-capture-heading" className="font-display text-lg font-semibold">
              Quick-Capture Task
            </h2>
          </div>
          <Button
            size="icon"
            variant="ghost"
            aria-label="Close quick capture"
            onClick={() => setQuickCaptureOpen(false)}
          >
            <X className="size-4" />
          </Button>
        </div>

        <p className="text-xs text-muted-foreground">
          Drop a quick task or voice note straight into your Daily Planner (shortcut: Alt + B).
        </p>

        <form onSubmit={(e) => void saveQuickTask(e)} className="space-y-3">
          <div className="flex gap-2">
            <Input
              autoFocus
              aria-label="Quick task title"
              placeholder="e.g. Revise physics formulas at 6pm"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
            <Button
              type="button"
              size="icon"
              variant={listening ? "destructive" : "outline"}
              aria-label={listening ? "Stop voice capture" : "Speak quick task"}
              onClick={toggleVoiceNote}
            >
              {listening ? <MicOff className="size-4" /> : <Mic className="size-4" />}
            </Button>
          </div>
          <div className="flex items-center justify-between gap-2">
            <Input
              type="date"
              aria-label="Quick task date"
              value={day}
              onChange={(e) => setDay(e.target.value)}
              className="w-40"
            />
            <Button type="submit" disabled={!title.trim() || saving}>
              <Plus className="size-4" /> {saving ? "Saving…" : "Save to Planner"}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
