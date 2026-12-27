export type BuddyGameId = "tictactoe" | "connect4" | "rps" | "memory";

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
