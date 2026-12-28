import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  BookOpen,
  Download,
  ExternalLink,
  FileText,
  GraduationCap,
  Image as ImageIcon,
  Maximize2,
  Music,
  Play,
  Send,
  Sparkles,
  Trash2,
  Video,
  Volume2,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { MediaPlayer } from "@/components/MediaPlayer";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { downloadText, readAloud } from "@/components/WorkspacePanels";
import { useBuddyVoice } from "@/contexts/LiveVoiceContext";
import { studyLibraryAction } from "@/lib/companion.functions";
import { resolveLocalLibraryBlobUrl } from "@/lib/firestore-client";
import { classifyLibraryItem, type LibraryCategory } from "@/lib/media-library";
import { speakWithBuddyVoice } from "@/lib/voice-tts";
import { safeMediaUrl } from "@/lib/workspace";

export type LibraryRow = {
  id: string;
  title: string;
  kind: string;
  content: string;
  url: string;
  folder_id: string | null;
  storage_type?: "text" | "link" | "local-cache";
  local_blob_id?: string | null;
  mime_type?: string | null;
  byte_size?: number | null;
  created_at: string;
};

export function LibraryCategoryTabs({
  active,
  counts,
  onChange,
}: {
  active: LibraryCategory;
  counts: Record<LibraryCategory, number>;
  onChange: (cat: LibraryCategory) => void;
}) {
  const tabs: Array<{
    id: LibraryCategory;
    label: string;
  }> = [
    { id: "all", label: "All" },
    { id: "image", label: "Images" },
    { id: "audio", label: "Audio" },
    { id: "video", label: "Video" },
    { id: "pdf", label: "PDF" },
    { id: "other", label: "Notes & Links" },
  ];

  return (
    <div
      role="tablist"
      aria-label="Filter library media type"
      className="flex flex-wrap items-center gap-1.5"
    >
      {tabs.map((tab) => {
        const selected = active === tab.id;
        return (
          <button
            key={tab.id}
            role="tab"
            type="button"
            aria-selected={selected}
            onClick={() => onChange(tab.id)}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors ${
              selected
                ? "border-primary bg-primary text-primary-foreground shadow-sm"
                : "bg-card/70 text-foreground/80 hover:bg-accent/70"
            }`}
          >
            <span>{tab.label}</span>
            <span
              className={`rounded-md px-1.5 py-0.5 text-[10px] tabular-nums ${
                selected
                  ? "bg-primary-foreground/20 text-primary-foreground"
                  : "bg-muted text-muted-foreground"
              }`}
            >
              {counts[tab.id]}
            </span>
          </button>
        );
      })}
    </div>
  );
}

export function LibraryItemCard({
  item,
  large,
  onDelete,
}: {
  item: LibraryRow;
  large: boolean;
  onDelete: (id: string) => void;
}) {
  const qc = useQueryClient();
  const runStudy = useServerFn(studyLibraryAction);
  const voiceCtx = useBuddyVoice();
  const itemKind = classifyLibraryItem(item);
  const [localUrl, setLocalUrl] = useState<string>("");
  const isLocalBlob = item.storage_type === "local-cache" && Boolean(item.local_blob_id);

  useEffect(() => {
    if (!isLocalBlob || !item.local_blob_id) {
      setLocalUrl("");
      return;
    }
    let active = true;
    let objectUrl: string | null = null;
    void resolveLocalLibraryBlobUrl(item.local_blob_id)
      .then((resolved) => {
        if (!active) {
          if (resolved) URL.revokeObjectURL(resolved);
          return;
        }
        objectUrl = resolved;
        setLocalUrl(resolved ?? "");
      })
      .catch(() => {
        if (active) setLocalUrl("");
      });
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [isLocalBlob, item.local_blob_id]);

  const effectiveUrl = isLocalBlob ? localUrl : item.url;
  const safe = isLocalBlob ? localUrl : safeMediaUrl(item.url);

  const [studyOpen, setStudyOpen] = useState(false);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [question, setQuestion] = useState("");
  const [studyBusy, setStudyBusy] = useState(false);
  const [studyAnswer, setStudyAnswer] = useState("");
  const [quizCards, setQuizCards] = useState<Array<{ question: string; answer: string }>>([]);

  const badgeLabel =
    itemKind === "image"
      ? "PNG"
      : itemKind === "audio"
        ? "Audio"
        : itemKind === "video"
          ? "Video"
          : itemKind === "pdf"
            ? "PDF"
            : itemKind === "link"
              ? "Link"
              : "Note";

  const imageDownloadName = /\.(png|jpe?g|webp|gif)$/i.test(item.title)
    ? item.title
    : `${item.title}.png`;
  const mediaDownloadName = /\.(webm|mp4|mov|mp3|m4a|ogg|wav)$/i.test(item.title)
    ? item.title
    : `${item.title}.webm`;

  const supportsRag = itemKind === "pdf" || itemKind === "note" || itemKind === "link";

  async function invokeStudy(mode: "summarize" | "quiz" | "ask", listenAloud = false) {
    if (!voiceCtx.isOnline) {
      toast.info("BuddyX needs an internet connection to analyze library documents.");
      return;
    }
    if (mode === "ask" && !question.trim()) return;
    setStudyOpen(true);
    setStudyBusy(true);
    try {
      const res = await runStudy({
        data: {
          itemId: item.id,
          mode,
          ...(mode === "ask" ? { question: question.trim() } : {}),
          saveFlashcards: true,
        },
      });
      setStudyAnswer(res.answer);
      if (res.cards.length > 0) {
        setQuizCards(res.cards);
        await qc.invalidateQueries({ queryKey: ["flashcards"] });
        toast.success(`Saved ${res.savedCount} flashcards to Brain Voice Quiz!`);
      }
      if (mode === "ask") setQuestion("");
      if (listenAloud) {
        speakWithBuddyVoice(res.answer, {
          gender: voiceCtx.avatarGender,
          volumePercent: voiceCtx.robotVolume,
          tuning: voiceCtx.voiceTuning,
          language: voiceCtx.preferredLanguage,
        });
      }
    } catch {
      toast.error("Could not analyze this library item right now.");
    } finally {
      setStudyBusy(false);
    }
  }

  return (
    <article className="space-y-2.5 rounded-2xl border bg-card/70 p-4">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 space-y-1">
          <span className="inline-flex items-center gap-1 rounded-md bg-muted px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
            {itemKind === "image" && <ImageIcon className="size-3 text-primary" />}
            {itemKind === "audio" && <Music className="size-3 text-primary" />}
            {itemKind === "video" && <Video className="size-3 text-primary" />}
            {itemKind === "pdf" && <FileText className="size-3 text-primary" />}
            {badgeLabel}
          </span>
          <h3 className="min-w-0 break-words font-semibold">{item.title}</h3>
        </div>
        <Button
          size="icon"
          variant="ghost"
          className="size-7 shrink-0"
          aria-label={`Delete ${item.title}`}
          onClick={() => onDelete(item.id)}
        >
          <Trash2 className="size-4 text-destructive" />
        </Button>
      </div>

      {isLocalBlob && (
        <p className="rounded-lg border border-border/60 bg-muted/40 px-2.5 py-1.5 text-[11px] text-muted-foreground">
          {localUrl
            ? "Stored locally on this device only (IndexedDB) — does not sync across devices."
            : "Local file not found on this device (binary files stay in the browser where uploaded)."}
        </p>
      )}

      {itemKind === "image" ? (
        <div className="space-y-2.5">
          {safe ? (
            <button
              type="button"
              onClick={() => setLightboxOpen(true)}
              className="group relative block w-full overflow-hidden rounded-xl border bg-black/25 text-left"
              aria-label={`Preview ${item.title}`}
            >
              <img
                src={safe}
                alt={item.title}
                className="max-h-64 w-full cursor-zoom-in object-contain transition-transform duration-200 group-hover:scale-[1.01]"
              />
            </button>
          ) : (
            <p className="text-sm text-muted-foreground">{item.content || "Image unavailable."}</p>
          )}
          <div className="flex flex-wrap gap-1.5">
            {safe && (
              <>
                <Button size="sm" variant="outline" onClick={() => setLightboxOpen(true)}>
                  <Maximize2 className="size-3.5" /> Preview
                </Button>
                <Button size="sm" variant="outline" asChild>
                  <a href={safe} download={imageDownloadName}>
                    <Download className="size-3.5" /> Download PNG
                  </a>
                </Button>
              </>
            )}
          </div>
          {lightboxOpen && safe && (
            <div
              role="dialog"
              aria-modal="true"
              aria-label={item.title}
              className="fixed inset-0 z-[120] flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
              onClick={() => setLightboxOpen(false)}
            >
              <div
                className="relative flex max-h-[90vh] max-w-5xl flex-col gap-3 rounded-2xl border bg-card p-4 shadow-2xl"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="flex items-center justify-between gap-3">
                  <p className="truncate text-sm font-semibold">{item.title}</p>
                  <div className="flex items-center gap-2">
                    <Button size="sm" variant="outline" asChild>
                      <a href={safe} download={imageDownloadName}>
                        <Download className="size-3.5" /> Download PNG
                      </a>
                    </Button>
                    <Button
                      size="icon"
                      variant="ghost"
                      className="size-8"
                      aria-label="Close preview"
                      onClick={() => setLightboxOpen(false)}
                    >
                      <X className="size-4" />
                    </Button>
                  </div>
                </div>
                <img
                  src={safe}
                  alt={item.title}
                  className="max-h-[76vh] w-auto max-w-full rounded-xl bg-black/40 object-contain"
                />
              </div>
            </div>
          )}
        </div>
      ) : itemKind === "pdf" ? (
        <div className="space-y-2.5">
          {safe && (
            <iframe
              title={item.title}
              src={safe}
              className="h-64 w-full rounded-xl border bg-background"
            />
          )}
          <div className="flex flex-wrap gap-1.5">
            {safe && (
              <Button size="sm" variant="outline" asChild>
                <a
                  href={safe}
                  download={item.title.endsWith(".pdf") ? item.title : `${item.title}.pdf`}
                >
                  <Download className="size-3.5" /> Download PDF
                </a>
              </Button>
            )}
            {safe && !safe.startsWith("data:") && (
              <Button size="sm" variant="ghost" asChild>
                <a href={safe} target="_blank" rel="noreferrer">
                  <ExternalLink className="size-3.5" /> Open PDF
                </a>
              </Button>
            )}
          </div>
        </div>
      ) : itemKind === "note" ? (
        <>
          <p className="line-clamp-4 whitespace-pre-wrap break-words text-sm text-muted-foreground">
            {item.content}
          </p>
          <div className="flex flex-wrap gap-1.5">
            <Button size="sm" variant="ghost" onClick={() => readAloud(item.content)}>
              <Volume2 className="size-3.5" /> Read
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => downloadText(`${item.title}.txt`, item.content)}
            >
              <Download className="size-3.5" /> Download
            </Button>
          </div>
        </>
      ) : itemKind === "link" ? (
        <a
          href={safe}
          target="_blank"
          rel="noreferrer"
          className="break-all text-sm text-primary underline"
        >
          {item.url}
        </a>
      ) : (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              size="sm"
              variant="outline"
              disabled={!effectiveUrl}
              onClick={() =>
                voiceCtx.setActiveMedia({
                  query: item.title,
                  media: itemKind === "audio" ? "music" : "video",
                  url: effectiveUrl,
                })
              }
            >
              {itemKind === "audio" ? (
                <Music className="size-3.5" />
              ) : (
                <Play className="size-3.5" />
              )}
              Play in corner dock
            </Button>
            {safe && (
              <Button size="sm" variant="ghost" asChild>
                <a href={safe} download={mediaDownloadName}>
                  <Download className="size-3.5" /> Download
                </a>
              </Button>
            )}
          </div>
          {effectiveUrl && (
            <MediaPlayer
              url={effectiveUrl}
              title={item.title}
              kind={itemKind === "audio" ? "music" : "video"}
              large={large}
              volume={voiceCtx.mediaVolume}
              onVolumeChange={voiceCtx.setMediaVolume}
            />
          )}
        </div>
      )}

      {supportsRag && (
        <div className="space-y-2 border-t pt-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              size="sm"
              variant="outline"
              className="h-7 px-2.5 text-xs"
              disabled={studyBusy}
              onClick={() => void invokeStudy("summarize", true)}
            >
              <Sparkles className="size-3 text-primary" /> Summarize &amp; Listen
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="h-7 px-2.5 text-xs"
              disabled={studyBusy}
              onClick={() => void invokeStudy("quiz", true)}
            >
              <GraduationCap className="size-3 text-primary" /> Quiz Me
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="h-7 px-2.5 text-xs"
              onClick={() => setStudyOpen((v) => !v)}
            >
              <BookOpen className="size-3" /> Ask
            </Button>
          </div>

          {studyOpen && (
            <div className="space-y-2 rounded-xl border bg-background/70 p-3 text-xs">
              <form
                className="flex gap-1.5"
                onSubmit={(e) => {
                  e.preventDefault();
                  void invokeStudy("ask", false);
                }}
              >
                <Input
                  className="h-8 text-xs"
                  aria-label={`Ask BuddyX about ${item.title}`}
                  placeholder={`Ask BuddyX about ${item.title}…`}
                  value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                />
                <Button
                  type="submit"
                  size="icon"
                  className="size-8 shrink-0"
                  disabled={studyBusy || !question.trim()}
                  aria-label="Send document question"
                >
                  <Send className="size-3.5" />
                </Button>
              </form>

              {studyBusy && (
                <p className="text-muted-foreground">BuddyX is reading “{item.title}”…</p>
              )}

              {studyAnswer && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-primary">BuddyX Study Answer</span>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-6 px-2 text-[11px]"
                      onClick={() =>
                        speakWithBuddyVoice(studyAnswer, {
                          gender: voiceCtx.avatarGender,
                          volumePercent: voiceCtx.robotVolume,
                          tuning: voiceCtx.voiceTuning,
                          language: voiceCtx.preferredLanguage,
                        })
                      }
                    >
                      <Volume2 className="size-3" /> Listen
                    </Button>
                  </div>
                  <p className="whitespace-pre-wrap leading-relaxed text-foreground/90">
                    {studyAnswer}
                  </p>
                </div>
              )}

              {quizCards.length > 0 && (
                <div className="space-y-1 border-t pt-2">
                  <p className="font-semibold text-primary">
                    {quizCards.length} Flashcards Saved (Practice in Brain → Voice Quiz)
                  </p>
                  {quizCards.slice(0, 3).map((c, idx) => (
                    <div key={idx} className="rounded-lg border bg-card/60 p-2">
                      <p className="font-medium">Q: {c.question}</p>
                      <p className="text-muted-foreground">A: {c.answer}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </article>
  );
}
