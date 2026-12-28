import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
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
  getNumberHuntMaxAttempts,
  nextSimonSequence,
  parseGameNavigationFromText,
  pickNextScrambleWord,
  scrambleWord,
  type TicTacToeCell,
} from "./buddy-games";

describe("buddy-games engine", () => {
  it("detects Tic-Tac-Toe winners and draws accurately", () => {
    const xWin: TicTacToeCell[] = ["X", "X", "X", null, "O", null, "O", null, null];
    assert.equal(evaluateTicTacToe(xWin).winner, "X");
    assert.deepEqual(evaluateTicTacToe(xWin).line, [0, 1, 2]);

    const drawBoard: TicTacToeCell[] = ["X", "O", "X", "X", "O", "O", "O", "X", "X"];
    assert.equal(evaluateTicTacToe(drawBoard).winner, "draw");
  });

  it("blocks player wins and takes winning moves in smart Tic-Tac-Toe", () => {
    const winMoveBoard: TicTacToeCell[] = ["O", "O", null, "X", "X", null, null, null, null];
    assert.equal(chooseBuddyTicTacToeMove(winMoveBoard, "smart"), 2);

    const blockMoveBoard: TicTacToeCell[] = ["X", "X", null, null, "O", null, null, null, null];
    assert.equal(chooseBuddyTicTacToeMove(blockMoveBoard, "smart"), 2);
  });

  it("evaluates Connect Four horizontal/diagonal wins and smart blocks", () => {
    let board = createEmptyConnect4Board();
    board = dropConnect4Disc(board, 0, "player")!.board;
    board = dropConnect4Disc(board, 1, "player")!.board;
    board = dropConnect4Disc(board, 2, "player")!.board;

    // Buddy should block col 3 immediately
    assert.equal(chooseBuddyConnect4Column(board, "smart"), 3);

    board = dropConnect4Disc(board, 3, "player")!.board;
    assert.equal(evaluateConnect4(board).winner, "player");
  });

  it("evaluates Rock-Paper-Scissors rules and detects repeat patterns", () => {
    assert.equal(evaluateRpsRound("rock", "scissors"), "player");
    assert.equal(evaluateRpsRound("paper", "scissors"), "buddy");
    assert.equal(evaluateRpsRound("rock", "rock"), "draw");

    assert.equal(chooseBuddyRpsChoice(["rock", "rock"], "smart"), "paper");
  });

  it("builds a 16-card Memory Match deck and pairs known seen cards", () => {
    const deck = createShuffledMemoryDeck(() => 0.42);
    assert.equal(deck.length, 16);
    const seen: Record<number, string> = {};
    const firstPair = deck[0].pairId;
    const matchIdx = deck.findIndex((c, idx) => idx !== 0 && c.pairId === firstPair);
    seen[0] = firstPair;
    seen[matchIdx] = firstPair;

    const chosen = chooseBuddyMemoryPair(deck, seen, "smart");
    assert.ok(chosen);
    assert.deepEqual(
      chosen.sort((a, b) => a - b),
      [0, matchIdx].sort((a, b) => a - b),
    );
  });

  it("scrambles words differently and avoids repeating the previous word", () => {
    const scrambled = scrambleWord("GALAXY", () => 0.37);
    assert.notEqual(scrambled, "GALAXY");
    assert.deepEqual(scrambled.split("").sort(), "GALAXY".split("").sort());

    const next = pickNextScrambleWord("GALAXY", "chill", () => 0.1);
    assert.notEqual(next.entry.word, "GALAXY");
    assert.ok(next.entry.word.length <= 6);
  });

  it("generates Math Blitz questions with 4 unique non-negative choices containing the answer", () => {
    const q = generateMathQuestion("smart", 3, () => 0.55);
    assert.equal(q.choices.length, 4);
    assert.equal(new Set(q.choices).size, 4);
    assert.ok(q.choices.includes(q.answer));
    assert.ok(q.choices.every((n) => n >= 0));
  });

  it("grows Simon Pulse sequence by 1 valid pad id", () => {
    const seq = nextSimonSequence([0, 2], () => 0.75);
    assert.deepEqual(seq, [0, 2, 3]);
  });

  it("evaluates Number Hunt hot/cold distance and difficulty attempt limits", () => {
    assert.equal(getNumberHuntMaxAttempts("chill"), 10);
    assert.equal(getNumberHuntMaxAttempts("smart"), 7);
    assert.equal(evaluateNumberGuess(50, 50).temperature, "exact");
    assert.equal(evaluateNumberGuess(50, 48).temperature, "scorching");
    assert.equal(evaluateNumberGuess(50, 48).relation, "higher");
    assert.equal(evaluateNumberGuess(50, 90).temperature, "freezing");
    assert.equal(evaluateNumberGuess(50, 90).relation, "lower");
  });

  it("parses natural-language game names", () => {
    assert.equal(parseGameNavigationFromText("let us play tic tac toe"), "tictactoe");
    assert.equal(parseGameNavigationFromText("open connect four"), "connect4");
    assert.equal(parseGameNavigationFromText("play rock paper scissors"), "rps");
    assert.equal(parseGameNavigationFromText("start memory match"), "memory");
    assert.equal(parseGameNavigationFromText("play word scramble"), "wordscramble");
    assert.equal(parseGameNavigationFromText("start math blitz"), "mathblitz");
    assert.equal(parseGameNavigationFromText("play simon pulse"), "simon");
    assert.equal(parseGameNavigationFromText("play number hunt"), "numberguess");
    assert.equal(parseGameNavigationFromText("open browser"), null);
  });
});
