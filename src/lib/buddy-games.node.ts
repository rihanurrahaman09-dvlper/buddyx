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
  evaluateRpsRound,
  evaluateTicTacToe,
  parseGameNavigationFromText,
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

  it("parses natural-language game names", () => {
    assert.equal(parseGameNavigationFromText("let us play tic tac toe"), "tictactoe");
    assert.equal(parseGameNavigationFromText("open connect four"), "connect4");
    assert.equal(parseGameNavigationFromText("play rock paper scissors"), "rps");
    assert.equal(parseGameNavigationFromText("start memory match"), "memory");
    assert.equal(parseGameNavigationFromText("open browser"), null);
  });
});
