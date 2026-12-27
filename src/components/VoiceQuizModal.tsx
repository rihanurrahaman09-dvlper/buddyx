import { useEffect, useRef, useState } from "react";
import { Eye, EyeOff, GraduationCap, Mic, MicOff, Volume2, X } from "lucide-react";
import { toast } from "sonner";
import { BuddyLogo } from "@/components/BuddyLogo";
import { Button } from "@/components/ui/button";
import { useBuddyVoice } from "@/contexts/LiveVoiceContext";
import { classifyStudyDeck, scheduleCardReview, type ReviewRating } from "@/lib/study-sr";
import { speakWithBuddyVoice } from "@/lib/voice-tts";
import type { CardSrEntry } from "@/lib/workspace";

type FlashcardRow = {
  id: string;
  subject: string;
  question: string;
  answer: string;
  created_at?: string;
};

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

export function VoiceQuizModal({
  open,
  onClose,
  cards,
  srProgress,
  onRateCard,
}: {
  open: boolean;
  onClose: () => void;
  cards: readonly FlashcardRow[];
  srProgress: Record<string, CardSrEntry>;
  onRateCard: (cardId: string, nextEntry: CardSrEntry) => Promise<void> | void;
}) {
  const { avatarGender, robotVolume, voiceTuning, avatarStyle, avatarColor } = useBuddyVoice();
  const [index, setIndex] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [spokenAnswer, setSpokenAnswer] = useState("");
  const [listening, setListening] = useState(false);
  const recRef = useRef<BrowserSpeechRec | null>(null);

  const deck = classifyStudyDeck(cards, srProgress);
  const ordered = deck.ranked;
  const current = ordered.length > 0 ? ordered[index % ordered.length] : undefined;

  useEffect(() => {
    if (!open || !current) return;
    setRevealed(false);
    setSpokenAnswer("");
    speakWithBuddyVoice(`${current.subject} question: ${current.question}`, {
      gender: avatarGender,
      volumePercent: robotVolume,
      tuning: voiceTuning,
      maxDurationMs: 12000,
    });
  }, [open, current?.id, avatarGender, robotVolume, voiceTuning]);

  useEffect(() => {
    return () => {
      try {
        recRef.current?.stop();
      } catch {
        // ignore
      }
    };
  }, []);

  if (!open) return null;

  function listenSpokenAnswer() {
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
      toast.error("Voice recognition unavailable in this browser — tap Reveal answer.");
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
        setSpokenAnswer(spoken);
        setRevealed(true);
        if (current) {
          speakWithBuddyVoice(`You answered: ${spoken}. The answer is: ${current.answer}`, {
            gender: avatarGender,
            volumePercent: robotVolume,
            tuning: voiceTuning,
          });
        }
      }
    };
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);
    recRef.current = rec;
    setListening(true);
    rec.start();
  }

  async function submitRating(rating: ReviewRating) {
    if (!current) return;
    const nextEntry = scheduleCardReview(srProgress[current.id], rating);
    await onRateCard(current.id, nextEntry);
    setIndex((n) => n + 1);
    setRevealed(false);
    setSpokenAnswer("");
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="voice-quiz-title"
      className="fixed inset-0 z-[92] grid place-items-center bg-background/80 p-4 backdrop-blur-sm"
    >
      <div className="buddy-panel-enter w-full max-w-lg space-y-4 rounded-2xl border bg-card p-5 shadow-glow">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <BuddyLogo
              state="speaking"
              robotStyle={avatarStyle}
              robotColor={avatarColor}
              size={34}
            />
            <div>
              <h2
                id="voice-quiz-title"
                className="flex items-center gap-1.5 font-display text-lg font-semibold"
              >
                <GraduationCap className="size-4 text-primary" /> Hands-Free Voice Quiz
              </h2>
              <p className="text-xs tabular-nums text-muted-foreground">
                {deck.dueCount} due · {deck.weakCount} weak spot(s) · {deck.masteredCount} mastered
              </p>
            </div>
          </div>
          <Button size="icon" variant="ghost" aria-label="Close voice quiz" onClick={onClose}>
            <X className="size-4" />
          </Button>
        </div>

        {current ? (
          <div className="space-y-4 rounded-xl border bg-background/70 p-4">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>
                {current.subject} · Card {(index % ordered.length) + 1} of {ordered.length}
              </span>
              <Button
                size="sm"
                variant="ghost"
                className="h-7 px-2 text-xs"
                onClick={() =>
                  speakWithBuddyVoice(revealed ? current.answer : current.question, {
                    gender: avatarGender,
                    volumePercent: robotVolume,
                    tuning: voiceTuning,
                  })
                }
              >
                <Volume2 className="size-3.5" /> Repeat
              </Button>
            </div>

            <p className="text-base font-semibold leading-snug">{current.question}</p>

            {spokenAnswer && (
              <p className="rounded-lg border bg-card/80 px-3 py-2 text-xs text-muted-foreground">
                You said: <span className="text-foreground">“{spokenAnswer}”</span>
              </p>
            )}

            {revealed && (
              <div className="rounded-xl border border-primary/30 bg-primary/10 p-3 text-sm">
                <p className="text-xs font-semibold text-primary">Answer</p>
                <p className="mt-1">{current.answer}</p>
              </div>
            )}

            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                size="sm"
                variant={listening ? "destructive" : "outline"}
                onClick={listenSpokenAnswer}
              >
                {listening ? <MicOff className="size-3.5" /> : <Mic className="size-3.5" />}
                {listening ? "Listening…" : "Answer by voice"}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => {
                  const next = !revealed;
                  setRevealed(next);
                  if (next) {
                    speakWithBuddyVoice(current.answer, {
                      gender: avatarGender,
                      volumePercent: robotVolume,
                      tuning: voiceTuning,
                    });
                  }
                }}
              >
                {revealed ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
                {revealed ? "Hide answer" : "Reveal answer"}
              </Button>
            </div>

            {revealed && (
              <div className="grid grid-cols-4 gap-1.5 border-t pt-3">
                <Button size="sm" variant="destructive" onClick={() => void submitRating("again")}>
                  Again
                </Button>
                <Button size="sm" variant="outline" onClick={() => void submitRating("hard")}>
                  Hard
                </Button>
                <Button size="sm" variant="secondary" onClick={() => void submitRating("good")}>
                  Good
                </Button>
                <Button size="sm" onClick={() => void submitRating("easy")}>
                  Easy
                </Button>
              </div>
            )}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">
            No flashcards yet. Generate some from any PDF or note in Files, or ask BuddyX in Chat!
          </p>
        )}
      </div>
    </div>
  );
}
