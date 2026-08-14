import test from "node:test";
import assert from "node:assert/strict";
import {
  createDeck,
  startGame,
  canPlayCard,
  playCard,
  drawCards,
  finishDeferredTurn,
  catchUno,
  armUno,
  timeoutTurn,
  assertGameIntegrity,
  activePlayerId,
  playableCards
} from "../js/game-engine.js";

const fixedRandom = () => 0.42;
const players = ["p1", "p2", "p3", "p4"];

test("klasik destede el değiştirme dahil 112 benzersiz kart bulunur", () => {
  const deck = createDeck();
  assert.equal(deck.length, 112);
  assert.equal(new Set(deck.map((card) => card.id)).size, 112);
  assert.equal(deck.filter((card) => card.value === "swap").length, 4);
});

test("oyun modları kendi özel kartlarını desteye ekler", () => {
  const death = createDeck({ gameMode: "death" });
  const flip = createDeck({ gameMode: "flipDance" });
  const chaos = createDeck({ gameMode: "chaos" });
  assert.equal(death.length, 117);
  assert.equal(death.filter((card) => card.value === "draw10").length, 4);
  assert.equal(death.filter((card) => card.value === "draw100").length, 1);
  assert.equal(flip.length, 116);
  assert.equal(flip.filter((card) => card.value === "flip").length, 4);
  assert.equal(chaos.length, 121);
});

test("oyun 2-4 kişi sınırını uygular", () => {
  assert.throws(() => startGame(["p1"]), /2 ile 4/);
  assert.throws(() => startGame(["1", "2", "3", "4", "5"]), /2 ile 4/);
  assert.doesNotThrow(() => startGame(["1", "2"], {}, fixedRandom));
});

test("başlangıçta kartlar eksiksiz ve eller doğru dağıtılır", () => {
  const game = startGame(players, { startingCards: 7 }, fixedRandom, 1000);
  players.forEach((id) => assert.equal(game.hands[id].length, 7));
  assert.equal(game.discard.length, 1);
  assert.equal(game.deck.length, 83);
  assert.equal(game.turnDeadline, 46000);
  assertGameIntegrity(game);
});

test("aynı renk, aynı değer ve joker oynanabilir", () => {
  const game = startGame(["p1", "p2"], {}, fixedRandom);
  game.discard = [{ id: "top", color: "red", value: "5" }];
  game.currentColor = "red";
  assert.equal(canPlayCard({ color: "red", value: "2" }, game, {}), true);
  assert.equal(canPlayCard({ color: "blue", value: "5" }, game, {}), true);
  assert.equal(canPlayCard({ color: "wild", value: "wild" }, game, {}), true);
  assert.equal(canPlayCard({ color: "blue", value: "3" }, game, {}), false);
});

test("+2 zinciri birikir ve kart çekince temizlenir", () => {
  const game = startGame(["p1", "p2"], { stacking: true }, fixedRandom);
  game.hands.p1 = [{ id: "a", color: "red", value: "draw2" }, ...game.hands.p1];
  game.hands.p2 = [{ id: "b", color: "blue", value: "draw2" }, ...game.hands.p2];
  game.discard.push({ id: "fake", color: "red", value: "8" });
  game.currentColor = "red";
  const afterOne = playCard(game, "p1", "a", null, { stacking: true }, 1000);
  assert.equal(afterOne.pendingDraw, 2);
  const afterTwo = playCard(afterOne, "p2", "b", null, { stacking: true }, 2000);
  assert.equal(afterTwo.pendingDraw, 4);
  const before = afterTwo.hands.p1.length;
  const afterDraw = drawCards(afterTwo, "p1", { stacking: true }, 3000, fixedRandom);
  assert.equal(afterDraw.hands.p1.length, before + 4);
  assert.equal(afterDraw.pendingDraw, 0);
});

test("UNO çağrısı yapılmazsa rakip ceza verebilir", () => {
  const game = startGame(["p1", "p2"], {}, fixedRandom);
  game.hands.p1 = [
    { id: "play", color: "red", value: "3" },
    { id: "stay", color: "blue", value: "7" }
  ];
  game.discard.push({ id: "fake", color: "red", value: "9" });
  game.currentColor = "red";
  const played = playCard(game, "p1", "play", null, {}, 1000);
  assert.equal(played.unoVulnerable.playerId, "p1");
  const caught = catchUno(played, "p2", { unoPenalty: 2 }, 2000, fixedRandom);
  assert.equal(caught.hands.p1.length, 3);
  assert.equal(caught.unoVulnerable, null);
});

test("UNO önceden denirse oyuncu korunur", () => {
  const game = startGame(["p1", "p2"], {}, fixedRandom);
  game.hands.p1 = [
    { id: "play", color: "red", value: "3" },
    { id: "stay", color: "blue", value: "7" }
  ];
  game.discard.push({ id: "fake", color: "red", value: "9" });
  game.currentColor = "red";
  const armed = armUno(game, "p1");
  const played = playCard(armed, "p1", "play", null, {}, 1000);
  assert.equal(played.unoVulnerable, null);
});

test("süre dolunca kart çekilir ve sıra ilerler", () => {
  const game = startGame(["p1", "p2", "p3"], { turnTimer: 20 }, fixedRandom, 1000);
  assert.equal(activePlayerId(game), "p1");
  assert.throws(() => timeoutTurn(game, { turnTimer: 20 }, 20000), /henüz/);
  const timedOut = timeoutTurn(game, { turnTimer: 20 }, 21000, fixedRandom);
  assert.equal(timedOut.hands.p1.length, 8);
  assert.equal(activePlayerId(timedOut), "p2");
});

test("son kartı atan oyuncu eli kazanır", () => {
  const game = startGame(["p1", "p2"], {}, fixedRandom);
  game.hands.p1 = [{ id: "last", color: "red", value: "4" }];
  game.discard.push({ id: "fake", color: "red", value: "1" });
  game.currentColor = "red";
  const won = playCard(game, "p1", "last", null, {}, 1000);
  assert.equal(won.winnerId, "p1");
  assert.equal(won.turnDeadline, 0);
});

test("iki kişide ters ve atla kartları sırayı oynayana geri verir", () => {
  for (const value of ["reverse", "skip"]) {
    const game = startGame(["p1", "p2"], {}, fixedRandom);
    game.hands.p1.unshift({ id: `extra-${value}`, color: "red", value });
    game.discard.push({ id: `top-${value}`, color: "red", value: "6" });
    game.currentColor = "red";
    const next = playCard(game, "p1", `extra-${value}`, null, {}, 1000);
    assert.equal(activePlayerId(next), "p1");
  }
});

test("jokerde geçerli renk seçimi zorunludur", () => {
  const game = startGame(["p1", "p2"], {}, fixedRandom);
  game.hands.p1.unshift({ id: "joker", color: "wild", value: "wild" });
  assert.throws(() => playCard(game, "p1", "joker", null, {}), /renk seçmelisin/i);
  const next = playCard(game, "p1", "joker", "green", {});
  assert.equal(next.currentColor, "green");
});

test("ceza zinciri kapalıyken oyuncu kart atamaz", () => {
  const game = startGame(["p1", "p2"], {}, fixedRandom);
  game.pendingDraw = 2;
  game.discard.push({ id: "top-draw", color: "red", value: "draw2" });
  game.currentColor = "red";
  assert.equal(canPlayCard({ id: "another", color: "red", value: "draw2" }, game, { stacking: false }), false);
});

test("dört kişilik otomatik simülasyon kazananla biter ve deste bozulmaz", () => {
  let seed = 92821;
  const random = () => {
    seed = (seed * 48271) % 2147483647;
    return seed / 2147483647;
  };
  const settings = { stacking: true, drawMode: "single", turnTimer: 0 };
  let game = startGame(players, settings, random, 0);
  for (let move = 0; move < 4000 && !game.winnerId; move += 1) {
    const player = activePlayerId(game);
    if (game.hands[player].length === 2) game = armUno(game, player);
    const options = playableCards(game, player, settings);
    if (options.length) {
      const card = options[Math.floor(random() * options.length)];
      const color = card.color === "wild" ? ["red", "blue", "green", "yellow"][Math.floor(random() * 4)] : null;
      const target = card.value === "swap"
        ? game.playerOrder.find((id) => id !== player)
        : null;
      game = playCard(game, player, card.id, color, settings, move + 1, target);
    } else {
      game = drawCards(game, player, settings, move + 1, random);
    }
    assertGameIntegrity(game);
  }
  assert.ok(game.winnerId, "simülasyon hamle sınırı içinde bitmeli");
  assert.ok(players.includes(game.winnerId));
});

test("el değiştir kartı seçilen oyuncuyla elleri takas eder", () => {
  const game = startGame(["p1", "p2"], {}, fixedRandom);
  game.hands.p1 = [
    { id: "swap-test", color: "wild", value: "swap" },
    { id: "mine", color: "red", value: "3" }
  ];
  game.hands.p2 = [
    { id: "theirs-1", color: "blue", value: "4" },
    { id: "theirs-2", color: "green", value: "8" }
  ];
  const next = playCard(game, "p1", "swap-test", "yellow", {}, 1000, "p2");
  assert.deepEqual(next.hands.p1.map((card) => card.id), ["theirs-1", "theirs-2"]);
  assert.deepEqual(next.hands.p2.map((card) => card.id), ["mine"]);
});

test("FLIP kartı elleri döndürür ve yönü değiştirir", () => {
  const game = startGame(["p1", "p2", "p3"], { gameMode: "flipDance" }, fixedRandom);
  game.hands.p1 = [{ id: "flip-test", color: "wild", value: "flip" }, { id: "a", color: "red", value: "1" }];
  game.hands.p2 = [{ id: "b", color: "blue", value: "2" }];
  game.hands.p3 = [{ id: "c", color: "green", value: "3" }];
  const next = playCard(game, "p1", "flip-test", "red", { gameMode: "flipDance" }, 1000);
  assert.equal(next.direction, -1);
  assert.deepEqual(next.hands.p2.map((card) => card.id), ["a"]);
  assert.deepEqual(next.hands.p3.map((card) => card.id), ["b"]);
  assert.deepEqual(next.hands.p1.map((card) => card.id), ["c"]);
});

test("sayı kombosu sırayı oyuncuda tutar ve elle bitirilebilir", () => {
  const settings = { combos: true };
  const game = startGame(["p1", "p2"], settings, fixedRandom);
  game.hands.p1 = [
    { id: "five-a", color: "red", value: "5" },
    { id: "five-b", color: "blue", value: "5" },
    { id: "stay", color: "green", value: "7" }
  ];
  game.discard.push({ id: "combo-top", color: "red", value: "9" });
  game.currentColor = "red";
  const combo = playCard(game, "p1", "five-a", null, settings, 1000);
  assert.equal(activePlayerId(combo), "p1");
  assert.equal(combo.comboValue, "5");
  assert.equal(canPlayCard(combo.hands.p1.find((card) => card.id === "five-b"), combo, settings), true);
  const ended = finishDeferredTurn(combo, "p1", settings, 2000);
  assert.equal(activePlayerId(ended), "p2");
  assert.equal(ended.comboValue, null);
});

test("çekilen uygun kart ayar açıksa aynı turda oynanabilir", () => {
  const settings = { playAfterDraw: true };
  const game = startGame(["p1", "p2"], settings, fixedRandom);
  game.discard.push({ id: "draw-top", color: "red", value: "9" });
  game.currentColor = "red";
  game.deck.push({ id: "draw-playable", color: "red", value: "3" });
  const drawn = drawCards(game, "p1", settings, 1000, fixedRandom);
  assert.equal(activePlayerId(drawn), "p1");
  assert.equal(drawn.drawnCardId, "draw-playable");
  const passed = finishDeferredTurn(drawn, "p1", settings, 2000);
  assert.equal(activePlayerId(passed), "p2");
});

test("ölümcül modda +10 çektirir, +100 karşılanmazsa eli bitirir", () => {
  const settings = { gameMode: "death", stacking: true };
  const tenGame = startGame(["p1", "p2"], settings, fixedRandom);
  tenGame.hands.p1.unshift({ id: "ten", color: "wild", value: "draw10" });
  const tenPlayed = playCard(tenGame, "p1", "ten", "blue", settings, 1000);
  const before = tenPlayed.hands.p2.length;
  const tenTaken = drawCards(tenPlayed, "p2", settings, 2000, fixedRandom);
  assert.equal(tenTaken.hands.p2.length, before + 10);

  const deathGame = startGame(["p1", "p2"], settings, fixedRandom);
  deathGame.hands.p1.unshift({ id: "hundred", color: "wild", value: "draw100" });
  const armed = playCard(deathGame, "p1", "hundred", "red", settings, 1000);
  const dead = drawCards(armed, "p2", settings, 2000, fixedRandom);
  assert.equal(dead.winnerId, "p1");
  assert.equal(dead.lastAction.type, "death");
});

test("Firebase boş UNO alanlarını kaldırsa bile ilk hamle çalışır", () => {
  const game = startGame(["p1", "p2"], {}, fixedRandom);
  delete game.unoArmed;
  delete game.unoVulnerable;
  const playable = game.hands.p1.find((card) => canPlayCard(card, game, {}));
  if (playable) {
    const color = playable.color === "wild" ? "blue" : null;
    assert.doesNotThrow(() => playCard(game, "p1", playable.id, color, {}, 1000));
  } else {
    assert.doesNotThrow(() => drawCards(game, "p1", {}, 1000, fixedRandom));
  }
});
