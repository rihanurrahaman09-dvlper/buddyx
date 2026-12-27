import { useCallback, useEffect, useRef, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import {
  Brain,
  CircleDot,
  Gamepad2,
  Hand,
  Hash,
  Play,
  RotateCcw,
  Sparkles,
  Trophy,
  Volume2,
  VolumeX,
} from "lucide-react";
import { z } from "zod";
import { BuddyAvatar } from "@/components/BuddyAvatar";
import { Button } from "@/components/ui/button";
import { useBuddyVoice } from "@/contexts/LiveVoiceContext";
import { supabase } from "@/integrations/supabase/client";
import { getAnimeCharacter } from "@/lib/anime-characters";
import {
  C4_COLS,
  C4_ROWS,
  chooseBuddyConnect4Column,
  chooseBuddyMemoryPair,
  chooseBuddyRpsChoice,
  chooseBuddyTicTacToeMove,
  createEmptyConnect4Board,
  createShuffledMemoryDeck,
  dropConnect4Disc,
  evaluateConnect4,
  evaluateRpsRound,
  evaluateTicTacToe,
  playGameTone,
  RPS_CHOICES,
  type BuddyGameId,
  type Connect4Cell,
  type GameDifficulty,
  type GamePhase,
  type MemoryCard,
  type RpsChoice,
  type TicTacToeCell,
} from "@/lib/buddy-games";
import { speakWithBuddyVoice } from "@/lib/voice-tts";
import { defaultSettings, settingsSchema } from "@/lib/workspace";

const searchSchema = z.object({
  game: z.enum(["tictactoe", "connect4", "rps", "memory"]).optional(),
  autostart: z.union([z.string(), z.number()]).optional(),
});

export const Route = createFileRoute("/_authenticated/games")({
  validateSearch: searchSchema,
  head: () => ({ meta: [{ title: "Play Games with BuddyX — BuddyX" }] }),
  component: GamesPage,
});

const GAME_CATALOG: Array<{
  id: BuddyGameId;
  title: string;
  subtitle: string;
  icon: typeof Hash;
}> = [
  { id: "tictactoe", title: "Tic-Tac-Toe", subtitle: "Quick 3×3 tactical duel", icon: Hash },
  { id: "connect4", title: "Connect 4", subtitle: "Drop discs to align four", icon: CircleDot },
  { id: "rps", title: "Rock Paper Scissors", subtitle: "Best-of-5 fast showdown", icon: Hand },
  { id: "memory", title: "Memory Match", subtitle: "4×4 symbol memory duel", icon: Brain },
];

function GamesPage() {
  const search = Route.useSearch();
  const voiceCtx = useBuddyVoice();

  const workspace = useQuery({
    queryKey: ["workspace"],
    queryFn: async () => {
      const r = await supabase.from("workspace_settings").select("settings").maybeSingle();
      if (r.error) throw r.error;
      return settingsSchema.parse(r.data?.settings ?? defaultSettings);
    },
  });
  const settings = workspace.data ?? defaultSettings;

  const [activeGame, setActiveGame] = useState<BuddyGameId>(search.game ?? "tictactoe");
  const [phase, setPhase] = useState<GamePhase>("title");
  const [difficulty, setDifficulty] = useState<GameDifficulty>("smart");
  const [muted, setMuted] = useState(false);
  const [voiceQuips, setVoiceQuips] = useState(false);
  const [buddyThinking, setBuddyThinking] = useState(false);
  const [reactionText, setReactionText] = useState(
    "Pick a game and challenge me whenever you are ready!",
  );

  // Cumulative scores per session
  const [scores, setScores] = useState({ player: 0, draws: 0, buddy: 0 });

  // Tic-Tac-Toe state
  const [tttBoard, setTttBoard] = useState<TicTacToeCell[]>(() => Array(9).fill(null));
  const [tttWinLine, setTttWinLine] = useState<number[] | null>(null);

  // Connect 4 state
  const [c4Board, setC4Board] = useState<Connect4Cell[][]>(() => createEmptyConnect4Board());
  const [c4WinCells, setC4WinCells] = useState<[number, number][] | null>(null);

  // Rock Paper Scissors state
  const [rpsScore, setRpsScore] = useState({ player: 0, buddy: 0, round: 0 });
  const [rpsHistory, setRpsHistory] = useState<RpsChoice[]>([]);
  const [lastRps, setLastRps] = useState<{
    player: RpsChoice;
    buddy: RpsChoice;
    winner: "player" | "buddy" | "draw";
  } | null>(null);

  // Memory Match state
  const [memoryDeck, setMemoryDeck] = useState<MemoryCard[]>(() => createShuffledMemoryDeck());
  const [flippedIndices, setFlippedIndices] = useState<number[]>([]);
  const [memoryTurn, setMemoryTurn] = useState<"player" | "buddy">("player");
  const [seenMemory, setSeenMemory] = useState<Record<number, string>>({});

  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (search.game || search.autostart !== undefined) {
      if (search.game) setActiveGame(search.game);
      setPhase("playing");
    }
  }, [search.autostart, search.game]);

  useEffect(() => {
    if (phase !== "title") return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        setPhase("playing");
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [phase]);

  useEffect(() => {
    const bodyState = phase === "title" ? "title" : phase === "playing" ? "playing" : "gameover";
    document.body.dataset.state = bodyState;
    return () => {
      delete document.body.dataset.state;
    };
  }, [phase]);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const companionName =
    settings.avatarKind === "anime" ? getAnimeCharacter(settings.animeCharacterId).name : "BuddyX";

  const sayReaction = useCallback(
    (line: string, speak = false) => {
      setReactionText(line);
      if (speak && voiceQuips && !muted) {
        speakWithBuddyVoice(line, {
          gender: settings.botGender,
          volumePercent: voiceCtx.robotVolume,
          tuning: settings.voiceTuning,
        });
      }
    },
    [muted, settings.botGender, settings.voiceTuning, voiceCtx.robotVolume, voiceQuips],
  );

  const resetCurrentGame = useCallback(
    (gameId: BuddyGameId = activeGame, startImmediately = true) => {
      if (timerRef.current) clearTimeout(timerRef.current);
      setBuddyThinking(false);
      setPhase(startImmediately ? "playing" : "title");

      if (gameId === "tictactoe") {
        setTttBoard(Array(9).fill(null));
        setTttWinLine(null);
        sayReaction("You are X. Claim your first square!");
      } else if (gameId === "connect4") {
        setC4Board(createEmptyConnect4Board());
        setC4WinCells(null);
        sayReaction("Drop a golden disc into any column.");
      } else if (gameId === "rps") {
        setRpsScore({ player: 0, buddy: 0, round: 0 });
        setRpsHistory([]);
        setLastRps(null);
        sayReaction("Best of 5! Throw Rock, Paper, or Scissors.");
      } else if (gameId === "memory") {
        setMemoryDeck(createShuffledMemoryDeck());
        setFlippedIndices([]);
        setMemoryTurn("player");
        setSeenMemory({});
        sayReaction("Flip two cards and find matching cosmic pairs.");
      }
    },
    [activeGame, sayReaction],
  );

  function selectGame(gameId: BuddyGameId) {
    setActiveGame(gameId);
    resetCurrentGame(gameId, true);
  }

  // --- Tic-Tac-Toe move handler ---
  function handleTttClick(idx: number) {
    if (phase !== "playing" || buddyThinking || tttBoard[idx] !== null) return;

    const afterPlayer = [...tttBoard];
    afterPlayer[idx] = "X";
    setTttBoard(afterPlayer);
    playGameTone("move", muted);

    const pRes = evaluateTicTacToe(afterPlayer);
    if (pRes.winner === "X") {
      setTttWinLine(pRes.line);
      setPhase("victory");
      setScores((s) => ({ ...s, player: s.player + 1 }));
      playGameTone("win", muted);
      sayReaction("Clean tactical win! Nice three in a row.", true);
      return;
    }
    if (pRes.winner === "draw") {
      setPhase("draw");
      setScores((s) => ({ ...s, draws: s.draws + 1 }));
      playGameTone("draw", muted);
      sayReaction("Stalemate! Neither of us gave an inch.", true);
      return;
    }

    setBuddyThinking(true);
    sayReaction(`${companionName} is scanning lines...`);
    timerRef.current = setTimeout(() => {
      const move = chooseBuddyTicTacToeMove(afterPlayer, difficulty);
      if (move >= 0) {
        const afterBuddy = [...afterPlayer];
        afterBuddy[move] = "O";
        setTttBoard(afterBuddy);
        playGameTone("flip", muted);

        const bRes = evaluateTicTacToe(afterBuddy);
        if (bRes.winner === "O") {
          setTttWinLine(bRes.line);
          setPhase("defeat");
          setScores((s) => ({ ...s, buddy: s.buddy + 1 }));
          playGameTone("lose", muted);
          sayReaction("Got three in a row! Want a rematch?", true);
        } else if (bRes.winner === "draw") {
          setPhase("draw");
          setScores((s) => ({ ...s, draws: s.draws + 1 }));
          playGameTone("draw", muted);
          sayReaction("Draw game! Tightly played.", true);
        } else {
          sayReaction("Your move!");
        }
      }
      setBuddyThinking(false);
    }, 360);
  }

  // --- Connect 4 move handler ---
  function handleC4Drop(col: number) {
    if (phase !== "playing" || buddyThinking) return;
    const dropped = dropConnect4Disc(c4Board, col, "player");
    if (!dropped) return;

    setC4Board(dropped.board);
    playGameTone("move", muted);

    const pRes = evaluateConnect4(dropped.board);
    if (pRes.winner === "player") {
      setC4WinCells(pRes.cells);
      setPhase("victory");
      setScores((s) => ({ ...s, player: s.player + 1 }));
      playGameTone("win", muted);
      sayReaction("Four connected! Brilliant setup.", true);
      return;
    }
    if (pRes.winner === "draw") {
      setPhase("draw");
      setScores((s) => ({ ...s, draws: s.draws + 1 }));
      playGameTone("draw", muted);
      sayReaction("The board is completely full — a tie!", true);
      return;
    }

    setBuddyThinking(true);
    sayReaction(`${companionName} is weighing columns...`);
    timerRef.current = setTimeout(() => {
      const buddyCol = chooseBuddyConnect4Column(dropped.board, difficulty);
      const bDrop = buddyCol >= 0 ? dropConnect4Disc(dropped.board, buddyCol, "buddy") : null;
      if (bDrop) {
        setC4Board(bDrop.board);
        playGameTone("flip", muted);
        const bRes = evaluateConnect4(bDrop.board);
        if (bRes.winner === "buddy") {
          setC4WinCells(bRes.cells);
          setPhase("defeat");
          setScores((s) => ({ ...s, buddy: s.buddy + 1 }));
          playGameTone("lose", muted);
          sayReaction("Four in a line! Play me again?", true);
        } else if (bRes.winner === "draw") {
          setPhase("draw");
          setScores((s) => ({ ...s, draws: s.draws + 1 }));
          playGameTone("draw", muted);
          sayReaction("Deadlocked board — draw!", true);
        } else {
          sayReaction(`Dropped in column ${buddyCol + 1}. Your turn!`);
        }
      }
      setBuddyThinking(false);
    }, 420);
  }

  // --- Rock Paper Scissors move handler ---
  function handleRpsThrow(playerChoice: RpsChoice) {
    if (phase !== "playing" || buddyThinking) return;
    const buddyChoice = chooseBuddyRpsChoice(rpsHistory, difficulty);
    const winner = evaluateRpsRound(playerChoice, buddyChoice);

    const nextHistory = [...rpsHistory, playerChoice];
    const nextScore = {
      player: rpsScore.player + (winner === "player" ? 1 : 0),
      buddy: rpsScore.buddy + (winner === "buddy" ? 1 : 0),
      round: rpsScore.round + 1,
    };

    setRpsHistory(nextHistory);
    setRpsScore(nextScore);
    setLastRps({ player: playerChoice, buddy: buddyChoice, winner });
    playGameTone(winner === "player" ? "win" : winner === "buddy" ? "flip" : "draw", muted);

    if (nextScore.player >= 3) {
      setPhase("victory");
      setScores((s) => ({ ...s, player: s.player + 1 }));
      sayReaction(`You won the set ${nextScore.player}–${nextScore.buddy}!`, true);
    } else if (nextScore.buddy >= 3) {
      setPhase("defeat");
      setScores((s) => ({ ...s, buddy: s.buddy + 1 }));
      sayReaction(`I took the best-of-5 ${nextScore.buddy}–${nextScore.player}!`, true);
    } else if (winner === "player") {
      sayReaction(`${playerChoice} beats ${buddyChoice}! Round point to you.`);
    } else if (winner === "buddy") {
      sayReaction(`${buddyChoice} beats ${playerChoice}! Round point to me.`);
    } else {
      sayReaction(`Double ${playerChoice} — draw round! Go again.`);
    }
  }

  // --- Memory Match turn & AI handler ---
  const triggerBuddyMemoryTurn = useCallback(
    (currentDeck: MemoryCard[], currentSeen: Record<number, string>) => {
      setMemoryTurn("buddy");
      setBuddyThinking(true);
      sayReaction(`${companionName} is picking two cards...`);

      timerRef.current = setTimeout(() => {
        const pair = chooseBuddyMemoryPair(currentDeck, currentSeen, difficulty);
        if (!pair) {
          setBuddyThinking(false);
          return;
        }
        const [a, b] = pair;
        setFlippedIndices([a, b]);
        playGameTone("flip", muted);

        const updatedSeen = {
          ...currentSeen,
          [a]: currentDeck[a].pairId,
          [b]: currentDeck[b].pairId,
        };
        setSeenMemory(updatedSeen);

        timerRef.current = setTimeout(() => {
          const isMatch = currentDeck[a].pairId === currentDeck[b].pairId;
          if (isMatch) {
            const nextDeck = currentDeck.map((c, i) =>
              i === a || i === b ? { ...c, matchedBy: "buddy" as const } : c,
            );
            setMemoryDeck(nextDeck);
            setFlippedIndices([]);
            playGameTone("win", muted);

            const allMatched = nextDeck.every((c) => c.matchedBy !== null);
            if (allMatched) {
              const pPairs = nextDeck.filter((c) => c.matchedBy === "player").length / 2;
              const bPairs = nextDeck.filter((c) => c.matchedBy === "buddy").length / 2;
              if (pPairs > bPairs) {
                setPhase("victory");
                setScores((s) => ({ ...s, player: s.player + 1 }));
                sayReaction(`You win Memory Match ${pPairs} to ${bPairs}!`, true);
              } else if (bPairs > pPairs) {
                setPhase("defeat");
                setScores((s) => ({ ...s, buddy: s.buddy + 1 }));
                sayReaction(`I edged Memory Match ${bPairs} to ${pPairs}!`, true);
              } else {
                setPhase("draw");
                setScores((s) => ({ ...s, draws: s.draws + 1 }));
                sayReaction(`Exact tie at ${pPairs} pairs each!`, true);
              }
              setBuddyThinking(false);
              return;
            }
            // Buddy matched -> gets another turn
            triggerBuddyMemoryTurn(nextDeck, updatedSeen);
          } else {
            setFlippedIndices([]);
            setMemoryTurn("player");
            setBuddyThinking(false);
            sayReaction("No pair for me — your turn!");
          }
        }, 720);
      }, 480);
    },
    [companionName, difficulty, muted, sayReaction],
  );

  function handleMemoryFlip(index: number) {
    if (
      phase !== "playing" ||
      memoryTurn !== "player" ||
      buddyThinking ||
      flippedIndices.length >= 2 ||
      flippedIndices.includes(index) ||
      memoryDeck[index]?.matchedBy !== null
    ) {
      return;
    }

    const nextFlipped = [...flippedIndices, index];
    setFlippedIndices(nextFlipped);
    playGameTone("flip", muted);

    const updatedSeen = { ...seenMemory, [index]: memoryDeck[index].pairId };
    setSeenMemory(updatedSeen);

    if (nextFlipped.length === 2) {
      const [a, b] = nextFlipped;
      setBuddyThinking(true);
      timerRef.current = setTimeout(() => {
        if (memoryDeck[a].pairId === memoryDeck[b].pairId) {
          const nextDeck = memoryDeck.map((c, i) =>
            i === a || i === b ? { ...c, matchedBy: "player" as const } : c,
          );
          setMemoryDeck(nextDeck);
          setFlippedIndices([]);
          setBuddyThinking(false);
          playGameTone("win", muted);

          const allMatched = nextDeck.every((c) => c.matchedBy !== null);
          if (allMatched) {
            const pPairs = nextDeck.filter((c) => c.matchedBy === "player").length / 2;
            const bPairs = nextDeck.filter((c) => c.matchedBy === "buddy").length / 2;
            if (pPairs > bPairs) {
              setPhase("victory");
              setScores((s) => ({ ...s, player: s.player + 1 }));
              sayReaction(`Memory champion! ${pPairs}–${bPairs}.`, true);
            } else if (bPairs > pPairs) {
              setPhase("defeat");
              setScores((s) => ({ ...s, buddy: s.buddy + 1 }));
              sayReaction(`I finished ahead ${bPairs}–${pPairs}!`, true);
            } else {
              setPhase("draw");
              setScores((s) => ({ ...s, draws: s.draws + 1 }));
              sayReaction(`All matched — 4–4 tie!`, true);
            }
          } else {
            sayReaction("Nice match! Flip another pair.");
          }
        } else {
          setFlippedIndices([]);
          triggerBuddyMemoryTurn(memoryDeck, updatedSeen);
        }
      }, 620);
    }
  }

  const avatarMood =
    phase === "victory" || phase === "defeat"
      ? "celebrating"
      : buddyThinking
        ? "thinking"
        : "happy";

  const avatarState = buddyThinking
    ? "thinking"
    : phase === "victory" || phase === "defeat"
      ? "speaking"
      : "ready";

  const memoryPlayerPairs = memoryDeck.filter((c) => c.matchedBy === "player").length / 2;
  const memoryBuddyPairs = memoryDeck.filter((c) => c.matchedBy === "buddy").length / 2;

  return (
    <div className="buddy-panel-enter flex min-h-0 flex-1 flex-col overflow-y-auto px-3 pt-3 pb-28 sm:px-5 sm:pt-5 md:px-6 md:pt-6">
      <div className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-4">
        {/* Top Studio HUD */}
        <header className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border bg-card/85 px-4 py-3 shadow-sm">
          <div className="flex items-center gap-2.5">
            <div className="flex size-9 items-center justify-center rounded-xl bg-primary/15 text-primary">
              <Gamepad2 className="size-5" />
            </div>
            <div>
              <h1 className="font-display text-base font-semibold sm:text-lg">
                BuddyX Game Lounge
              </h1>
              <p className="text-xs text-muted-foreground">
                Play 1-on-1 matches with {companionName}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Scoreboard */}
            <div
              className="flex items-center gap-2.5 rounded-xl border bg-background/70 px-3 py-1.5 text-xs tabular-nums"
              aria-label="Session Scoreboard"
            >
              <Trophy className="size-3.5 text-primary" />
              <span>
                You <strong className="text-primary">{scores.player}</strong>
              </span>
              <span className="text-muted-foreground">·</span>
              <span>
                Draw <strong>{scores.draws}</strong>
              </span>
              <span className="text-muted-foreground">·</span>
              <span>
                {companionName} <strong>{scores.buddy}</strong>
              </span>
            </div>

            {/* Difficulty selector */}
            <div className="flex items-center rounded-xl border bg-background/70 p-0.5 text-xs">
              {(["chill", "smart"] as GameDifficulty[]).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setDifficulty(mode)}
                  className={`rounded-lg px-2.5 py-1 font-medium capitalize transition-colors ${
                    difficulty === mode
                      ? "bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {mode}
                </button>
              ))}
            </div>

            <Button
              type="button"
              size="sm"
              variant={voiceQuips ? "default" : "outline"}
              className="h-8 gap-1.5 text-xs"
              onClick={() => setVoiceQuips((v) => !v)}
              title="Toggle spoken game reactions"
            >
              <Sparkles className="size-3.5" />
              Voice Quips
            </Button>

            <Button
              type="button"
              size="icon"
              variant="outline"
              className="size-8"
              aria-label={muted ? "Unmute game sound" : "Mute game sound"}
              onClick={() => setMuted((m) => !m)}
              title={muted ? "Sound muted" : "Mute sound effects"}
            >
              {muted ? <VolumeX className="size-4" /> : <Volume2 className="size-4" />}
            </Button>
          </div>
        </header>

        {/* Game Selector Strip */}
        <nav className="grid grid-cols-2 gap-2 sm:grid-cols-4" aria-label="Choose a game">
          {GAME_CATALOG.map((item) => {
            const Icon = item.icon;
            const selected = activeGame === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-pressed={selected}
                onClick={() => selectGame(item.id)}
                className={`flex items-center gap-2.5 rounded-xl border p-3 text-left transition-all ${
                  selected
                    ? "border-primary bg-primary/15 ring-2 ring-primary/30"
                    : "bg-card/70 hover:bg-accent/55"
                }`}
              >
                <div
                  className={`flex size-8 shrink-0 items-center justify-center rounded-lg ${
                    selected
                      ? "bg-primary text-primary-foreground"
                      : "bg-muted text-muted-foreground"
                  }`}
                >
                  <Icon className="size-4" />
                </div>
                <div className="min-w-0">
                  <p className="truncate font-display text-xs font-semibold sm:text-sm">
                    {item.title}
                  </p>
                  <p className="truncate text-[11px] text-muted-foreground">{item.subtitle}</p>
                </div>
              </button>
            );
          })}
        </nav>

        {/* Main Stage: Arena + Companion */}
        <div className="grid flex-1 gap-4 lg:grid-cols-[1fr_290px]">
          <section className="relative flex min-h-[380px] flex-col items-center justify-center rounded-2xl border bg-card/80 p-4 shadow-sm sm:p-6">
            {phase === "title" ? (
              <div className="flex max-w-md flex-col items-center gap-4 text-center">
                <div className="flex size-16 items-center justify-center rounded-2xl border border-primary/30 bg-primary/10 text-primary">
                  <Gamepad2 className="size-8" />
                </div>
                <div>
                  <h2 className="font-display text-xl font-semibold">
                    {GAME_CATALOG.find((g) => g.id === activeGame)?.title}
                  </h2>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {GAME_CATALOG.find((g) => g.id === activeGame)?.subtitle}. Difficulty is set to{" "}
                    <strong className="capitalize text-foreground">{difficulty}</strong>.
                  </p>
                </div>
                <Button
                  type="button"
                  size="lg"
                  data-start="true"
                  className="gap-2"
                  onClick={(e) => {
                    e.currentTarget.blur();
                    resetCurrentGame(activeGame, true);
                  }}
                >
                  <Play className="size-4" /> Start Match
                </Button>
              </div>
            ) : (
              <>
                {/* Game-specific interactive board */}
                {activeGame === "tictactoe" && (
                  <div className="flex flex-col items-center gap-4">
                    <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                      {phase !== "playing"
                        ? "Round Finished"
                        : buddyThinking
                          ? `${companionName}'s Turn (O)`
                          : "Your Turn (X)"}
                    </p>
                    <div
                      className="grid grid-cols-3 gap-2.5 sm:gap-3"
                      role="grid"
                      aria-label="Tic-Tac-Toe board"
                    >
                      {tttBoard.map((cell, idx) => {
                        const isWinning = tttWinLine?.includes(idx) ?? false;
                        return (
                          <button
                            key={idx}
                            type="button"
                            disabled={phase !== "playing" || buddyThinking || cell !== null}
                            onClick={() => handleTttClick(idx)}
                            aria-label={`Square ${idx + 1}: ${cell ?? "empty"}`}
                            className={`flex size-20 items-center justify-center rounded-2xl border-2 font-display text-3xl font-bold transition-all sm:size-24 sm:text-4xl ${
                              isWinning
                                ? "border-primary bg-primary/20 text-primary shadow-glow"
                                : cell
                                  ? "border-border bg-background/85"
                                  : "border-border/80 bg-background/50 hover:border-primary/60 hover:bg-primary/5"
                            }`}
                          >
                            {cell === "X" ? (
                              <span className="text-primary">X</span>
                            ) : cell === "O" ? (
                              <span className="text-amber-400">O</span>
                            ) : null}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {activeGame === "connect4" && (
                  <div className="flex w-full max-w-lg flex-col items-center gap-3">
                    <div className="grid w-full grid-cols-7 gap-1.5 sm:gap-2">
                      {Array.from({ length: C4_COLS }, (_, col) => {
                        const colFull = c4Board[0][col] !== null;
                        return (
                          <Button
                            key={col}
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={phase !== "playing" || buddyThinking || colFull}
                            onClick={() => handleC4Drop(col)}
                            aria-label={`Drop disc in column ${col + 1}`}
                            className="h-8 px-0 text-xs font-semibold"
                          >
                            ↓ {col + 1}
                          </Button>
                        );
                      })}
                    </div>

                    <div
                      className="grid w-full grid-cols-7 gap-1.5 rounded-2xl border border-primary/30 bg-background/90 p-2.5 sm:gap-2 sm:p-3"
                      role="grid"
                      aria-label="Connect Four board"
                    >
                      {Array.from({ length: C4_ROWS }, (_, r) =>
                        Array.from({ length: C4_COLS }, (_, c) => {
                          const cell = c4Board[r][c];
                          const isWin =
                            c4WinCells?.some(([wr, wc]) => wr === r && wc === c) ?? false;
                          return (
                            <button
                              key={`${r}-${c}`}
                              type="button"
                              disabled={
                                phase !== "playing" || buddyThinking || c4Board[0][c] !== null
                              }
                              onClick={() => handleC4Drop(c)}
                              aria-label={`Row ${r + 1} column ${c + 1}: ${cell ?? "empty"}`}
                              className={`aspect-square w-full rounded-full border-2 transition-all ${
                                isWin ? "ring-2 ring-white/80" : "border-border/70"
                              } ${
                                cell === "player"
                                  ? "bg-primary shadow-glow"
                                  : cell === "buddy"
                                    ? "bg-amber-400"
                                    : "bg-muted/60 hover:bg-muted"
                              }`}
                            />
                          );
                        }),
                      )}
                    </div>
                  </div>
                )}

                {activeGame === "rps" && (
                  <div className="flex w-full max-w-md flex-col items-center gap-5">
                    <div className="flex w-full items-center justify-between rounded-xl border bg-background/70 px-4 py-2.5 text-sm tabular-nums">
                      <span>
                        You: <strong className="text-primary">{rpsScore.player}</strong>
                      </span>
                      <span className="text-xs text-muted-foreground">
                        Round {rpsScore.round} · First to 3
                      </span>
                      <span>
                        {companionName}:{" "}
                        <strong className="text-amber-400">{rpsScore.buddy}</strong>
                      </span>
                    </div>

                    {lastRps ? (
                      <div className="grid w-full grid-cols-3 items-center gap-2 rounded-2xl border bg-background/60 p-4 text-center">
                        <div>
                          <p className="text-[11px] text-muted-foreground">You</p>
                          <p className="mt-1 font-display text-lg font-bold capitalize text-primary">
                            {lastRps.player}
                          </p>
                        </div>
                        <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                          {lastRps.winner === "player"
                            ? "You Win!"
                            : lastRps.winner === "buddy"
                              ? `${companionName} Wins`
                              : "Tie"}
                        </div>
                        <div>
                          <p className="text-[11px] text-muted-foreground">{companionName}</p>
                          <p className="mt-1 font-display text-lg font-bold capitalize text-amber-400">
                            {lastRps.buddy}
                          </p>
                        </div>
                      </div>
                    ) : (
                      <p className="text-sm text-muted-foreground">
                        Make your throw below to open Round 1!
                      </p>
                    )}

                    <div className="grid w-full grid-cols-3 gap-3">
                      {RPS_CHOICES.map((choice) => (
                        <Button
                          key={choice}
                          type="button"
                          variant="outline"
                          disabled={phase !== "playing"}
                          onClick={() => handleRpsThrow(choice)}
                          className="h-14 flex-col gap-0.5 text-sm font-semibold capitalize"
                        >
                          {choice}
                        </Button>
                      ))}
                    </div>
                  </div>
                )}

                {activeGame === "memory" && (
                  <div className="flex w-full max-w-md flex-col items-center gap-3">
                    <div className="flex w-full items-center justify-between rounded-xl border bg-background/70 px-3.5 py-2 text-xs tabular-nums">
                      <span>
                        Your Pairs: <strong className="text-primary">{memoryPlayerPairs}</strong>
                      </span>
                      <span className="font-medium text-muted-foreground">
                        {memoryTurn === "player" ? "Your turn" : `${companionName}'s turn`}
                      </span>
                      <span>
                        {companionName}:{" "}
                        <strong className="text-amber-400">{memoryBuddyPairs}</strong>
                      </span>
                    </div>

                    <div
                      className="grid w-full grid-cols-4 gap-2 sm:gap-2.5"
                      role="grid"
                      aria-label="Memory Match grid"
                    >
                      {memoryDeck.map((card, idx) => {
                        const revealed = card.matchedBy !== null || flippedIndices.includes(idx);
                        return (
                          <button
                            key={card.id}
                            type="button"
                            disabled={
                              phase !== "playing" ||
                              memoryTurn !== "player" ||
                              buddyThinking ||
                              card.matchedBy !== null
                            }
                            onClick={() => handleMemoryFlip(idx)}
                            aria-label={revealed ? `${card.label} card` : `Hidden card ${idx + 1}`}
                            className={`flex aspect-square flex-col items-center justify-center rounded-xl border-2 transition-all ${
                              card.matchedBy === "player"
                                ? "border-primary bg-primary/15 text-primary"
                                : card.matchedBy === "buddy"
                                  ? "border-amber-400/70 bg-amber-400/15 text-amber-300"
                                  : revealed
                                    ? "border-primary/70 bg-background text-foreground"
                                    : "border-border bg-muted/50 hover:border-primary/50 hover:bg-accent/50"
                            }`}
                          >
                            {revealed ? (
                              <>
                                <span className="text-2xl leading-none sm:text-3xl">
                                  {card.symbol}
                                </span>
                                <span className="mt-1 text-[10px] font-medium opacity-80">
                                  {card.label}
                                </span>
                              </>
                            ) : (
                              <span className="text-sm font-semibold text-muted-foreground">?</span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Match Outcome Overlay Bar */}
                {(phase === "victory" || phase === "defeat" || phase === "draw") && (
                  <div className="mt-5 flex flex-wrap items-center justify-center gap-3 rounded-xl border border-primary/35 bg-primary/10 px-4 py-2.5">
                    <span className="font-display text-sm font-semibold">
                      {phase === "victory"
                        ? "Victory! Well played."
                        : phase === "defeat"
                          ? `${companionName} takes this round!`
                          : "It's a Draw!"}
                    </span>
                    <Button
                      type="button"
                      size="sm"
                      data-start="true"
                      onClick={(e) => {
                        e.currentTarget.blur();
                        resetCurrentGame(activeGame, true);
                      }}
                      className="gap-1.5"
                    >
                      <RotateCcw className="size-3.5" /> Play Again
                    </Button>
                  </div>
                )}

                {phase === "playing" && (
                  <div className="mt-4">
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="gap-1.5 text-xs text-muted-foreground"
                      onClick={() => resetCurrentGame(activeGame, true)}
                    >
                      <RotateCcw className="size-3.5" /> Reset Round
                    </Button>
                  </div>
                )}
              </>
            )}
          </section>

          {/* Companion Reaction Panel */}
          <aside className="flex flex-col items-center justify-start gap-5 rounded-2xl border bg-card/80 p-5 shadow-sm lg:self-start">
            <div className="flex flex-col items-center gap-3 text-center">
              <BuddyAvatar
                state={avatarState}
                mood={avatarMood}
                accessory={settings.avatarAccessory}
                gender={settings.botGender}
                avatarKind={settings.avatarKind}
                animeCharacterId={settings.animeCharacterId}
                robotStyle={settings.robotStyle}
                robotColor={settings.robotColor}
                level={voiceCtx.avatarLevel}
                className="!h-32 !w-32"
              />
              <div>
                <p className="font-display text-sm font-semibold">{companionName}</p>
                <p className="text-xs text-muted-foreground">
                  {buddyThinking
                    ? "Thinking of the next move..."
                    : phase === "victory"
                      ? "Celebrating your win!"
                      : phase === "defeat"
                        ? "Ready for your rematch"
                        : "Watching the board"}
                </p>
              </div>
              <div className="w-full rounded-xl border bg-background/70 p-3 text-xs leading-relaxed text-foreground">
                “{reactionText}”
              </div>
            </div>

            <div className="w-full space-y-1.5 border-t pt-3 text-xs text-muted-foreground">
              <p className="font-medium text-foreground">Voice &amp; Chat Shortcuts</p>
              <p>
                Try asking: “Open Games”, “Play Tic-Tac-Toe”, “Play Connect 4”, or “Play Memory
                Match”.
              </p>
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}
