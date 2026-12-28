import { useCallback, useEffect, useRef, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import {
  Brain,
  Calculator,
  CircleDot,
  Flame,
  Gamepad2,
  Hand,
  Hash,
  Lightbulb,
  Play,
  Radio,
  RotateCcw,
  Shuffle,
  Sparkles,
  Target,
  Timer,
  Trophy,
  Volume2,
  VolumeX,
} from "lucide-react";
import { z } from "zod";
import { BuddyAvatar } from "@/components/BuddyAvatar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useBuddyVoice } from "@/contexts/LiveVoiceContext";
import { fetchWorkspaceSettings } from "@/lib/firestore-client";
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
  evaluateNumberGuess,
  evaluateRpsRound,
  evaluateTicTacToe,
  generateMathQuestion,
  generateSecretNumber,
  getNumberHuntMaxAttempts,
  nextSimonSequence,
  pickNextScrambleWord,
  playGameTone,
  playSimonPadTone,
  RPS_CHOICES,
  SIMON_PADS,
  type BuddyGameId,
  type Connect4Cell,
  type GameDifficulty,
  type GamePhase,
  type MathQuestion,
  type MemoryCard,
  type NumberGuessEvaluation,
  type RpsChoice,
  type ScrambleWordEntry,
  type SimonPadId,
  type TicTacToeCell,
} from "@/lib/buddy-games";
import { speakWithBuddyVoice } from "@/lib/voice-tts";
import { defaultSettings } from "@/lib/workspace";

type GameCategory = "all" | "strategy" | "brain" | "arcade";

const BEST_SCORES_KEY = "buddyx.games.bests.v1";

interface GameBestScores {
  wordStreak: number;
  mathScore: number;
  simonLevel: number;
  numberWins: number;
}

function loadGameBestScores(): GameBestScores {
  if (typeof window === "undefined") {
    return { wordStreak: 0, mathScore: 0, simonLevel: 0, numberWins: 0 };
  }
  try {
    const raw = window.localStorage.getItem(BEST_SCORES_KEY);
    if (!raw) return { wordStreak: 0, mathScore: 0, simonLevel: 0, numberWins: 0 };
    const parsed = JSON.parse(raw) as Partial<GameBestScores>;
    return {
      wordStreak: Number(parsed.wordStreak) || 0,
      mathScore: Number(parsed.mathScore) || 0,
      simonLevel: Number(parsed.simonLevel) || 0,
      numberWins: Number(parsed.numberWins) || 0,
    };
  } catch {
    return { wordStreak: 0, mathScore: 0, simonLevel: 0, numberWins: 0 };
  }
}

function saveGameBestScores(bests: GameBestScores): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(BEST_SCORES_KEY, JSON.stringify(bests));
  } catch {
    // ignore storage errors
  }
}

const searchSchema = z.object({
  game: z
    .enum([
      "tictactoe",
      "connect4",
      "rps",
      "memory",
      "wordscramble",
      "mathblitz",
      "simon",
      "numberguess",
    ])
    .optional(),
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
  category: Exclude<GameCategory, "all">;
  icon: typeof Hash;
}> = [
  {
    id: "tictactoe",
    title: "Tic-Tac-Toe",
    subtitle: "Quick 3×3 tactical duel",
    category: "strategy",
    icon: Hash,
  },
  {
    id: "connect4",
    title: "Connect 4",
    subtitle: "Drop discs to align four",
    category: "strategy",
    icon: CircleDot,
  },
  {
    id: "rps",
    title: "Rock Paper Scissors",
    subtitle: "Best-of-5 fast showdown",
    category: "arcade",
    icon: Hand,
  },
  {
    id: "memory",
    title: "Memory Match",
    subtitle: "4×4 symbol memory duel",
    category: "brain",
    icon: Brain,
  },
  {
    id: "wordscramble",
    title: "Word Scramble",
    subtitle: "Unscramble words on a streak",
    category: "brain",
    icon: Shuffle,
  },
  {
    id: "mathblitz",
    title: "Math Blitz",
    subtitle: "45s rapid mental math sprint",
    category: "arcade",
    icon: Calculator,
  },
  {
    id: "simon",
    title: "Simon Pulse",
    subtitle: "Repeat glowing sound patterns",
    category: "arcade",
    icon: Radio,
  },
  {
    id: "numberguess",
    title: "Number Hunt",
    subtitle: "Hot / cold secret code 1–100",
    category: "strategy",
    icon: Target,
  },
];

const SIMON_PAD_STYLES: Record<SimonPadId, { idle: string; active: string }> = {
  0: {
    idle: "border-cyan-500/45 bg-cyan-500/15 text-cyan-200 hover:bg-cyan-500/25",
    active:
      "border-cyan-300 bg-cyan-400 text-slate-950 shadow-[0_0_28px_rgba(34,211,238,0.85)] scale-[1.03]",
  },
  1: {
    idle: "border-amber-500/45 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25",
    active:
      "border-amber-200 bg-amber-400 text-slate-950 shadow-[0_0_28px_rgba(251,191,36,0.85)] scale-[1.03]",
  },
  2: {
    idle: "border-emerald-500/45 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25",
    active:
      "border-emerald-200 bg-emerald-400 text-slate-950 shadow-[0_0_28px_rgba(52,211,153,0.85)] scale-[1.03]",
  },
  3: {
    idle: "border-rose-500/45 bg-rose-500/15 text-rose-200 hover:bg-rose-500/25",
    active:
      "border-rose-200 bg-rose-400 text-slate-950 shadow-[0_0_28px_rgba(251,113,133,0.85)] scale-[1.03]",
  },
};

function GamesPage() {
  const search = Route.useSearch();
  const voiceCtx = useBuddyVoice();

  const workspace = useQuery({
    queryKey: ["workspace"],
    queryFn: fetchWorkspaceSettings,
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

  // Category filter & personal bests (localStorage)
  const [categoryFilter, setCategoryFilter] = useState<GameCategory>("all");
  const [bests, setBests] = useState<GameBestScores>(() => loadGameBestScores());

  // Word Scramble state
  const [scrambleCurrent, setScrambleCurrent] = useState<{
    entry: ScrambleWordEntry;
    scrambled: string;
  }>(() => pickNextScrambleWord(null, "smart"));
  const [scrambleInput, setScrambleInput] = useState("");
  const [scrambleHintShown, setScrambleHintShown] = useState(false);
  const [scrambleStreak, setScrambleStreak] = useState(0);
  const [scrambleSolved, setScrambleSolved] = useState(0);
  const [scrambleFeedback, setScrambleFeedback] = useState<"idle" | "correct" | "wrong">("idle");

  // Math Blitz state
  const [mathQuestion, setMathQuestion] = useState<MathQuestion>(() =>
    generateMathQuestion("smart", 0),
  );
  const [mathScore, setMathScore] = useState(0);
  const [mathStreak, setMathStreak] = useState(0);
  const [mathTimeLeft, setMathTimeLeft] = useState(45);
  const [mathFeedback, setMathFeedback] = useState<"idle" | "correct" | "wrong">("idle");

  // Simon Pulse state
  const [simonSeq, setSimonSeq] = useState<SimonPadId[]>([]);
  const [simonStep, setSimonStep] = useState(0);
  const [simonShowing, setSimonShowing] = useState(false);
  const [simonLitPad, setSimonLitPad] = useState<SimonPadId | null>(null);
  const [simonLevel, setSimonLevel] = useState(0);

  // Number Hunt state
  const [secretNumber, setSecretNumber] = useState<number>(() => generateSecretNumber());
  const [guessInput, setGuessInput] = useState("");
  const [guessHistory, setGuessHistory] = useState<
    Array<{ value: number; eval: NumberGuessEvaluation }>
  >([]);
  const [huntRange, setHuntRange] = useState<[number, number]>([1, 100]);

  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const simonTimersRef = useRef<ReturnType<typeof setTimeout>[]>([]);

  const clearSimonTimers = useCallback(() => {
    for (const id of simonTimersRef.current) clearTimeout(id);
    simonTimersRef.current = [];
  }, []);

  const updateBest = useCallback((patch: Partial<GameBestScores>) => {
    setBests((prev) => {
      const next: GameBestScores = {
        wordStreak: Math.max(prev.wordStreak, patch.wordStreak ?? 0),
        mathScore: Math.max(prev.mathScore, patch.mathScore ?? 0),
        simonLevel: Math.max(prev.simonLevel, patch.simonLevel ?? 0),
        numberWins: Math.max(prev.numberWins, patch.numberWins ?? 0),
      };
      saveGameBestScores(next);
      return next;
    });
  }, []);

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
      clearSimonTimers();
    };
  }, [clearSimonTimers]);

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

  const playSimonSequence = useCallback(
    (sequence: readonly SimonPadId[]) => {
      clearSimonTimers();
      setSimonShowing(true);
      setSimonStep(0);
      setSimonLitPad(null);
      const speedMs = Math.max(290, 560 - sequence.length * 22);
      const gapMs = Math.max(120, 210 - sequence.length * 8);

      sequence.forEach((padId, idx) => {
        const startAt = 320 + idx * (speedMs + gapMs);
        simonTimersRef.current.push(
          setTimeout(() => {
            setSimonLitPad(padId);
            playSimonPadTone(padId, muted);
          }, startAt),
        );
        simonTimersRef.current.push(
          setTimeout(() => {
            setSimonLitPad(null);
          }, startAt + speedMs),
        );
      });

      const doneAt = 320 + sequence.length * (speedMs + gapMs);
      simonTimersRef.current.push(
        setTimeout(() => {
          setSimonShowing(false);
          setSimonLitPad(null);
          sayReaction(
            `Your turn! Repeat ${sequence.length} pulse${sequence.length === 1 ? "" : "s"}.`,
          );
        }, doneAt),
      );
    },
    [clearSimonTimers, muted, sayReaction],
  );

  // Math Blitz countdown timer
  useEffect(() => {
    if (activeGame !== "mathblitz" || phase !== "playing") return;
    if (mathTimeLeft <= 0) {
      setPhase("victory");
      updateBest({ mathScore });
      setScores((s) => ({ ...s, player: s.player + 1 }));
      playGameTone("win", muted);
      sayReaction(`Time! You scored ${mathScore} points in Math Blitz!`, true);
      return;
    }
    const id = setTimeout(() => setMathTimeLeft((t) => t - 1), 1000);
    return () => clearTimeout(id);
  }, [activeGame, mathScore, mathTimeLeft, muted, phase, sayReaction, updateBest]);

  // Math Blitz keyboard shortcuts (1-4)
  useEffect(() => {
    if (activeGame !== "mathblitz" || phase !== "playing") return;
    const onKey = (e: KeyboardEvent) => {
      const idx = Number(e.key) - 1;
      if (idx >= 0 && idx < mathQuestion.choices.length) {
        const choice = mathQuestion.choices[idx];
        if (choice !== undefined) {
          handleMathChoice(choice);
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const resetCurrentGame = useCallback(
    (gameId: BuddyGameId = activeGame, startImmediately = true) => {
      if (timerRef.current) clearTimeout(timerRef.current);
      clearSimonTimers();
      setBuddyThinking(false);
      setSimonLitPad(null);
      setSimonShowing(false);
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
      } else if (gameId === "wordscramble") {
        const next = pickNextScrambleWord(null, difficulty);
        setScrambleCurrent(next);
        setScrambleInput("");
        setScrambleHintShown(false);
        setScrambleStreak(0);
        setScrambleSolved(0);
        setScrambleFeedback("idle");
        sayReaction(`Unscramble this ${next.entry.category} word!`);
      } else if (gameId === "mathblitz") {
        setMathScore(0);
        setMathStreak(0);
        setMathTimeLeft(45);
        setMathFeedback("idle");
        setMathQuestion(generateMathQuestion(difficulty, 0));
        sayReaction("45 seconds on the clock. Tap answers fast or press 1–4!");
      } else if (gameId === "simon") {
        const firstSeq = nextSimonSequence([]);
        setSimonSeq(firstSeq);
        setSimonLevel(1);
        setSimonStep(0);
        if (startImmediately) {
          sayReaction("Watch the glowing pulse sequence closely...");
          playSimonSequence(firstSeq);
        } else {
          sayReaction("Hit Start Match to watch the first glowing pulse!");
        }
      } else if (gameId === "numberguess") {
        setSecretNumber(generateSecretNumber());
        setGuessInput("");
        setGuessHistory([]);
        setHuntRange([1, 100]);
        sayReaction(
          `I picked a secret number from 1 to 100. Crack it in ${getNumberHuntMaxAttempts(difficulty)} tries!`,
        );
      }
    },
    [activeGame, clearSimonTimers, difficulty, playSimonSequence, sayReaction],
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

  // --- Word Scramble handlers ---
  function handleScrambleSubmit(e?: React.FormEvent) {
    if (e) e.preventDefault();
    if (phase !== "playing") return;
    const cleaned = scrambleInput.trim().toUpperCase();
    if (!cleaned) return;
    if (cleaned === scrambleCurrent.entry.word) {
      const nextStreak = scrambleStreak + 1;
      const nextSolved = scrambleSolved + 1;
      setScrambleStreak(nextStreak);
      setScrambleSolved(nextSolved);
      setScrambleFeedback("correct");
      updateBest({ wordStreak: nextStreak });
      playGameTone("win", muted);
      sayReaction(
        `Nailed "${scrambleCurrent.entry.word}"! Streak ×${nextStreak}.`,
        nextStreak >= 3,
      );
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => {
        const next = pickNextScrambleWord(scrambleCurrent.entry.word, difficulty);
        setScrambleCurrent(next);
        setScrambleInput("");
        setScrambleHintShown(false);
        setScrambleFeedback("idle");
      }, 520);
    } else {
      setScrambleStreak(0);
      setScrambleFeedback("wrong");
      playGameTone("lose", muted);
      sayReaction("Not quite! Try rearranging the letters or tap Hint.");
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => setScrambleFeedback("idle"), 450);
    }
  }

  function handleScrambleSkip() {
    if (phase !== "playing") return;
    const revealed = scrambleCurrent.entry.word;
    setScrambleStreak(0);
    const next = pickNextScrambleWord(revealed, difficulty);
    setScrambleCurrent(next);
    setScrambleInput("");
    setScrambleHintShown(false);
    setScrambleFeedback("idle");
    sayReaction(`That was ${revealed}. Fresh ${next.entry.category} word ready!`);
  }

  // --- Math Blitz handler ---
  function handleMathChoice(choice: number) {
    if (phase !== "playing" || mathTimeLeft <= 0) return;
    if (choice === mathQuestion.answer) {
      const nextStreak = mathStreak + 1;
      const bonus = Math.min(nextStreak, 5);
      const nextScore = mathScore + 10 + bonus * 2;
      setMathStreak(nextStreak);
      setMathScore(nextScore);
      setMathFeedback("correct");
      updateBest({ mathScore: nextScore });
      playGameTone("move", muted);
      setMathQuestion(generateMathQuestion(difficulty, nextStreak));
      sayReaction(
        nextStreak >= 3
          ? `On fire! ${nextStreak}× streak (+${10 + bonus * 2})`
          : "Sharp! Next one!",
      );
    } else {
      setMathStreak(0);
      setMathTimeLeft((t) => Math.max(0, t - 2));
      setMathFeedback("wrong");
      playGameTone("lose", muted);
      sayReaction(`Oops, that was ${mathQuestion.answer}. −2s penalty!`);
      setMathQuestion(generateMathQuestion(difficulty, 0));
    }
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => setMathFeedback("idle"), 260);
  }

  // --- Simon Pulse handler ---
  function handleSimonPadPress(padId: SimonPadId) {
    if (phase !== "playing" || simonShowing) return;
    setSimonLitPad(padId);
    playSimonPadTone(padId, muted);
    simonTimersRef.current.push(setTimeout(() => setSimonLitPad(null), 180));

    if (simonSeq[simonStep] !== padId) {
      setPhase("defeat");
      setScores((s) => ({ ...s, buddy: s.buddy + 1 }));
      playGameTone("lose", muted);
      sayReaction(`Pattern broke at level ${simonLevel}! Hit Play Again to push further.`, true);
      return;
    }

    const nextStep = simonStep + 1;
    if (nextStep >= simonSeq.length) {
      const clearedLevel = simonSeq.length;
      updateBest({ simonLevel: clearedLevel });
      const grown = nextSimonSequence(simonSeq);
      setSimonSeq(grown);
      setSimonLevel(grown.length);
      setSimonStep(0);
      setSimonShowing(true);
      sayReaction(`Level ${clearedLevel} cleared! Watching level ${grown.length}...`);
      simonTimersRef.current.push(setTimeout(() => playSimonSequence(grown), 550));
    } else {
      setSimonStep(nextStep);
    }
  }

  // --- Number Hunt handler ---
  function handleNumberGuessSubmit(e?: React.FormEvent) {
    if (e) e.preventDefault();
    if (phase !== "playing") return;
    const value = Number.parseInt(guessInput.trim(), 10);
    if (!Number.isFinite(value) || value < 1 || value > 100) {
      sayReaction("Enter a whole number between 1 and 100.");
      return;
    }
    const maxAttempts = getNumberHuntMaxAttempts(difficulty);
    const evaluation = evaluateNumberGuess(secretNumber, value);
    const nextHistory = [{ value, eval: evaluation }, ...guessHistory];
    setGuessHistory(nextHistory);
    setGuessInput("");

    if (evaluation.relation === "higher") {
      setHuntRange(([lo, hi]) => [Math.max(lo, value + 1), hi]);
    } else if (evaluation.relation === "lower") {
      setHuntRange(([lo, hi]) => [lo, Math.min(hi, value - 1)]);
    }

    if (evaluation.relation === "correct") {
      setPhase("victory");
      setScores((s) => ({ ...s, player: s.player + 1 }));
      updateBest({ numberWins: bests.numberWins + 1 });
      playGameTone("win", muted);
      sayReaction(
        `Bullseye! You cracked ${secretNumber} in ${nextHistory.length} ${nextHistory.length === 1 ? "try" : "tries"}!`,
        true,
      );
      return;
    }

    if (nextHistory.length >= maxAttempts) {
      setPhase("defeat");
      setScores((s) => ({ ...s, buddy: s.buddy + 1 }));
      playGameTone("lose", muted);
      sayReaction(`Out of tries! My secret code was ${secretNumber}.`, true);
      return;
    }

    playGameTone(
      evaluation.temperature === "scorching" || evaluation.temperature === "hot" ? "flip" : "move",
      muted,
    );
    sayReaction(
      `${evaluation.label} Go ${evaluation.relation === "higher" ? "HIGHER ↑" : "LOWER ↓"} (${maxAttempts - nextHistory.length} left).`,
    );
  }

  const filteredCatalog =
    categoryFilter === "all"
      ? GAME_CATALOG
      : GAME_CATALOG.filter((item) => item.category === categoryFilter);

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

        {/* Category Filter Tabs */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5 rounded-xl border bg-card/70 p-1">
            {(
              [
                { id: "all", label: `All (${GAME_CATALOG.length})` },
                { id: "strategy", label: "Strategy" },
                { id: "brain", label: "Brain" },
                { id: "arcade", label: "Arcade" },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setCategoryFilter(tab.id)}
                className={`rounded-lg px-3 py-1 text-xs font-medium transition-colors ${
                  categoryFilter === tab.id
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-3 text-[11px] text-muted-foreground tabular-nums">
            <span>
              Word Best: <strong className="text-foreground">{bests.wordStreak}</strong>
            </span>
            <span>
              Math Best: <strong className="text-foreground">{bests.mathScore}</strong>
            </span>
            <span>
              Simon Best: <strong className="text-foreground">L{bests.simonLevel}</strong>
            </span>
            <span>
              Hunt Wins: <strong className="text-foreground">{bests.numberWins}</strong>
            </span>
          </div>
        </div>

        {/* Game Selector Strip */}
        <nav className="grid grid-cols-2 gap-2 sm:grid-cols-4" aria-label="Choose a game">
          {filteredCatalog.map((item) => {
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

                {activeGame === "wordscramble" && (
                  <div className="flex w-full max-w-md flex-col items-center gap-4">
                    <div className="flex w-full items-center justify-between rounded-xl border bg-background/70 px-3.5 py-2 text-xs tabular-nums">
                      <span className="font-medium text-primary">
                        Category: {scrambleCurrent.entry.category}
                      </span>
                      <span className="flex items-center gap-1">
                        <Flame className="size-3.5 text-amber-400" />
                        Streak: <strong>{scrambleStreak}</strong>
                      </span>
                      <span>
                        Solved: <strong>{scrambleSolved}</strong>
                      </span>
                    </div>

                    <div
                      className={`flex flex-wrap items-center justify-center gap-2 rounded-2xl border p-5 transition-colors ${
                        scrambleFeedback === "correct"
                          ? "border-emerald-400 bg-emerald-500/15"
                          : scrambleFeedback === "wrong"
                            ? "border-rose-400 bg-rose-500/15"
                            : "bg-background/60"
                      }`}
                    >
                      {scrambleCurrent.scrambled.split("").map((ch, idx) => (
                        <span
                          key={`${ch}-${idx}`}
                          className="flex size-10 items-center justify-center rounded-xl border-2 border-primary/40 bg-card font-display text-xl font-bold text-foreground shadow-sm sm:size-12 sm:text-2xl"
                        >
                          {ch}
                        </span>
                      ))}
                    </div>

                    {scrambleHintShown && (
                      <p className="rounded-xl border border-amber-400/35 bg-amber-400/10 px-3 py-2 text-center text-xs text-amber-200">
                        Hint: {scrambleCurrent.entry.hint} · Starts with{" "}
                        <strong>{scrambleCurrent.entry.word[0]}</strong>
                      </p>
                    )}

                    <form
                      onSubmit={handleScrambleSubmit}
                      className="flex w-full items-center gap-2"
                    >
                      <Input
                        value={scrambleInput}
                        onChange={(e) => setScrambleInput(e.target.value.toUpperCase())}
                        placeholder="Type the unscrambled word..."
                        className="h-11 text-center font-display text-base font-semibold uppercase tracking-widest"
                        autoComplete="off"
                      />
                      <Button type="submit" className="h-11 px-5">
                        Check
                      </Button>
                    </form>

                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="gap-1.5 text-xs"
                        onClick={() => setScrambleHintShown(true)}
                      >
                        <Lightbulb className="size-3.5" /> Hint
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="gap-1.5 text-xs text-muted-foreground"
                        onClick={handleScrambleSkip}
                      >
                        <Shuffle className="size-3.5" /> Skip Word
                      </Button>
                    </div>
                  </div>
                )}

                {activeGame === "mathblitz" && (
                  <div className="flex w-full max-w-md flex-col items-center gap-4">
                    <div className="flex w-full items-center justify-between rounded-xl border bg-background/70 px-3.5 py-2 text-xs tabular-nums">
                      <span className="flex items-center gap-1.5 font-semibold">
                        <Timer className="size-3.5 text-primary" />
                        {mathTimeLeft}s
                      </span>
                      <span className="flex items-center gap-1">
                        <Flame className="size-3.5 text-amber-400" />
                        Streak: <strong>{mathStreak}</strong>
                      </span>
                      <span>
                        Score: <strong className="text-primary">{mathScore}</strong>
                      </span>
                    </div>

                    <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                      <div
                        className={`h-full transition-all duration-500 ${
                          mathTimeLeft <= 10 ? "bg-rose-400" : "bg-primary"
                        }`}
                        style={{
                          width: `${Math.max(0, Math.min(100, (mathTimeLeft / 45) * 100))}%`,
                        }}
                      />
                    </div>

                    <div
                      className={`flex w-full items-center justify-center rounded-2xl border py-8 font-display text-4xl font-bold tracking-tight transition-colors sm:text-5xl ${
                        mathFeedback === "correct"
                          ? "border-emerald-400 bg-emerald-500/15 text-emerald-300"
                          : mathFeedback === "wrong"
                            ? "border-rose-400 bg-rose-500/15 text-rose-300"
                            : "bg-background/60"
                      }`}
                    >
                      {mathQuestion.expression} = ?
                    </div>

                    <div className="grid w-full grid-cols-2 gap-3">
                      {mathQuestion.choices.map((choice, idx) => (
                        <Button
                          key={`${choice}-${idx}`}
                          type="button"
                          variant="outline"
                          disabled={phase !== "playing" || mathTimeLeft <= 0}
                          onClick={() => handleMathChoice(choice)}
                          className="relative h-16 font-display text-2xl font-bold tabular-nums hover:border-primary hover:bg-primary/15"
                        >
                          <span className="absolute top-1.5 left-2.5 text-[10px] font-medium text-muted-foreground">
                            {idx + 1}
                          </span>
                          {choice}
                        </Button>
                      ))}
                    </div>
                  </div>
                )}

                {activeGame === "simon" && (
                  <div className="flex w-full max-w-sm flex-col items-center gap-4">
                    <div className="flex w-full items-center justify-between rounded-xl border bg-background/70 px-3.5 py-2 text-xs tabular-nums">
                      <span>
                        Level: <strong className="text-primary">{simonLevel}</strong>
                      </span>
                      <span className="font-medium text-muted-foreground">
                        {simonShowing
                          ? "Watch pattern..."
                          : `Tap ${simonStep + 1} / ${simonSeq.length}`}
                      </span>
                      <span>
                        Best: <strong>L{bests.simonLevel}</strong>
                      </span>
                    </div>

                    <div
                      className="grid w-full max-w-[300px] grid-cols-2 gap-3"
                      role="group"
                      aria-label="Simon Pulse pads"
                    >
                      {SIMON_PADS.map((pad) => {
                        const lit = simonLitPad === pad.id;
                        const styles = SIMON_PAD_STYLES[pad.id];
                        return (
                          <button
                            key={pad.id}
                            type="button"
                            disabled={phase !== "playing" || simonShowing}
                            onClick={() => handleSimonPadPress(pad.id)}
                            aria-label={`${pad.label} pulse pad`}
                            className={`flex aspect-square items-center justify-center rounded-2xl border-2 font-display text-sm font-semibold uppercase tracking-wide transition-all duration-150 ${
                              lit ? styles.active : styles.idle
                            }`}
                          >
                            {pad.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {activeGame === "numberguess" && (
                  <div className="flex w-full max-w-md flex-col items-center gap-4">
                    <div className="flex w-full items-center justify-between rounded-xl border bg-background/70 px-3.5 py-2 text-xs tabular-nums">
                      <span>
                        Range:{" "}
                        <strong className="text-primary">
                          {huntRange[0]}–{huntRange[1]}
                        </strong>
                      </span>
                      <span>
                        Tries:{" "}
                        <strong>
                          {guessHistory.length} / {getNumberHuntMaxAttempts(difficulty)}
                        </strong>
                      </span>
                    </div>

                    <form
                      onSubmit={handleNumberGuessSubmit}
                      className="flex w-full items-center gap-2"
                    >
                      <Input
                        type="number"
                        min={1}
                        max={100}
                        value={guessInput}
                        disabled={phase !== "playing"}
                        onChange={(e) => setGuessInput(e.target.value)}
                        placeholder={`Guess ${huntRange[0]}–${huntRange[1]}`}
                        className="h-12 text-center font-display text-xl font-bold tabular-nums"
                      />
                      <Button type="submit" disabled={phase !== "playing"} className="h-12 px-6">
                        Hunt
                      </Button>
                    </form>

                    {guessHistory.length > 0 ? (
                      <div className="flex w-full flex-col gap-2">
                        {guessHistory.slice(0, 6).map((item, idx) => (
                          <div
                            key={`${item.value}-${idx}`}
                            className="flex items-center justify-between rounded-xl border bg-background/60 px-3.5 py-2 text-xs"
                          >
                            <span className="font-display text-base font-bold tabular-nums">
                              {item.value}
                            </span>
                            <span
                              className={`font-semibold ${
                                item.eval.temperature === "exact"
                                  ? "text-emerald-400"
                                  : item.eval.temperature === "scorching"
                                    ? "text-rose-400"
                                    : item.eval.temperature === "hot"
                                      ? "text-orange-400"
                                      : item.eval.temperature === "warm"
                                        ? "text-amber-300"
                                        : "text-cyan-300"
                              }`}
                            >
                              {item.eval.label}
                              {item.eval.relation === "higher"
                                ? " · Higher ↑"
                                : item.eval.relation === "lower"
                                  ? " · Lower ↓"
                                  : ""}
                            </span>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-center text-xs text-muted-foreground">
                        Smart tip: start at 50 to split the search range in half!
                      </p>
                    )}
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
                Try asking: “Play Word Scramble”, “Play Math Blitz”, “Play Simon Pulse”, “Play
                Number Hunt”, or “Play Connect 4”.
              </p>
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}
