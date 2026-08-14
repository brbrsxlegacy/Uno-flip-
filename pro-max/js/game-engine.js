export const COLORS = ["red", "blue", "green", "yellow"];
export const WILD_COLOR = "wild";
export const ACTIONS = ["skip", "reverse", "draw2"];
export const GAME_MODES = ["classic", "death", "flipDance", "chaos", "turbo"];
const DRAW_CARDS = ["draw2", "wild4", "draw10", "draw100"];

export const DEFAULT_SETTINGS = Object.freeze({
  startingCards: 7,
  stacking: true,
  drawMode: "single",
  turnTimer: 45,
  roundsToWin: 3,
  unoPenalty: 2,
  tableTheme: "neon",
  gameMode: "classic",
  combos: true,
  playAfterDraw: true
});

export const CARD_LABELS = Object.freeze({
  skip: "ATLA",
  reverse: "TERS",
  draw2: "+2",
  wild: "RENK",
  wild4: "+4",
  swap: "EL DEĞİŞTİR",
  flip: "FLIP",
  draw10: "+10",
  draw100: "+100"
});

const clone = (value) => JSON.parse(JSON.stringify(value));

function hydrateGame(game) {
  game.hands = game.hands || {};
  game.deck = game.deck || [];
  game.discard = game.discard || [];
  game.unoArmed = game.unoArmed || {};
  game.comboValue = game.comboValue || null;
  game.drawnCardId = game.drawnCardId || null;
  game.pendingSourceId = game.pendingSourceId || null;
  game.deckSize = Number(game.deckSize) || [
    ...game.deck,
    ...game.discard,
    ...Object.values(game.hands).flat()
  ].length;
  return game;
}

export function normalizeSettings(settings = {}) {
  const next = { ...DEFAULT_SETTINGS, ...settings };
  next.startingCards = [5, 7, 10].includes(Number(next.startingCards))
    ? Number(next.startingCards)
    : DEFAULT_SETTINGS.startingCards;
  next.stacking = Boolean(next.stacking);
  next.drawMode = ["single", "untilPlayable"].includes(next.drawMode)
    ? next.drawMode
    : DEFAULT_SETTINGS.drawMode;
  next.turnTimer = [0, 20, 30, 45, 60].includes(Number(next.turnTimer))
    ? Number(next.turnTimer)
    : DEFAULT_SETTINGS.turnTimer;
  next.roundsToWin = [1, 3, 5].includes(Number(next.roundsToWin))
    ? Number(next.roundsToWin)
    : DEFAULT_SETTINGS.roundsToWin;
  next.unoPenalty = [2, 4].includes(Number(next.unoPenalty))
    ? Number(next.unoPenalty)
    : DEFAULT_SETTINGS.unoPenalty;
  next.tableTheme = ["neon", "ice", "sunset"].includes(next.tableTheme)
    ? next.tableTheme
    : DEFAULT_SETTINGS.tableTheme;
  next.gameMode = GAME_MODES.includes(next.gameMode) ? next.gameMode : DEFAULT_SETTINGS.gameMode;
  next.combos = Boolean(next.combos);
  next.playAfterDraw = Boolean(next.playAfterDraw);
  return next;
}

export function createDeck(settings = {}) {
  const normalized = normalizeSettings(settings);
  const cards = [];
  let id = 0;
  const add = (color, value, copies = 1) => {
    for (let copy = 0; copy < copies; copy += 1) {
      cards.push({ id: `c${id++}`, color, value });
    }
  };

  COLORS.forEach((color) => {
    add(color, "0");
    for (let number = 1; number <= 9; number += 1) add(color, String(number), 2);
    ACTIONS.forEach((action) => add(color, action, 2));
  });
  add(WILD_COLOR, "wild", 4);
  add(WILD_COLOR, "wild4", 4);
  add(WILD_COLOR, "swap", 4);
  if (["death", "chaos"].includes(normalized.gameMode)) {
    add(WILD_COLOR, "draw10", 4);
    add(WILD_COLOR, "draw100", 1);
  }
  if (["flipDance", "chaos"].includes(normalized.gameMode)) add(WILD_COLOR, "flip", 4);
  return cards;
}

export function shuffle(cards, random = Math.random) {
  const next = cards.slice();
  for (let index = next.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(random() * (index + 1));
    [next[index], next[swapIndex]] = [next[swapIndex], next[index]];
  }
  return next;
}

export function activePlayerId(game) {
  return game.playerOrder[game.turnIndex] || null;
}

export function nextIndex(game, steps = 1) {
  const count = game.playerOrder.length;
  if (!count) return 0;
  return ((game.turnIndex + game.direction * steps) % count + count) % count;
}

export function setTurnDeadline(game, settings, now = Date.now()) {
  const seconds = normalizeSettings(settings).turnTimer;
  game.turnStartedAt = now;
  game.turnDeadline = seconds > 0 ? now + seconds * 1000 : 0;
  return game;
}

export function startGame(playerOrder, settings = {}, random = Math.random, now = Date.now()) {
  if (!Array.isArray(playerOrder) || playerOrder.length < 2 || playerOrder.length > 4) {
    throw new Error("Oyun 2 ile 4 oyuncu arasında başlatılabilir.");
  }

  const normalized = normalizeSettings(settings);
  const deck = shuffle(createDeck(normalized), random);
  const deckSize = deck.length;
  const hands = Object.fromEntries(playerOrder.map((id) => [id, []]));

  for (let round = 0; round < normalized.startingCards; round += 1) {
    playerOrder.forEach((playerId) => {
      hands[playerId].push(deck.pop());
    });
  }

  let starterIndex = deck.findLastIndex((card) => /^\d$/.test(card.value));
  if (starterIndex < 0) starterIndex = deck.length - 1;
  const [starter] = deck.splice(starterIndex, 1);

  const game = {
    version: 1,
    playerOrder: playerOrder.slice(),
    hands,
    deck,
    discard: [starter],
    currentColor: starter.color,
    turnIndex: 0,
    direction: 1,
    pendingDraw: 0,
    pendingSourceId: null,
    comboValue: null,
    drawnCardId: null,
    deckSize,
    turnNumber: 1,
    roundNumber: 1,
    winnerId: null,
    roundScored: false,
    unoArmed: {},
    unoVulnerable: null,
    lastAction: {
      type: "start",
      playerId: playerOrder[0],
      text: "Oyun başladı"
    }
  };
  return setTurnDeadline(game, normalized, now);
}

export function topCard(game) {
  return game.discard[game.discard.length - 1] || null;
}

export function canStack(card, game) {
  if (!game.pendingDraw) return false;
  const top = topCard(game);
  if (!top) return false;
  return DRAW_CARDS.includes(top.value) && card.value === top.value;
}

export function canPlayCard(card, game, settings = {}) {
  if (!card || !game || game.winnerId) return false;
  const normalized = normalizeSettings(settings);
  if (game.drawnCardId && card.id !== game.drawnCardId) return false;
  if (game.comboValue) return /^\d$/.test(card.value) && card.value === game.comboValue;
  if (game.pendingDraw > 0) {
    return normalized.stacking && canStack(card, game);
  }
  const top = topCard(game);
  return (
    card.color === WILD_COLOR ||
    card.color === game.currentColor ||
    (top && card.value === top.value)
  );
}

export function playableCards(game, playerId, settings = {}) {
  return (game.hands[playerId] || []).filter((card) => canPlayCard(card, game, settings));
}

function refillDeck(game, random = Math.random) {
  if (game.deck.length > 0 || game.discard.length <= 1) return;
  const top = game.discard.pop();
  game.deck = shuffle(game.discard, random);
  game.discard = [top];
}

function drawOne(game, playerId, random = Math.random) {
  refillDeck(game, random);
  const card = game.deck.pop();
  if (card) game.hands[playerId].push(card);
  return card || null;
}

function clearExpiredUno(game, now) {
  if (game.unoVulnerable && game.unoVulnerable.expiresAt <= now) {
    game.unoVulnerable = null;
  }
}

function finishTurn(game, settings, now, steps = 1) {
  game.turnIndex = nextIndex(game, steps);
  game.turnNumber += 1;
  setTurnDeadline(game, settings, now);
}

export function armUno(sourceGame, playerId) {
  const game = hydrateGame(clone(sourceGame));
  if (activePlayerId(game) !== playerId) throw new Error("Sıra sende değil.");
  if ((game.hands[playerId] || []).length !== 2) {
    throw new Error("UNO demek için elinde iki kart olmalı.");
  }
  game.unoArmed[playerId] = true;
  game.lastAction = { type: "uno", playerId, text: "UNO!" };
  return game;
}

function rotateHands(game) {
  const order = game.playerOrder;
  const before = Object.fromEntries(order.map((id) => [id, game.hands[id] || []]));
  order.forEach((id, index) => {
    const receiver = order[((index + game.direction) % order.length + order.length) % order.length];
    game.hands[receiver] = before[id];
  });
}

export function playCard(sourceGame, playerId, cardId, chosenColor, settings = {}, now = Date.now(), targetPlayerId = null) {
  const normalized = normalizeSettings(settings);
  const game = hydrateGame(clone(sourceGame));
  clearExpiredUno(game, now);
  if (game.winnerId) throw new Error("Bu el tamamlandı.");
  if (activePlayerId(game) !== playerId) throw new Error("Sıra sende değil.");

  const hand = game.hands[playerId] || [];
  const cardIndex = hand.findIndex((card) => card.id === cardId);
  if (cardIndex < 0) throw new Error("Kart elinde bulunamadı.");
  const card = hand[cardIndex];
  if (!canPlayCard(card, game, normalized)) throw new Error("Bu kart şu anda oynanamaz.");
  if (card.color === WILD_COLOR && !COLORS.includes(chosenColor)) {
    throw new Error("Bir renk seçmelisin.");
  }
  if (card.value === "swap") {
    if (!targetPlayerId || targetPlayerId === playerId || !game.playerOrder.includes(targetPlayerId)) {
      throw new Error("Elini değiştireceğin oyuncuyu seçmelisin.");
    }
    if (hand.length < 2) throw new Error("El değiştir kartı son kart olarak oynanamaz.");
  }

  hand.splice(cardIndex, 1);
  game.drawnCardId = null;
  game.comboValue = null;
  game.discard.push(card);
  game.currentColor = card.color === WILD_COLOR ? chosenColor : card.color;

  if (card.value === "swap") {
    const ownHand = game.hands[playerId];
    game.hands[playerId] = game.hands[targetPlayerId] || [];
    game.hands[targetPlayerId] = ownHand;
    game.unoArmed = {};
    game.unoVulnerable = null;
  }
  if (card.value === "flip") {
    rotateHands(game);
    game.direction *= -1;
    game.unoArmed = {};
    game.unoVulnerable = null;
  }

  const currentHand = game.hands[playerId] || [];

  if (currentHand.length === 1) {
    if (game.unoArmed[playerId]) {
      game.unoVulnerable = null;
    } else {
      game.unoVulnerable = { playerId, expiresAt: now + 5000 };
    }
  } else if (game.unoVulnerable?.playerId === playerId) {
    game.unoVulnerable = null;
  }
  delete game.unoArmed[playerId];

  const label = CARD_LABELS[card.value] || card.value;
  game.lastAction = { type: "play", playerId, card, text: `${label} oynadı` };

  if (currentHand.length === 0) {
    game.winnerId = playerId;
    game.turnDeadline = 0;
    game.lastAction = { type: "win", playerId, card, text: "Eli kazandı!" };
    return game;
  }

  let steps = 1;
  if (card.value === "skip") steps = 2;
  if (card.value === "reverse") {
    game.direction *= -1;
    steps = game.playerOrder.length === 2 ? 2 : 1;
  }
  if (card.value === "draw2") game.pendingDraw += 2;
  if (card.value === "wild4") game.pendingDraw += 4;
  if (card.value === "draw10") game.pendingDraw += 10;
  if (card.value === "draw100") game.pendingDraw += 100;
  if (DRAW_CARDS.includes(card.value)) game.pendingSourceId = playerId;

  if (normalized.combos && /^\d$/.test(card.value) && currentHand.some((item) => item.value === card.value)) {
    game.comboValue = card.value;
    game.lastAction = { type: "combo", playerId, card, text: `${label} kombosu başladı` };
    setTurnDeadline(game, normalized, now);
    return game;
  }

  finishTurn(game, normalized, now, steps);
  return game;
}

export function finishDeferredTurn(sourceGame, playerId, settings = {}, now = Date.now()) {
  const normalized = normalizeSettings(settings);
  const game = hydrateGame(clone(sourceGame));
  if (game.winnerId) throw new Error("Bu el tamamlandı.");
  if (activePlayerId(game) !== playerId) throw new Error("Sıra sende değil.");
  if (!game.comboValue && !game.drawnCardId) throw new Error("Bitirilecek bir hamle yok.");
  const wasCombo = Boolean(game.comboValue);
  game.comboValue = null;
  game.drawnCardId = null;
  game.lastAction = {
    type: wasCombo ? "comboEnd" : "pass",
    playerId,
    text: wasCombo ? "Komboyu bitirdi" : "Çektiği kartı pas geçti"
  };
  finishTurn(game, normalized, now, 1);
  return game;
}

export function drawCards(sourceGame, playerId, settings = {}, now = Date.now(), random = Math.random) {
  const normalized = normalizeSettings(settings);
  const game = hydrateGame(clone(sourceGame));
  clearExpiredUno(game, now);
  if (game.winnerId) throw new Error("Bu el tamamlandı.");
  if (activePlayerId(game) !== playerId) throw new Error("Sıra sende değil.");

  const drawn = [];
  const acceptedPenalty = game.pendingDraw > 0;
  if (game.pendingDraw > 0) {
    const total = game.pendingDraw;
    if (total >= 100 && ["death", "chaos"].includes(normalized.gameMode)) {
      const winnerId = game.pendingSourceId || game.playerOrder[nextIndex(game, -1)];
      game.pendingDraw = 0;
      game.pendingSourceId = null;
      game.winnerId = winnerId;
      game.turnDeadline = 0;
      game.lastAction = { type: "death", playerId: winnerId, targetId: playerId, count: 100, text: "Ölümcül +100!" };
      return game;
    }
    for (let index = 0; index < total; index += 1) {
      const card = drawOne(game, playerId, random);
      if (card) drawn.push(card);
    }
    game.pendingDraw = 0;
    game.pendingSourceId = null;
  } else if (normalized.drawMode === "untilPlayable") {
    const safetyLimit = 40;
    for (let index = 0; index < safetyLimit; index += 1) {
      const card = drawOne(game, playerId, random);
      if (!card) break;
      drawn.push(card);
      if (canPlayCard(card, game, normalized)) break;
    }
  } else {
    const card = drawOne(game, playerId, random);
    if (card) drawn.push(card);
  }

  delete game.unoArmed[playerId];
  game.lastAction = {
    type: "draw",
    playerId,
    count: drawn.length,
    text: `${drawn.length} kart çekti`
  };
  const lastDrawn = drawn[drawn.length - 1];
  if (!acceptedPenalty && normalized.playAfterDraw && lastDrawn && canPlayCard(lastDrawn, game, normalized)) {
    game.drawnCardId = lastDrawn.id;
    game.lastAction = {
      type: "drawPlayable",
      playerId,
      count: drawn.length,
      card: lastDrawn,
      text: "Çektiği kartı oynayabilir"
    };
    setTurnDeadline(game, normalized, now);
  } else {
    finishTurn(game, normalized, now, 1);
  }
  return game;
}

export function catchUno(sourceGame, catcherId, settings = {}, now = Date.now(), random = Math.random) {
  const normalized = normalizeSettings(settings);
  const game = hydrateGame(clone(sourceGame));
  const vulnerable = game.unoVulnerable;
  if (!vulnerable || vulnerable.expiresAt <= now) throw new Error("Yakalanacak oyuncu yok.");
  if (vulnerable.playerId === catcherId) throw new Error("Kendini yakalayamazsın.");
  if (!game.playerOrder.includes(catcherId)) throw new Error("Bu odada değilsin.");

  for (let index = 0; index < normalized.unoPenalty; index += 1) {
    drawOne(game, vulnerable.playerId, random);
  }
  game.unoVulnerable = null;
  game.lastAction = {
    type: "catch",
    playerId: catcherId,
    targetId: vulnerable.playerId,
    count: normalized.unoPenalty,
    text: `UNO kaçıranı yakaladı (+${normalized.unoPenalty})`
  };
  return game;
}

export function timeoutTurn(sourceGame, settings = {}, now = Date.now(), random = Math.random) {
  const normalized = normalizeSettings(settings);
  const game = hydrateGame(clone(sourceGame));
  if (!game.turnDeadline || now < game.turnDeadline || game.winnerId) {
    throw new Error("Süre henüz dolmadı.");
  }
  const playerId = activePlayerId(game);
  if (game.comboValue || game.drawnCardId) {
    game.comboValue = null;
    game.drawnCardId = null;
    game.lastAction = { type: "timeout", playerId, count: 0, text: "Süresi doldu" };
    finishTurn(game, normalized, now, 1);
    return game;
  }
  if (game.pendingDraw >= 100 && ["death", "chaos"].includes(normalized.gameMode)) {
    const winnerId = game.pendingSourceId || game.playerOrder[nextIndex(game, -1)];
    game.pendingDraw = 0;
    game.pendingSourceId = null;
    game.winnerId = winnerId;
    game.turnDeadline = 0;
    game.lastAction = { type: "death", playerId: winnerId, targetId: playerId, count: 100, text: "Ölümcül +100!" };
    return game;
  }
  const drawn = [];
  const count = game.pendingDraw || 1;
  for (let index = 0; index < count; index += 1) {
    const card = drawOne(game, playerId, random);
    if (card) drawn.push(card);
  }
  game.pendingDraw = 0;
  game.pendingSourceId = null;
  delete game.unoArmed[playerId];
  game.lastAction = {
    type: "timeout",
    playerId,
    count: drawn.length,
    text: `Süresi doldu (+${drawn.length})`
  };
  finishTurn(game, normalized, now, 1);
  return game;
}

export function createNextRound(sourceGame, settings = {}, random = Math.random, now = Date.now()) {
  const next = startGame(sourceGame.playerOrder, settings, random, now);
  next.roundNumber = (sourceGame.roundNumber || 1) + 1;
  return next;
}

export function cardPoints(card) {
  if (/^\d$/.test(card.value)) return Number(card.value);
  if (["skip", "reverse", "draw2"].includes(card.value)) return 20;
  if (card.value === "draw10") return 100;
  if (card.value === "draw100") return 500;
  return 50;
}

export function handPoints(hand = []) {
  return hand.reduce((total, card) => total + cardPoints(card), 0);
}

export function assertGameIntegrity(game) {
  const allCards = [
    ...(game.deck || []),
    ...(game.discard || []),
    ...Object.values(game.hands || {}).flat()
  ];
  const ids = new Set(allCards.map((card) => card.id));
  if (ids.size !== allCards.length) throw new Error("Kart kimlikleri tekrar ediyor.");
  const expected = Number(game.deckSize) || 108;
  if (allCards.length !== expected) throw new Error(`Kart sayısı ${expected} olmalı, bulunan: ${allCards.length}`);
  if (!game.playerOrder.includes(activePlayerId(game))) throw new Error("Aktif oyuncu geçersiz.");
  return true;
}
