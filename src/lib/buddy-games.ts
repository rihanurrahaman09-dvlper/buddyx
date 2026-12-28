export type BuddyGameId =
  | "tictactoe"
  | "connect4"
  | "rps"
  | "memory"
  | "wordscramble"
  | "mathblitz"
  | "simon"
  | "numberguess";

export type GamePhase = "title" | "playing" | "victory" | "draw" | "defeat";

export type GameDifficulty = "chill" | "smart";

export type TicTacToeCell = "X" | "O" | null;

export interface TicTacToeResult {
  winner: "X" | "O" | "draw" | null;
  line: number[] | null;
}

const TTT_LINES: readonly number[][] = [
  [0, 1, 2],
  [3, 4, 5],
  [6, 7, 8],
  [0, 3, 6],
  [1, 4, 7],
  [2, 5, 8],
  [0, 4, 8],
  [2, 4, 6],
];

export function evaluateTicTacToe(board: readonly TicTacToeCell[]): TicTacToeResult {
  for (const line of TTT_LINES) {
    const [a, b, c] = line;
    if (board[a] && board[a] === board[b] && board[a] === board[c]) {
      return { winner: board[a], line };
    }
  }
  if (board.every((cell) => cell !== null)) {
    return { winner: "draw", line: null };
  }
  return { winner: null, line: null };
}

function minimaxTicTacToe(board: TicTacToeCell[], depth: number, isMaximizing: boolean): number {
  const res = evaluateTicTacToe(board);
  if (res.winner === "O") return 10 - depth;
  if (res.winner === "X") return depth - 10;
  if (res.winner === "draw") return 0;

  if (isMaximizing) {
    let best = -Infinity;
    for (let i = 0; i < 9; i++) {
      if (board[i] === null) {
        board[i] = "O";
        best = Math.max(best, minimaxTicTacToe(board, depth + 1, false));
        board[i] = null;
      }
    }
    return best;
  }

  let best = Infinity;
  for (let i = 0; i < 9; i++) {
    if (board[i] === null) {
      board[i] = "X";
      best = Math.min(best, minimaxTicTacToe(board, depth + 1, true));
      board[i] = null;
    }
  }
  return best;
}

export function chooseBuddyTicTacToeMove(
  board: readonly TicTacToeCell[],
  difficulty: GameDifficulty = "smart",
): number {
  const open: number[] = [];
  for (let i = 0; i < 9; i++) {
    if (board[i] === null) open.push(i);
  }
  if (open.length === 0) return -1;

  // Chill mode plays opportunistically (takes instant wins, otherwise friendly random)
  if (difficulty === "chill") {
    for (const idx of open) {
      const next = [...board];
      next[idx] = "O";
      if (evaluateTicTacToe(next).winner === "O") return idx;
    }
    return open[Math.floor(Math.random() * open.length)];
  }

  let bestScore = -Infinity;
  let bestMove = open[0];
  const copy = [...board];
  for (const idx of open) {
    copy[idx] = "O";
    const score = minimaxTicTacToe(copy, 0, false);
    copy[idx] = null;
    if (score > bestScore) {
      bestScore = score;
      bestMove = idx;
    }
  }
  return bestMove;
}

// --- Connect Four (6 rows x 7 cols) ---
export const C4_ROWS = 6;
export const C4_COLS = 7;
export type Connect4Cell = "player" | "buddy" | null;

export function createEmptyConnect4Board(): Connect4Cell[][] {
  return Array.from({ length: C4_ROWS }, () => Array.from({ length: C4_COLS }, () => null));
}

export function dropConnect4Disc(
  board: Connect4Cell[][],
  col: number,
  who: "player" | "buddy",
): { board: Connect4Cell[][]; row: number } | null {
  if (col < 0 || col >= C4_COLS) return null;
  for (let r = C4_ROWS - 1; r >= 0; r--) {
    if (board[r][col] === null) {
      const next = board.map((row) => [...row]);
      next[r][col] = who;
      return { board: next, row: r };
    }
  }
  return null;
}

export function evaluateConnect4(board: Connect4Cell[][]): {
  winner: "player" | "buddy" | "draw" | null;
  cells: [number, number][] | null;
} {
  const dirs: [number, number][] = [
    [0, 1],
    [1, 0],
    [1, 1],
    [1, -1],
  ];
  for (let r = 0; r < C4_ROWS; r++) {
    for (let c = 0; c < C4_COLS; c++) {
      const who = board[r][c];
      if (!who) continue;
      for (const [dr, dc] of dirs) {
        const line: [number, number][] = [[r, c]];
        let ok = true;
        for (let k = 1; k < 4; k++) {
          const nr = r + dr * k;
          const nc = c + dc * k;
          if (nr < 0 || nr >= C4_ROWS || nc < 0 || nc >= C4_COLS || board[nr][nc] !== who) {
            ok = false;
            break;
          }
          line.push([nr, nc]);
        }
        if (ok) return { winner: who, cells: line };
      }
    }
  }
  const hasSpace = board[0].some((cell) => cell === null);
  return { winner: hasSpace ? null : "draw", cells: null };
}

export function chooseBuddyConnect4Column(
  board: Connect4Cell[][],
  difficulty: GameDifficulty = "smart",
): number {
  const validCols: number[] = [];
  for (let c = 0; c < C4_COLS; c++) {
    if (board[0][c] === null) validCols.push(c);
  }
  if (validCols.length === 0) return -1;

  // 1. Immediate win for BuddyX
  for (const col of validCols) {
    const dropped = dropConnect4Disc(board, col, "buddy");
    if (dropped && evaluateConnect4(dropped.board).winner === "buddy") {
      return col;
    }
  }

  // 2. Block immediate player win
  for (const col of validCols) {
    const dropped = dropConnect4Disc(board, col, "player");
    if (dropped && evaluateConnect4(dropped.board).winner === "player") {
      return col;
    }
  }

  if (difficulty === "chill") {
    return validCols[Math.floor(Math.random() * validCols.length)];
  }

  // 3. Heuristic scoring: prefer center columns and avoid handing player an instant win above
  const centerOrder = [3, 2, 4, 1, 5, 0, 6];
  let bestCol = validCols[0];
  let bestScore = -Infinity;

  for (const col of centerOrder) {
    if (!validCols.includes(col)) continue;
    const dropped = dropConnect4Disc(board, col, "buddy");
    if (!dropped) continue;
    let score = (3 - Math.abs(3 - col)) * 4;

    // Check if dropping here sets up an immediate player win right above
    const above = dropConnect4Disc(dropped.board, col, "player");
    if (above && evaluateConnect4(above.board).winner === "player") {
      score -= 50;
    }

    // Count two/three in a row potential near dropped cell
    const dirs: [number, number][] = [
      [0, 1],
      [1, 0],
      [1, 1],
      [1, -1],
    ];
    for (const [dr, dc] of dirs) {
      let own = 1;
      for (const sign of [-1, 1]) {
        for (let step = 1; step <= 2; step++) {
          const nr = dropped.row + dr * sign * step;
          const nc = col + dc * sign * step;
          if (
            nr >= 0 &&
            nr < C4_ROWS &&
            nc >= 0 &&
            nc < C4_COLS &&
            dropped.board[nr][nc] === "buddy"
          ) {
            own += 1;
          }
        }
      }
      score += own * own * 2;
    }

    if (score > bestScore) {
      bestScore = score;
      bestCol = col;
    }
  }

  return bestCol;
}

// --- Rock Paper Scissors ---
export type RpsChoice = "rock" | "paper" | "scissors";
export const RPS_CHOICES: readonly RpsChoice[] = ["rock", "paper", "scissors"];

export function evaluateRpsRound(player: RpsChoice, buddy: RpsChoice): "player" | "buddy" | "draw" {
  if (player === buddy) return "draw";
  if (
    (player === "rock" && buddy === "scissors") ||
    (player === "paper" && buddy === "rock") ||
    (player === "scissors" && buddy === "paper")
  ) {
    return "player";
  }
  return "buddy";
}

export function chooseBuddyRpsChoice(
  recentPlayerChoices: readonly RpsChoice[],
  difficulty: GameDifficulty = "smart",
): RpsChoice {
  if (difficulty === "smart" && recentPlayerChoices.length >= 2) {
    const last = recentPlayerChoices[recentPlayerChoices.length - 1];
    const prev = recentPlayerChoices[recentPlayerChoices.length - 2];
    if (last === prev) {
      // Counter repeat habits
      if (last === "rock") return "paper";
      if (last === "paper") return "scissors";
      return "rock";
    }
  }
  return RPS_CHOICES[Math.floor(Math.random() * RPS_CHOICES.length)];
}

// --- Memory Match (4x4 = 8 pairs) ---
export interface MemoryCard {
  id: number;
  pairId: string;
  label: string;
  symbol: string;
  matchedBy: "player" | "buddy" | null;
}

const MEMORY_SYMBOLS: readonly { pairId: string; label: string; symbol: string }[] = [
  { pairId: "star", label: "Starlight", symbol: "✦" },
  { pairId: "bolt", label: "Spark", symbol: "⚡" },
  { pairId: "moon", label: "Crescent", symbol: "☾" },
  { pairId: "compass", label: "Compass", symbol: "❖" },
  { pairId: "wave", label: "Wave", symbol: "≈" },
  { pairId: "sun", label: "Sol", symbol: "☼" },
  { pairId: "leaf", label: "Flora", symbol: "❀" },
  { pairId: "crown", label: "Apex", symbol: "♛" },
];

export function createShuffledMemoryDeck(seedFn: () => number = Math.random): MemoryCard[] {
  const raw = [...MEMORY_SYMBOLS, ...MEMORY_SYMBOLS].map((item, index) => ({
    id: index,
    pairId: item.pairId,
    label: item.label,
    symbol: item.symbol,
    matchedBy: null as "player" | "buddy" | null,
  }));
  for (let i = raw.length - 1; i > 0; i--) {
    const j = Math.floor(seedFn() * (i + 1));
    [raw[i], raw[j]] = [raw[j], raw[i]];
  }
  return raw;
}

export function chooseBuddyMemoryPair(
  deck: readonly MemoryCard[],
  seenMemory: Readonly<Record<number, string>>,
  difficulty: GameDifficulty = "smart",
): [number, number] | null {
  const unmatched = deck
    .map((card, idx) => ({ card, idx }))
    .filter(({ card }) => card.matchedBy === null);
  if (unmatched.length < 2) return null;

  if (difficulty === "smart") {
    const byPair = new Map<string, number[]>();
    for (const { idx } of unmatched) {
      const seenPair = seenMemory[idx];
      if (!seenPair) continue;
      const list = byPair.get(seenPair) ?? [];
      list.push(idx);
      byPair.set(seenPair, list);
      if (list.length >= 2) {
        return [list[0], list[1]];
      }
    }
  }

  const first = unmatched[Math.floor(Math.random() * unmatched.length)].idx;
  const firstSeen = difficulty === "smart" ? seenMemory[first] : undefined;
  if (firstSeen) {
    const mate = unmatched.find(({ idx }) => idx !== first && seenMemory[idx] === firstSeen);
    if (mate) return [first, mate.idx];
  }

  const remaining = unmatched.filter(({ idx }) => idx !== first);
  const second = remaining[Math.floor(Math.random() * remaining.length)].idx;
  return [first, second];
}

// --- Word Scramble ---
export interface ScrambleWordEntry {
  word: string;
  category: string;
  hint: string;
}

export const SCRAMBLE_WORDS: readonly ScrambleWordEntry[] = [
  { word: "GALAXY", category: "Space", hint: "A massive system of stars, gas, and dust" },
  { word: "ORBIT", category: "Space", hint: "Curved path of a planet around a star" },
  { word: "COMET", category: "Space", hint: "Icy visitor with a glowing tail" },
  { word: "NEBULA", category: "Space", hint: "Colorful cosmic cloud where stars form" },
  { word: "PLANET", category: "Space", hint: "Large world circling a sun" },
  { word: "SATURN", category: "Space", hint: "Famous ringed gas giant" },
  { word: "CIPHER", category: "Tech", hint: "Secret code used to hide messages" },
  { word: "KERNEL", category: "Tech", hint: "Core engine of an operating system" },
  { word: "BINARY", category: "Tech", hint: "Language made of only 0s and 1s" },
  { word: "PIXEL", category: "Tech", hint: "Single tiny dot on a digital screen" },
  { word: "ROUTER", category: "Tech", hint: "Directs internet traffic to your devices" },
  { word: "VECTOR", category: "Tech", hint: "Quantity with both direction and size" },
  { word: "COMPASS", category: "Explore", hint: "Tool that always points north" },
  { word: "GLACIER", category: "Nature", hint: "Slow-moving river of ancient ice" },
  { word: "CANYON", category: "Nature", hint: "Deep valley carved by a river" },
  { word: "AURORA", category: "Nature", hint: "Shimmering sky lights near the poles" },
  { word: "FOREST", category: "Nature", hint: "Dense home of tall trees and wildlife" },
  { word: "VOLCANO", category: "Nature", hint: "Mountain that erupts with molten lava" },
  { word: "RHYTHM", category: "Music", hint: "Steady beat pattern in a song" },
  { word: "MELODY", category: "Music", hint: "Memorable main tune you hum along to" },
  { word: "PRISM", category: "Science", hint: "Splits white light into a rainbow" },
  { word: "PHOTON", category: "Science", hint: "Tiny particle of light energy" },
  { word: "OXYGEN", category: "Science", hint: "Essential gas we breathe every second" },
  { word: "MAGNET", category: "Science", hint: "Object with north and south poles" },
  { word: "BRIDGE", category: "World", hint: "Structure spanning over water or roads" },
  { word: "LANTERN", category: "World", hint: "Portable glowing light case" },
  { word: "PUZZLE", category: "Play", hint: "Brain teaser waiting to be solved" },
  { word: "TROPHY", category: "Play", hint: "Shiny prize awarded to a champion" },
];

export function scrambleWord(word: string, seedFn: () => number = Math.random): string {
  const letters = word.toUpperCase().split("");
  if (letters.length <= 1) return word.toUpperCase();
  const isUniform = letters.every((ch) => ch === letters[0]);
  if (isUniform) return word.toUpperCase();

  let result = word.toUpperCase();
  for (let attempt = 0; attempt < 12; attempt++) {
    const arr = [...letters];
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(seedFn() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    result = arr.join("");
    if (result !== word.toUpperCase()) return result;
  }
  // Guaranteed shift if random shuffles matched original
  return `${letters.slice(1).join("")}${letters[0]}`;
}

export function pickNextScrambleWord(
  previousWord: string | null,
  difficulty: GameDifficulty = "smart",
  seedFn: () => number = Math.random,
): { entry: ScrambleWordEntry; scrambled: string } {
  const filtered = SCRAMBLE_WORDS.filter((item) => {
    if (previousWord && item.word === previousWord) return false;
    if (difficulty === "chill") return item.word.length <= 6;
    return true;
  });
  const pool = filtered.length > 0 ? filtered : SCRAMBLE_WORDS;
  const entry = pool[Math.floor(seedFn() * pool.length)];
  return {
    entry,
    scrambled: scrambleWord(entry.word, seedFn),
  };
}

// --- Quick Math Blitz ---
export interface MathQuestion {
  expression: string;
  answer: number;
  choices: number[];
}

export function generateMathQuestion(
  difficulty: GameDifficulty = "smart",
  streak = 0,
  seedFn: () => number = Math.random,
): MathQuestion {
  const randInt = (min: number, max: number) => Math.floor(seedFn() * (max - min + 1)) + min;
  const boost = Math.min(streak, 6);
  const ops: Array<"+" | "-" | "×" | "÷"> =
    difficulty === "chill" ? ["+", "-", "×"] : ["+", "-", "×", "÷"];
  const op = ops[Math.floor(seedFn() * ops.length)];

  let a = 0;
  let b = 0;
  let answer = 0;
  let expression = "";

  if (op === "+") {
    a = randInt(difficulty === "chill" ? 4 : 12, (difficulty === "chill" ? 20 : 45) + boost * 4);
    b = randInt(3, (difficulty === "chill" ? 18 : 35) + boost * 3);
    answer = a + b;
    expression = `${a} + ${b}`;
  } else if (op === "-") {
    b = randInt(2, (difficulty === "chill" ? 15 : 28) + boost * 2);
    answer = randInt(2, (difficulty === "chill" ? 18 : 40) + boost * 3);
    a = answer + b;
    expression = `${a} - ${b}`;
  } else if (op === "×") {
    a = randInt(2, difficulty === "chill" ? 9 : 12 + Math.floor(boost / 2));
    b = randInt(2, difficulty === "chill" ? 9 : 12);
    answer = a * b;
    expression = `${a} × ${b}`;
  } else {
    b = randInt(2, 11);
    answer = randInt(2, 12 + Math.floor(boost / 2));
    a = b * answer;
    expression = `${a} ÷ ${b}`;
  }

  const distractors = new Set<number>([answer]);
  let guard = 0;
  while (distractors.size < 4 && guard < 40) {
    guard++;
    const deltaPool =
      op === "×" ? [-b, b, -a, a, -2, 2, -1, 1] : [-10, -5, -3, -2, -1, 1, 2, 3, 5, 10];
    const delta = deltaPool[Math.floor(seedFn() * deltaPool.length)];
    const candidate = answer + delta;
    if (candidate >= 0 && candidate !== answer) {
      distractors.add(candidate);
    }
  }
  let extra = 1;
  while (distractors.size < 4) {
    distractors.add(answer + extra++);
  }

  const choices = Array.from(distractors);
  for (let i = choices.length - 1; i > 0; i--) {
    const j = Math.floor(seedFn() * (i + 1));
    [choices[i], choices[j]] = [choices[j], choices[i]];
  }
  return { expression, answer, choices };
}

// --- Simon Pulse (4-pad audio-visual memory sequence) ---
export type SimonPadId = 0 | 1 | 2 | 3;

export const SIMON_PADS: readonly { id: SimonPadId; label: string; freq: number }[] = [
  { id: 0, label: "Cyan", freq: 329.63 },
  { id: 1, label: "Amber", freq: 392.0 },
  { id: 2, label: "Emerald", freq: 493.88 },
  { id: 3, label: "Rose", freq: 587.33 },
];

export function nextSimonSequence(
  current: readonly SimonPadId[],
  seedFn: () => number = Math.random,
): SimonPadId[] {
  const nextPad = Math.floor(seedFn() * 4) as SimonPadId;
  return [...current, nextPad];
}

export function playSimonPadTone(padId: SimonPadId, muted: boolean): void {
  if (muted || typeof window === "undefined") return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const pad = SIMON_PADS[padId];
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(pad.freq, now);
    gain.gain.setValueAtTime(0.11, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.25);
    window.setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 350);
  } catch {
    // Ignore audio context blocks
  }
}

// --- Number Hunt (Hot / Cold 1–100 Deduction) ---
export type NumberTemp = "exact" | "scorching" | "hot" | "warm" | "cool" | "freezing";

export interface NumberGuessEvaluation {
  relation: "correct" | "higher" | "lower";
  temperature: NumberTemp;
  distance: number;
  label: string;
}

export function getNumberHuntMaxAttempts(difficulty: GameDifficulty): number {
  return difficulty === "chill" ? 10 : 7;
}

export function generateSecretNumber(seedFn: () => number = Math.random): number {
  return Math.floor(seedFn() * 100) + 1;
}

export function evaluateNumberGuess(secret: number, guess: number): NumberGuessEvaluation {
  const distance = Math.abs(secret - guess);
  if (distance === 0) {
    return { relation: "correct", temperature: "exact", distance: 0, label: "Bullseye!" };
  }
  const relation = guess < secret ? "higher" : "lower";
  if (distance <= 3) {
    return { relation, temperature: "scorching", distance, label: "Scorching!" };
  }
  if (distance <= 8) {
    return { relation, temperature: "hot", distance, label: "Very Hot" };
  }
  if (distance <= 18) {
    return { relation, temperature: "warm", distance, label: "Warm" };
  }
  if (distance <= 32) {
    return { relation, temperature: "cool", distance, label: "Cool" };
  }
  return { relation, temperature: "freezing", distance, label: "Freezing" };
}

// --- Voice/Text Game Intent Parser ---
export function parseGameNavigationFromText(text: string): BuddyGameId | null {
  const lower = text.toLowerCase();
  if (/\b(tic\s*-?\s*tac\s*-?\s*toe|noughts and crosses|xo game)\b/.test(lower)) {
    return "tictactoe";
  }
  if (/\b(connect\s*4|connect\s*four|four in a row)\b/.test(lower)) {
    return "connect4";
  }
  if (/\b(rock\s*paper\s*scissors|rps)\b/.test(lower)) {
    return "rps";
  }
  if (/\b(memory\s*(match|game|cards)|card\s*match)\b/.test(lower)) {
    return "memory";
  }
  if (/\b(word\s*scramble|scramble\s*game|unscramble)\b/.test(lower)) {
    return "wordscramble";
  }
  if (/\b(math\s*blitz|quick\s*math|math\s*game|mental\s*math)\b/.test(lower)) {
    return "mathblitz";
  }
  if (/\b(simon\s*(pulse|says|game)?|sequence\s*game|pulse\s*game)\b/.test(lower)) {
    return "simon";
  }
  if (/\b(number\s*(hunt|guess|guessing)|guess\s*the\s*number|secret\s*code)\b/.test(lower)) {
    return "numberguess";
  }
  return null;
}

export function playGameTone(
  kind: "move" | "win" | "lose" | "draw" | "flip",
  muted: boolean,
): void {
  if (muted || typeof window === "undefined") return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const seq =
      kind === "win"
        ? [523.25, 659.25, 783.99]
        : kind === "lose"
          ? [392, 329.63, 261.63]
          : kind === "draw"
            ? [440, 440]
            : kind === "flip"
              ? [620]
              : [480];

    seq.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = kind === "lose" ? "triangle" : "sine";
      osc.frequency.setValueAtTime(freq, now + idx * 0.08);
      gain.gain.setValueAtTime(0.08, now + idx * 0.08);
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.08 + 0.14);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.08);
      osc.stop(now + idx * 0.08 + 0.15);
    });

    window.setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 600);
  } catch {
    // Ignore audio context blocks
  }
}
