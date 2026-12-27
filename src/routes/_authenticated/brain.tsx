import { useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  Brain,
  Clock,
  Download,
  GraduationCap,
  Headphones,
  MessageSquareOff,
  Pin,
  Plus,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { VoiceQuizModal } from "@/components/VoiceQuizModal";
import { downloadText } from "@/components/WorkspacePanels";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";
import { PrivacyGate } from "@/vision";
import { isVisibleMemoryTag } from "@/lib/knowledge-scope";
import { memoriesToMarkdown } from "@/lib/routines";
import { classifyStudyDeck } from "@/lib/study-sr";
import { changeWorkspace } from "@/lib/workspace.functions";
import {
  defaultSettings,
  formatTaggedMemory,
  parseTaggedMemory,
  settingsSchema,
  type MemoryTag,
} from "@/lib/workspace";

export const Route = createFileRoute("/_authenticated/brain")({
  head: () => ({ meta: [{ title: "Memory & Study — BuddyX" }] }),
  component: BrainPage,
});

function BrainPage() {
  const qc = useQueryClient();
  const change = useServerFn(changeWorkspace);

  const [tab, setTab] = useState<"memories" | "cards" | "cleanup">("memories");
  const [newMemory, setNewMemory] = useState("");
  const [newTag, setNewTag] = useState<MemoryTag>("PERMANENT");
  const [filterTag, setFilterTag] = useState<"ALL" | MemoryTag>("ALL");

  const [fromDt, setFromDt] = useState("");
  const [toDt, setToDt] = useState("");
  const [matchMsgText, setMatchMsgText] = useState("");
  const [selectedTopicId, setSelectedTopicId] = useState("all");

  const [subject, setSubject] = useState("Biology");
  const [cardIndex, setCardIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [voiceQuizOpen, setVoiceQuizOpen] = useState(false);

  const workspace = useQuery({
    queryKey: ["workspace"],
    queryFn: async () => {
      const r = await supabase.from("workspace_settings").select("settings").maybeSingle();
      if (r.error) throw r.error;
      return settingsSchema.parse(r.data?.settings ?? defaultSettings);
    },
  });

  const memories = useQuery({
    queryKey: ["memories"],
    queryFn: async () => {
      const r = await supabase
        .from("memories")
        .select("*")
        .order("created_at", { ascending: false });
      if (r.error) throw r.error;
      return r.data;
    },
  });

  const topics = useQuery({
    queryKey: ["topics"],
    queryFn: async () => {
      const r = await supabase
        .from("topics")
        .select("id,title,updated_at")
        .order("updated_at", { ascending: false });
      if (r.error) throw r.error;
      return r.data;
    },
  });

  const flashcards = useQuery({
    queryKey: ["flashcards"],
    queryFn: async () => {
      const r = await supabase.from("flashcards").select("*").order("created_at");
      if (r.error) throw r.error;
      return r.data;
    },
  });

  const settings = workspace.data ?? defaultSettings;
  const parsedMemories = (memories.data ?? [])
    .map((m) => ({
      ...m,
      ...parseTaggedMemory(m.content),
    }))
    .filter((m) => isVisibleMemoryTag(m.tag));
  const filteredMemories = parsedMemories.filter((m) => filterTag === "ALL" || m.tag === filterTag);

  const subjects = [...new Set((flashcards.data ?? []).map((c) => c.subject))];
  const activeSubject = subjects.includes(subject) ? subject : (subjects[0] ?? subject);
  const deck = (flashcards.data ?? []).filter(
    (c) => c.subject.toLowerCase() === activeSubject.toLowerCase(),
  );
  const deckStats = classifyStudyDeck(flashcards.data ?? [], settings.srProgress);
  const currentCard = deck[cardIndex % Math.max(1, deck.length)];

  async function addMemory(e: React.FormEvent) {
    e.preventDefault();
    if (!newMemory.trim()) return;
    const content = formatTaggedMemory(newTag, newMemory.trim());
    const r = await supabase.from("memories").insert({ content });
    if (r.error) {
      toast.error("Could not save memory.");
      return;
    }
    setNewMemory("");
    void qc.invalidateQueries({ queryKey: ["memories"] });
    toast.success("Memory saved!");
  }

  async function deleteTimeHistory(e: React.FormEvent) {
    e.preventDefault();
    if (!fromDt && !toDt && !matchMsgText.trim() && selectedTopicId === "all") {
      toast.error("Pick a time range, topic, or matching text first.");
      return;
    }
    let query = supabase.from("messages").select("id,content,created_at,topic_id");
    if (selectedTopicId !== "all") query = query.eq("topic_id", selectedTopicId);
    if (fromDt) query = query.gte("created_at", new Date(fromDt).toISOString());
    if (toDt) query = query.lte("created_at", new Date(toDt).toISOString());
    const { data, error } = await query;
    if (error) {
      toast.error("Could not inspect chat history.");
      return;
    }
    const needle = matchMsgText.trim().toLowerCase();
    const matched = (data ?? []).filter((m) => !needle || m.content.toLowerCase().includes(needle));
    if (!matched.length) {
      toast("No messages matched that filter.");
      return;
    }
    const del = await supabase
      .from("messages")
      .delete()
      .in(
        "id",
        matched.map((m) => m.id),
      );
    if (del.error) {
      toast.error("Could not delete selected history.");
      return;
    }
    void qc.invalidateQueries({ queryKey: ["messages"] });
    toast.success(`Deleted ${matched.length} message(s).`);
  }

  return (
    <div className="buddy-panel-enter flex min-h-0 flex-1 flex-col overflow-y-auto p-4 sm:p-6 md:p-8">
      <div className="mx-auto w-full max-w-3xl space-y-5">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b pb-3">
          <h1 className="flex items-center gap-2 font-display text-xl font-semibold sm:text-2xl">
            <Brain className="size-5 text-primary" /> Memory &amp; Brain
          </h1>
          <div className="inline-flex rounded-xl border bg-background/80 p-0.5">
            {(
              [
                ["memories", "Memories"],
                ["cards", "Study Cards"],
                ["cleanup", "Calibration & Cleanup"],
              ] as const
            ).map(([id, label]) => (
              <Button
                key={id}
                size="sm"
                variant={tab === id ? "default" : "ghost"}
                className="h-7 rounded-lg px-2.5 text-xs"
                onClick={() => setTab(id)}
              >
                {label}
              </Button>
            ))}
          </div>
        </header>

        {tab === "memories" && (
          <section className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap gap-1">
                {(["ALL", "PERMANENT", "ADVICE", "CHAT_LEARNED"] as const).map((t) => (
                  <Button
                    key={t}
                    size="sm"
                    variant={filterTag === t ? "default" : "outline"}
                    className="h-7 px-2.5 text-xs"
                    onClick={() => setFilterTag(t)}
                  >
                    {t === "ALL"
                      ? "All"
                      : t === "PERMANENT"
                        ? "Permanent"
                        : t === "ADVICE"
                          ? "Advice"
                          : "Learned"}
                  </Button>
                ))}
              </div>
              <Button
                size="sm"
                variant="ghost"
                className="h-7 px-2 text-xs"
                onClick={() =>
                  downloadText("buddyx-memories.md", memoriesToMarkdown(parsedMemories))
                }
              >
                <Download className="size-3.5" /> Export
              </Button>
            </div>

            <form
              onSubmit={(e) => void addMemory(e)}
              className="flex flex-wrap gap-2 rounded-2xl border bg-card/60 p-3"
            >
              <select
                aria-label="Memory category"
                value={newTag}
                onChange={(e) => setNewTag(e.target.value as MemoryTag)}
                className="h-9 rounded-md border bg-background px-2 text-xs font-medium"
              >
                <option value="PERMANENT">Permanent</option>
                <option value="ADVICE">Advice</option>
                <option value="CHAT_LEARNED">Chat Learned</option>
              </select>
              <Input
                className="min-w-44 flex-1"
                placeholder="Save a key fact, goal, or preference…"
                value={newMemory}
                onChange={(e) => setNewMemory(e.target.value)}
              />
              <Button type="submit" size="sm" disabled={!newMemory.trim()}>
                <Plus className="size-4" /> Save
              </Button>
            </form>

            <PrivacyGate title="Saved Memories">
              <div className="space-y-2">
                {filteredMemories.map((m) => (
                  <div
                    key={m.id}
                    className="flex items-start gap-2.5 rounded-xl border bg-card/50 px-3.5 py-2.5"
                  >
                    <Pin className="mt-0.5 size-3.5 shrink-0 text-primary" />
                    <div className="min-w-0 flex-1">
                      <span className="text-[10px] font-semibold uppercase tracking-wide text-primary">
                        {m.tag}
                      </span>
                      <p className="break-words text-sm">{m.text}</p>
                    </div>
                    <Button
                      size="icon"
                      variant="ghost"
                      className="size-7 shrink-0"
                      aria-label={`Delete memory ${m.text}`}
                      onClick={async () => {
                        await supabase.from("memories").delete().eq("id", m.id);
                        void qc.invalidateQueries({ queryKey: ["memories"] });
                      }}
                    >
                      <Trash2 className="size-3.5 text-destructive" />
                    </Button>
                  </div>
                ))}
                {filteredMemories.length === 0 && (
                  <p className="py-6 text-center text-xs text-muted-foreground">
                    No memories in this category yet.
                  </p>
                )}
              </div>
            </PrivacyGate>
          </section>
        )}

        {tab === "cards" && (
          <section className="space-y-4 rounded-2xl border bg-card/60 p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="flex items-center gap-2 font-display text-base font-semibold">
                  <GraduationCap className="size-4 text-primary" /> Flashcards
                </h2>
                <p className="text-xs tabular-nums text-muted-foreground">
                  {deckStats.dueCount} due · {deckStats.weakCount} weak · {deckStats.masteredCount}{" "}
                  mastered
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={(flashcards.data?.length ?? 0) === 0}
                  onClick={() => setVoiceQuizOpen(true)}
                >
                  <Headphones className="size-3.5 text-primary" /> Voice Quiz
                </Button>
                <Input
                  className="max-w-36"
                  aria-label="Flashcard subject"
                  value={activeSubject}
                  onChange={(e) => {
                    setSubject(e.target.value);
                    setCardIndex(0);
                    setFlipped(false);
                  }}
                />
              </div>
            </div>
            {currentCard ? (
              <div className="space-y-3 rounded-xl border bg-background/70 p-4">
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span>
                    Card {(cardIndex % deck.length) + 1} of {deck.length} · {currentCard.subject}
                  </span>
                  <Button
                    size="icon"
                    variant="ghost"
                    className="size-6"
                    aria-label="Delete flashcard"
                    onClick={async () => {
                      await supabase.from("flashcards").delete().eq("id", currentCard.id);
                      void qc.invalidateQueries({ queryKey: ["flashcards"] });
                    }}
                  >
                    <Trash2 className="size-3.5 text-destructive" />
                  </Button>
                </div>
                <p className="min-h-14 text-sm font-medium">
                  {flipped ? currentCard.answer : currentCard.question}
                </p>
                <div className="flex gap-2">
                  <Button size="sm" variant="outline" onClick={() => setFlipped(!flipped)}>
                    {flipped ? "Show question" : "Reveal answer"}
                  </Button>
                  <Button
                    size="sm"
                    onClick={() => {
                      setCardIndex((i) => i + 1);
                      setFlipped(false);
                    }}
                  >
                    Next card
                  </Button>
                </div>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">
                No flashcards for this subject yet. Ask BuddyX to generate study cards!
              </p>
            )}
          </section>
        )}

        {tab === "cleanup" && (
          <section className="space-y-5">
            <div className="space-y-3 rounded-2xl border bg-card/60 p-4">
              <h2 className="flex items-center gap-2 font-display text-sm font-semibold">
                <Clock className="size-4 text-primary" /> Alarm Lead Buffer
              </h2>
              <div className="flex items-center gap-3">
                <Label htmlFor="lead-mins" className="text-xs">
                  Remind earlier (minutes):
                </Label>
                <Input
                  id="lead-mins"
                  type="number"
                  min={0}
                  max={60}
                  className="w-24"
                  value={settings.aiCalibration.alarmLeadMinutes}
                  onChange={async (e) => {
                    const mins = Math.max(0, Math.min(60, Number(e.target.value) || 0));
                    await change({
                      data: {
                        settings: { aiCalibration: { alarmLeadMinutes: mins } },
                        undo: false,
                      },
                    });
                    void qc.invalidateQueries({ queryKey: ["workspace"] });
                  }}
                />
              </div>
            </div>

            <form
              onSubmit={(e) => void deleteTimeHistory(e)}
              className="space-y-3 rounded-2xl border bg-card/60 p-4"
            >
              <h2 className="flex items-center gap-2 font-display text-sm font-semibold">
                <MessageSquareOff className="size-4 text-destructive" /> Delete Chat History
              </h2>
              <div className="grid gap-2 sm:grid-cols-2">
                <Input
                  id="del-from"
                  aria-label="From time"
                  type="datetime-local"
                  value={fromDt}
                  onChange={(e) => setFromDt(e.target.value)}
                />
                <Input
                  id="del-to"
                  aria-label="To time"
                  type="datetime-local"
                  value={toDt}
                  onChange={(e) => setToDt(e.target.value)}
                />
              </div>
              <select
                aria-label="Filter topic for history deletion"
                value={selectedTopicId}
                onChange={(e) => setSelectedTopicId(e.target.value)}
                className="h-9 w-full rounded-md border bg-background px-2.5 text-sm"
              >
                <option value="all">All conversations</option>
                {topics.data?.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.title}
                  </option>
                ))}
              </select>
              <Input
                placeholder="Optional text inside messages to match…"
                value={matchMsgText}
                onChange={(e) => setMatchMsgText(e.target.value)}
              />
              <Button type="submit" variant="destructive" size="sm" className="w-full">
                Delete matching messages
              </Button>
            </form>
          </section>
        )}
      </div>

      <VoiceQuizModal
        open={voiceQuizOpen}
        onClose={() => setVoiceQuizOpen(false)}
        cards={flashcards.data ?? []}
        srProgress={settings.srProgress}
        onRateCard={async (cardId, nextEntry) => {
          await change({
            data: {
              settings: { srProgress: { [cardId]: nextEntry } },
              undo: false,
            },
          });
          void qc.invalidateQueries({ queryKey: ["workspace"] });
        }}
      />
    </div>
  );
}
