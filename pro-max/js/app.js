import { initializeApp } from "https://www.gstatic.com/firebasejs/12.17.1/firebase-app.js";
import {
  getAuth,
  signInAnonymously
} from "https://www.gstatic.com/firebasejs/12.17.1/firebase-auth.js";
import {
  getDatabase,
  ref,
  get,
  set,
  update,
  onValue,
  onDisconnect,
  runTransaction
} from "https://www.gstatic.com/firebasejs/12.17.1/firebase-database.js";
import {
  DEFAULT_SETTINGS,
  CARD_LABELS,
  normalizeSettings,
  startGame,
  createNextRound,
  activePlayerId,
  canPlayCard,
  playCard,
  drawCards,
  finishDeferredTurn,
  armUno,
  catchUno,
  timeoutTurn,
  topCard
} from "./game-engine.js?v=3";

const firebaseConfig = {
  apiKey: "AIzaSyABqkhpL1SMRzRJ9GQLjjZE2IryqpAvMPw",
  authDomain: "pixelroom-ae218.firebaseapp.com",
  databaseURL: "https://pixelroom-ae218-default-rtdb.europe-west1.firebasedatabase.app",
  projectId: "pixelroom-ae218",
  storageBucket: "pixelroom-ae218.firebasestorage.app",
  messagingSenderId: "720297722320",
  appId: "1:720297722320:web:c815edae99d1efa7ff39d5",
  measurementId: "G-HD8901B19M"
};

const firebaseApp = initializeApp(firebaseConfig);
const auth = getAuth(firebaseApp);
const database = getDatabase(firebaseApp);

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const AVATARS = ["🦊", "🐼", "👾", "🔥", "🥷", "🤖", "🐲", "⚡"];
const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const STORAGE_KEYS = {
  playerId: "upm_player_id_v1",
  playerName: "upm_player_name_v1",
  avatar: "upm_avatar_v1",
  lastRoom: "upm_last_room_v1",
  settings: "upm_room_settings_v1",
  preferences: "upm_preferences_v1"
};

function makeId() {
  if (globalThis.crypto?.randomUUID) return `p_${crypto.randomUUID().replaceAll("-", "")}`;
  return `p_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
}

function readJson(key, fallback) {
  try {
    const value = localStorage.getItem(key);
    return value ? JSON.parse(value) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Private browsing can disable storage. The current session still works.
  }
}

function safeText(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function cleanName(value) {
  return String(value ?? "")
    .replace(/[<>\u0000-\u001f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 16);
}

function normalizeCode(value) {
  return String(value ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6);
}

function normalizeOrder(value) {
  if (Array.isArray(value)) return value.filter(Boolean);
  if (!value || typeof value !== "object") return [];
  return Object.keys(value)
    .sort((a, b) => Number(a) - Number(b))
    .map((key) => value[key])
    .filter(Boolean);
}

function createCode() {
  let code = "";
  const bytes = new Uint8Array(6);
  if (globalThis.crypto?.getRandomValues) crypto.getRandomValues(bytes);
  else bytes.forEach((_, index) => { bytes[index] = Math.floor(Math.random() * 255); });
  for (const byte of bytes) code += CODE_CHARS[byte % CODE_CHARS.length];
  return code;
}

const storedPlayerId = localStorage.getItem(STORAGE_KEYS.playerId);
const playerId = storedPlayerId || makeId();
try { localStorage.setItem(STORAGE_KEYS.playerId, playerId); } catch { /* noop */ }

const state = {
  playerId,
  roomCode: null,
  roomRef: null,
  room: null,
  unsubscribeRoom: null,
  connected: false,
  presenceRoom: null,
  heartbeat: null,
  rulesMode: "create",
  pendingWildCardId: null,
  pendingWildTargetId: null,
  actionBusy: false,
  timeoutAttemptKey: null,
  lastActionKey: null,
  lastReactionKeys: new Set(),
  lastResultKey: null,
  selectedAvatar: AVATARS.includes(localStorage.getItem(STORAGE_KEYS.avatar))
    ? localStorage.getItem(STORAGE_KEYS.avatar)
    : AVATARS[0],
  roomSettings: normalizeSettings(readJson(STORAGE_KEYS.settings, DEFAULT_SETTINGS)),
  preferences: {
    sound: true,
    haptics: true,
    reducedMotion: false,
    ...readJson(STORAGE_KEYS.preferences, {})
  }
};

let identityPromise = null;

async function ensureIdentity() {
  if (!identityPromise) {
    identityPromise = (async () => {
      try {
        const credential = auth.currentUser ? { user: auth.currentUser } : await signInAnonymously(auth);
        if (credential.user?.uid) {
          state.playerId = credential.user.uid;
          try { localStorage.setItem(STORAGE_KEYS.playerId, credential.user.uid); } catch { /* noop */ }
          return credential.user;
        }
      } catch (error) {
        console.warn("Anonymous Firebase Auth unavailable; guest identity fallback is active.", error?.code || error);
      }
      return null;
    })();
  }
  return identityPromise;
}

class SoundEngine {
  constructor() {
    this.context = null;
  }

  unlock() {
    if (!state.preferences.sound) return;
    if (!this.context) {
      const AudioContext = window.AudioContext || window.webkitAudioContext;
      if (AudioContext) this.context = new AudioContext();
    }
    if (this.context?.state === "suspended") this.context.resume().catch(() => {});
  }

  tone(frequency, duration = 0.08, type = "sine", volume = 0.045, delay = 0) {
    if (!state.preferences.sound) return;
    this.unlock();
    if (!this.context) return;
    const start = this.context.currentTime + delay;
    const oscillator = this.context.createOscillator();
    const gain = this.context.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(frequency, start);
    gain.gain.setValueAtTime(volume, start);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    oscillator.connect(gain).connect(this.context.destination);
    oscillator.start(start);
    oscillator.stop(start + duration);
  }

  play(name) {
    if (name === "card") {
      this.tone(420, 0.055, "triangle", 0.035);
      this.tone(620, 0.07, "triangle", 0.025, 0.045);
    } else if (name === "draw") {
      this.tone(260, 0.1, "sine", 0.04);
    } else if (name === "uno") {
      this.tone(520, 0.12, "square", 0.04);
      this.tone(760, 0.16, "square", 0.035, 0.11);
    } else if (name === "win") {
      [440, 554, 659, 880].forEach((frequency, index) => this.tone(frequency, 0.22, "triangle", 0.04, index * 0.1));
    } else if (name === "error") {
      this.tone(150, 0.12, "sawtooth", 0.025);
    } else if (name === "turn") {
      this.tone(720, 0.06, "sine", 0.03);
    }
  }
}

const sounds = new SoundEngine();

function haptic(pattern = 15) {
  if (state.preferences.haptics && navigator.vibrate) navigator.vibrate(pattern);
}

function showToast(title, message = "", type = "success") {
  const toast = document.createElement("div");
  toast.className = `toast ${type === "error" ? "is-error" : ""}`;
  toast.innerHTML = `<span>${type === "error" ? "!" : "✓"}</span><div><b>${safeText(title)}</b>${message ? `<small>${safeText(message)}</small>` : ""}</div>`;
  $("#toastStack").append(toast);
  window.setTimeout(() => {
    toast.classList.add("is-leaving");
    window.setTimeout(() => toast.remove(), 260);
  }, 3300);
}

function friendlyError(error) {
  const raw = String(error?.message || error || "Bilinmeyen hata");
  if (/permission_denied|permission denied/i.test(raw)) {
    return "Firebase bu işlemi reddetti. Realtime Database kurallarının yayınlandığından emin ol.";
  }
  if (/network|offline|failed to fetch/i.test(raw)) return "İnternet bağlantısını kontrol edip tekrar dene.";
  return raw.replace(/^Firebase:\s*/i, "");
}

function reportError(error, title = "İşlem olmadı") {
  console.error(error);
  sounds.play("error");
  haptic([30, 40, 30]);
  showToast(title, friendlyError(error), "error");
}

function setLoading(active, text = "Oda hazırlanıyor…") {
  $("#loadingText").textContent = text;
  $("#loadingOverlay").hidden = !active;
}

function showScreen(name) {
  const map = { home: "homeScreen", lobby: "lobbyScreen", game: "gameScreen" };
  $$(".screen").forEach((screen) => screen.classList.toggle("is-active", screen.id === map[name]));
  document.body.classList.toggle("game-active", name === "game");
  if (name !== "game") $("#resultOverlay").hidden = true;
  window.scrollTo({ top: 0, behavior: state.preferences.reducedMotion ? "auto" : "smooth" });
}

function dialogById(id) {
  return document.getElementById(id);
}

function openDialog(id) {
  const dialog = dialogById(id);
  if (!dialog) return;
  $$("dialog[open]").forEach((item) => {
    if (item !== dialog) item.close();
  });
  $("#modalBackdrop").hidden = false;
  if (!dialog.open) dialog.showModal();
}

function closeDialogs() {
  $$("dialog[open]").forEach((dialog) => dialog.close());
  $("#modalBackdrop").hidden = true;
}

function getProfile() {
  const name = cleanName($("#playerName").value);
  if (name.length < 2) {
    $("#playerName").focus();
    throw new Error("Oyuncu adı en az 2 karakter olmalı.");
  }
  localStorage.setItem(STORAGE_KEYS.playerName, name);
  localStorage.setItem(STORAGE_KEYS.avatar, state.selectedAvatar);
  return { name, avatar: state.selectedAvatar };
}

function fillRuleForm(settings = state.roomSettings) {
  const normalized = normalizeSettings(settings);
  $$('[name="settingGameMode"]').forEach((input) => {
    input.checked = input.value === normalized.gameMode;
  });
  $("#settingStartingCards").value = String(normalized.startingCards);
  $("#settingTurnTimer").value = String(normalized.turnTimer);
  $("#settingRounds").value = String(normalized.roundsToWin);
  $("#settingUnoPenalty").value = String(normalized.unoPenalty);
  $("#settingDrawMode").value = normalized.drawMode;
  $("#settingTheme").value = normalized.tableTheme;
  $("#settingStacking").checked = normalized.stacking;
  $("#settingCombos").checked = normalized.combos;
  $("#settingPlayAfterDraw").checked = normalized.playAfterDraw;
  const modeHints = {
    classic: "Dengeli deste, el değiştirme kartı ve tüm ev kuralları.",
    death: "+10 kartları ve karşılanmazsa eli bitiren ölümcül +100.",
    flipDance: "FLIP kartı elleri döndürür, oyun yönünü tersine çevirir.",
    chaos: "FLIP, +10, +100 ve el değiştirme aynı destede.",
    turbo: "5 kart, 20 saniye ve tek galibiyetlik hızlı kapışma."
  };
  $("#modeHint").textContent = modeHints[normalized.gameMode];
}

function readRuleForm() {
  return normalizeSettings({
    gameMode: $('[name="settingGameMode"]:checked')?.value || "classic",
    startingCards: Number($("#settingStartingCards").value),
    turnTimer: Number($("#settingTurnTimer").value),
    roundsToWin: Number($("#settingRounds").value),
    unoPenalty: Number($("#settingUnoPenalty").value),
    drawMode: $("#settingDrawMode").value,
    tableTheme: $("#settingTheme").value,
    stacking: $("#settingStacking").checked,
    combos: $("#settingCombos").checked,
    playAfterDraw: $("#settingPlayAfterDraw").checked
  });
}

function updateConnectionPill(connected) {
  const pill = $("#connectionPill");
  pill.classList.toggle("is-online", connected);
  pill.classList.toggle("is-offline", !connected);
  pill.classList.remove("is-connecting");
  $("b", pill).textContent = connected ? "Canlı bağlantı" : "Bağlantı yok";
}

function updateUrl(code = null) {
  const url = new URL(location.href);
  if (code) url.searchParams.set("room", code);
  else url.searchParams.delete("room");
  history.replaceState({}, "", url);
}

function updateResumeCard() {
  const code = normalizeCode(localStorage.getItem(STORAGE_KEYS.lastRoom));
  const card = $("#resumeCard");
  card.classList.toggle("is-hidden", code.length !== 6 || Boolean(state.roomCode));
  if (code.length === 6) $("#resumeText").textContent = `${code} odasına geri dön`;
}

function applyTheme(theme, gameMode = "classic") {
  document.body.classList.toggle("theme-ice", theme === "ice");
  document.body.classList.toggle("theme-sunset", theme === "sunset");
  ["death", "flipDance", "chaos", "turbo"].forEach((mode) => {
    document.body.classList.toggle(`mode-${mode}`, gameMode === mode);
  });
}

function playerName(room, id) {
  return room?.players?.[id]?.name || "Oyuncu";
}

function roomPlayerCount(room) {
  return normalizeOrder(room?.playerOrder).filter((id) => room?.players?.[id]).length;
}

function currentPlayer(room = state.room) {
  const id = room?.game ? activePlayerId(room.game) : null;
  return id ? room.players?.[id] : null;
}

async function setupPresence(code) {
  if (state.presenceRoom === code) return;
  state.presenceRoom = code;
  const presenceRef = ref(database, `rooms/${code}/players/${state.playerId}`);
  try {
    await update(presenceRef, { connected: true, lastSeen: Date.now() });
    await onDisconnect(presenceRef).update({ connected: false, lastSeen: Date.now() });
  } catch (error) {
    console.warn("Presence setup failed", error);
  }
  clearInterval(state.heartbeat);
  state.heartbeat = window.setInterval(() => {
    if (state.connected && state.roomCode === code) {
      update(presenceRef, { connected: true, lastSeen: Date.now() }).catch(() => {});
    }
  }, 20000);
}

function stopRoomSubscription() {
  if (state.unsubscribeRoom) state.unsubscribeRoom();
  state.unsubscribeRoom = null;
  clearInterval(state.heartbeat);
  state.heartbeat = null;
  state.presenceRoom = null;
  state.roomRef = null;
  state.room = null;
  state.roomCode = null;
  state.timeoutAttemptKey = null;
  state.lastResultKey = null;
}

function subscribeToRoom(code) {
  stopRoomSubscription();
  state.roomCode = code;
  state.roomRef = ref(database, `rooms/${code}`);
  localStorage.setItem(STORAGE_KEYS.lastRoom, code);
  updateUrl(code);
  setupPresence(code);

  state.unsubscribeRoom = onValue(
    state.roomRef,
    (snapshot) => {
      if (!snapshot.exists()) {
        showToast("Oda kapandı", "Oda artık bulunamıyor.", "error");
        localStorage.removeItem(STORAGE_KEYS.lastRoom);
        stopRoomSubscription();
        updateUrl();
        showScreen("home");
        updateResumeCard();
        return;
      }
      const room = snapshot.val();
      room.playerOrder = normalizeOrder(room.playerOrder);
      if (!room.players?.[state.playerId]) {
        showToast("Oda erişimi bitti", "Bu oyuncu odada değil.", "error");
        localStorage.removeItem(STORAGE_KEYS.lastRoom);
        stopRoomSubscription();
        updateUrl();
        showScreen("home");
        updateResumeCard();
        return;
      }
      const previousTurn = state.room?.game ? activePlayerId(state.room.game) : null;
      state.room = room;
      applyTheme(room.settings?.tableTheme, room.settings?.gameMode);
      renderRoom();
      const nextTurn = room.game ? activePlayerId(room.game) : null;
      if (nextTurn === state.playerId && previousTurn !== state.playerId && room.status === "playing") {
        sounds.play("turn");
        haptic([20, 35, 20]);
      }
    },
    (error) => {
      reportError(error, "Odaya bağlanamadı");
      setLoading(false);
    }
  );
}

async function createRoom() {
  await ensureIdentity();
  const profile = getProfile();
  const settings = readRuleForm();
  state.roomSettings = settings;
  writeJson(STORAGE_KEYS.settings, settings);
  setLoading(true, "Oda kuruluyor…");
  try {
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const code = createCode();
      const roomRef = ref(database, `rooms/${code}`);
      const now = Date.now();
      const room = {
        code,
        version: 1,
        hostId: state.playerId,
        status: "lobby",
        createdAt: now,
        updatedAt: now,
        settings,
        playerOrder: [state.playerId],
        players: {
          [state.playerId]: {
            id: state.playerId,
            name: profile.name,
            avatar: profile.avatar,
            connected: true,
            joinedAt: now,
            lastSeen: now,
            wins: 0
          }
        }
      };
      const result = await runTransaction(roomRef, (current) => (current === null ? room : undefined), { applyLocally: false });
      if (result.committed) {
        closeDialogs();
        subscribeToRoom(code);
        showToast("Oda hazır", `${code} kodunu arkadaşlarına gönder.`);
        sounds.play("card");
        return;
      }
    }
    throw new Error("Boş oda kodu üretilemedi. Tekrar dene.");
  } finally {
    setLoading(false);
  }
}

async function joinRoom(codeValue) {
  await ensureIdentity();
  const profile = getProfile();
  const code = normalizeCode(codeValue);
  if (code.length !== 6) throw new Error("Oda kodu 6 karakter olmalı.");
  setLoading(true, "Odaya bağlanıyor…");
  let reason = "Oda bulunamadı.";
  try {
    const roomRef = ref(database, `rooms/${code}`);
    // Realtime Database transactions can invoke the updater with null before
    // remote data has reached the local cache. Warm the exact room first so a
    // valid invite is not mistaken for a missing room.
    const initialSnapshot = await get(roomRef);
    if (!initialSnapshot.exists()) throw new Error("Bu kodla bir oda bulunamadı.");
    const initialRoom = initialSnapshot.val();
    let seededFromServerRead = false;
    const result = await runTransaction(roomRef, (currentRoom) => {
      // The SDK intentionally invokes transaction updaters with the local
      // cache first. On a fresh device that value can be null even though the
      // server room exists. Seed only that first pass with the verified read;
      // Firebase will then retry against the authoritative server value.
      let room = currentRoom;
      if (!room && !seededFromServerRead) {
        seededFromServerRead = true;
        room = JSON.parse(JSON.stringify(initialRoom));
      }
      if (!room) {
        reason = "Bu kodla bir oda bulunamadı.";
        return undefined;
      }
      room.playerOrder = normalizeOrder(room.playerOrder);
      room.players = room.players || {};
      const existing = room.players[state.playerId];
      if (!existing && room.status !== "lobby") {
        reason = "Bu odada oyun başlamış. Yeni oyuncu alınmıyor.";
        return undefined;
      }
      if (!existing && room.playerOrder.filter((id) => room.players[id]).length >= 4) {
        reason = "Bu oda dolu. En fazla 4 oyuncu girebilir.";
        return undefined;
      }
      const now = Date.now();
      room.players[state.playerId] = {
        ...(existing || {}),
        id: state.playerId,
        name: profile.name,
        avatar: profile.avatar,
        connected: true,
        joinedAt: existing?.joinedAt || now,
        lastSeen: now,
        wins: existing?.wins || 0
      };
      if (!room.playerOrder.includes(state.playerId)) room.playerOrder.push(state.playerId);
      if (!room.hostId || !room.players[room.hostId]) room.hostId = state.playerId;
      room.updatedAt = now;
      return room;
    }, { applyLocally: false });
    if (!result.committed) throw new Error(reason);
    closeDialogs();
    subscribeToRoom(code);
    showToast("Masaya oturdun", `${code} odasına bağlandın.`);
    sounds.play("card");
  } finally {
    setLoading(false);
  }
}

async function mutateRoom(mutator) {
  if (!state.roomRef) throw new Error("Önce bir odaya girmelisin.");
  let reason = "İşlem başka bir oyuncunun hamlesiyle çakıştı.";
  const result = await runTransaction(state.roomRef, (room) => {
    if (!room) {
      reason = "Oda bulunamadı.";
      return undefined;
    }
    room.playerOrder = normalizeOrder(room.playerOrder);
    try {
      const nextRoom = mutator(room);
      return nextRoom || room;
    } catch (error) {
      reason = error.message;
      return undefined;
    }
  }, { applyLocally: false });
  if (!result.committed) throw new Error(reason);
  return result.snapshot.val();
}

function scoreFinishedRound(room) {
  const winnerId = room.game?.winnerId;
  if (!winnerId || room.game.roundScored) return room;
  const player = room.players?.[winnerId];
  if (!player) return room;
  player.wins = Number(player.wins || 0) + 1;
  room.game.roundScored = true;
  room.status = player.wins >= normalizeSettings(room.settings).roundsToWin ? "finished" : "roundOver";
  return room;
}

async function startCurrentGame() {
  if (state.actionBusy) return;
  state.actionBusy = true;
  try {
    await mutateRoom((room) => {
      if (room.hostId !== state.playerId) throw new Error("Oyunu yalnızca oda sahibi başlatabilir.");
      if (room.status !== "lobby") throw new Error("Oyun zaten başladı.");
      const order = room.playerOrder.filter((id) => room.players?.[id]?.connected);
      if (order.length < 2) throw new Error("Başlamak için en az 2 bağlı oyuncu gerekiyor.");
      if (order.length > 4) throw new Error("Bu oyun en fazla 4 oyuncu destekler.");
      room.playerOrder = order;
      room.game = startGame(order, room.settings, Math.random, Date.now());
      room.status = "playing";
      room.updatedAt = Date.now();
      return room;
    });
    sounds.play("uno");
  } finally {
    state.actionBusy = false;
  }
}

async function playSelectedCard(cardId, color = null, targetPlayerId = null) {
  if (state.actionBusy) return;
  state.actionBusy = true;
  try {
    await mutateRoom((room) => {
      if (room.status !== "playing" || !room.game) throw new Error("Oyun şu anda aktif değil.");
      room.game = playCard(room.game, state.playerId, cardId, color, room.settings, Date.now(), targetPlayerId);
      room.updatedAt = Date.now();
      return scoreFinishedRound(room);
    });
    sounds.play("card");
    haptic(12);
  } finally {
    state.actionBusy = false;
  }
}

async function drawForSelf() {
  if (state.actionBusy) return;
  state.actionBusy = true;
  try {
    await mutateRoom((room) => {
      if (room.status !== "playing" || !room.game) throw new Error("Oyun şu anda aktif değil.");
      room.game = room.game.comboValue || room.game.drawnCardId
        ? finishDeferredTurn(room.game, state.playerId, room.settings, Date.now())
        : drawCards(room.game, state.playerId, room.settings, Date.now(), Math.random);
      room.updatedAt = Date.now();
      return scoreFinishedRound(room);
    });
    sounds.play("draw");
    haptic(18);
  } finally {
    state.actionBusy = false;
  }
}

async function sayUno() {
  await mutateRoom((room) => {
    if (room.status !== "playing" || !room.game) throw new Error("Oyun şu anda aktif değil.");
    room.game = armUno(room.game, state.playerId);
    room.updatedAt = Date.now();
    return room;
  });
  sounds.play("uno");
  haptic([18, 30, 18]);
}

async function catchMissedUno() {
  await mutateRoom((room) => {
    if (room.status !== "playing" || !room.game) throw new Error("Oyun şu anda aktif değil.");
    room.game = catchUno(room.game, state.playerId, room.settings, Date.now(), Math.random);
    room.updatedAt = Date.now();
    return room;
  });
  sounds.play("uno");
  haptic([25, 35, 25]);
}

async function advanceTimedOutTurn() {
  if (!state.room?.game || state.room.status !== "playing") return;
  const key = `${state.room.game.turnNumber}:${state.room.game.turnDeadline}`;
  if (state.timeoutAttemptKey === key) return;
  state.timeoutAttemptKey = key;
  try {
    await mutateRoom((room) => {
      if (room.status !== "playing" || !room.game) throw new Error("Tur aktif değil.");
      room.game = timeoutTurn(room.game, room.settings, Date.now(), Math.random);
      room.updatedAt = Date.now();
      return scoreFinishedRound(room);
    });
  } catch (error) {
    if (!/henüz dolmadı|çakıştı/i.test(error.message)) console.warn(error);
  }
}

async function nextRoundOrMatch() {
  if (state.actionBusy) return;
  state.actionBusy = true;
  try {
    await mutateRoom((room) => {
      if (room.hostId !== state.playerId) throw new Error("Sonraki eli oda sahibi başlatacak.");
      if (!room.game || !["roundOver", "finished"].includes(room.status)) throw new Error("El henüz bitmedi.");
      const activeOrder = room.playerOrder.filter((id) => room.players?.[id]?.connected);
      if (activeOrder.length < 2) throw new Error("Devam etmek için en az 2 bağlı oyuncu gerekiyor.");
      room.playerOrder = activeOrder;
      if (room.status === "finished") {
        Object.values(room.players).forEach((player) => { player.wins = 0; });
        room.game = startGame(activeOrder, room.settings, Math.random, Date.now());
      } else {
        const previousRound = room.game.roundNumber || 1;
        room.game = createNextRound({ ...room.game, playerOrder: activeOrder }, room.settings, Math.random, Date.now());
        room.game.roundNumber = previousRound + 1;
      }
      room.status = "playing";
      room.updatedAt = Date.now();
      return room;
    });
    $("#resultOverlay").hidden = true;
  } finally {
    state.actionBusy = false;
  }
}

async function saveRoomRules() {
  const settings = readRuleForm();
  if (state.rulesMode === "create") {
    await createRoom();
    return;
  }
  await mutateRoom((room) => {
    if (room.hostId !== state.playerId) throw new Error("Ayarları yalnızca oda sahibi değiştirebilir.");
    if (room.status !== "lobby") throw new Error("Oyun başladıktan sonra kurallar değişmez.");
    room.settings = settings;
    room.updatedAt = Date.now();
    return room;
  });
  state.roomSettings = settings;
  writeJson(STORAGE_KEYS.settings, settings);
  closeDialogs();
  showToast("Kurallar güncellendi");
}

async function kickPlayer(targetId) {
  await mutateRoom((room) => {
    if (room.hostId !== state.playerId) throw new Error("Oyuncuları yalnızca oda sahibi çıkarabilir.");
    if (room.status !== "lobby") throw new Error("Oyun başladıktan sonra oyuncu çıkarılamaz.");
    if (targetId === state.playerId) throw new Error("Kendini bu düğmeyle çıkaramazsın.");
    delete room.players[targetId];
    room.playerOrder = room.playerOrder.filter((id) => id !== targetId);
    room.updatedAt = Date.now();
    return room;
  });
  showToast("Oyuncu çıkarıldı");
}

async function leaveRoom() {
  closeDialogs();
  const code = state.roomCode;
  const roomRef = state.roomRef;
  if (roomRef && state.room) {
    try {
      await runTransaction(roomRef, (room) => {
        if (!room?.players?.[state.playerId]) return room;
        room.playerOrder = normalizeOrder(room.playerOrder);
        if (room.status === "lobby") {
          delete room.players[state.playerId];
          room.playerOrder = room.playerOrder.filter((id) => id !== state.playerId);
          if (room.playerOrder.length === 0) return null;
        } else {
          room.players[state.playerId].connected = false;
          room.players[state.playerId].lastSeen = Date.now();
        }
        if (room.hostId === state.playerId) {
          room.hostId = room.playerOrder.find((id) => room.players?.[id]?.connected) || room.playerOrder[0];
        }
        room.updatedAt = Date.now();
        return room;
      }, { applyLocally: false });
    } catch (error) {
      console.warn("Leave sync failed", error);
    }
  }
  stopRoomSubscription();
  localStorage.removeItem(STORAGE_KEYS.lastRoom);
  updateUrl();
  applyTheme("neon", "classic");
  showScreen("home");
  updateResumeCard();
  if (code) showToast("Odadan ayrıldın", `${code} odasından çıktın.`);
}

async function sendReaction(emoji) {
  if (!state.roomCode || !["🔥", "😎", "😂", "😱"].includes(emoji)) return;
  try {
    await set(ref(database, `rooms/${state.roomCode}/reactions/${state.playerId}`), {
      emoji,
      playerId: state.playerId,
      createdAt: Date.now()
    });
    haptic(8);
  } catch (error) {
    reportError(error, "Tepki gönderilemedi");
  }
}

function ruleRows(settings) {
  const value = normalizeSettings(settings);
  const modeNames = {
    classic: "Klasik Pro",
    death: "Ölümcül",
    flipDance: "Flip Dance",
    chaos: "Kaos",
    turbo: "Turbo"
  };
  return [
    ["Oyun modu", modeNames[value.gameMode]],
    ["Başlangıç eli", `${value.startingCards} kart`],
    ["Tur süresi", value.turnTimer ? `${value.turnTimer} sn` : "Sınırsız"],
    ["Ceza zinciri", value.stacking ? "Açık" : "Kapalı"],
    ["Çekme", value.drawMode === "untilPlayable" ? "Oynayana kadar" : "Tek kart"],
    ["Maç", `${value.roundsToWin} galibiyet`],
    ["Kombo", value.combos ? "Açık" : "Kapalı"],
    ["Çekilen kart", value.playAfterDraw ? "Oynanabilir" : "Tur biter"],
    ["UNO cezası", `+${value.unoPenalty} kart`]
  ];
}

function renderLobby() {
  const room = state.room;
  showScreen("lobby");
  $("#lobbyRoomCode").textContent = room.code;
  $("#playerCount").textContent = `${roomPlayerCount(room)} / 4`;
  const isHost = room.hostId === state.playerId;
  const order = normalizeOrder(room.playerOrder).filter((id) => room.players?.[id]);
  const players = order.map((id) => {
    const player = room.players[id];
    const isSelf = id === state.playerId;
    return `<article class="lobby-player ${isSelf ? "is-self" : ""} ${player.connected ? "" : "is-offline"}">
      <span class="player-avatar">${safeText(player.avatar || "🙂")}</span>
      <div><b>${safeText(player.name)}${isSelf ? " (Sen)" : ""}</b><small><i class="online-dot ${player.connected ? "" : "offline"}"></i>${player.connected ? "Bağlı" : "Bağlantısı koptu"} • ${Number(player.wins || 0)} galibiyet</small></div>
      ${room.hostId === id ? '<span class="host-crown" title="Oda sahibi">👑</span>' : ""}
      ${isHost && !isSelf ? `<button class="kick-button" type="button" data-action="kick-player" data-player-id="${safeText(id)}">Çıkar</button>` : ""}
    </article>`;
  });
  while (players.length < 4) players.push('<div class="empty-seat"><span>＋</span> Boş koltuk</div>');
  $("#lobbyPlayers").innerHTML = players.join("");
  $("#ruleSummary").innerHTML = ruleRows(room.settings).map(([key, value]) => `<div class="rule-item"><span>${safeText(key)}</span><b>${safeText(value)}</b></div>`).join("");
  $("#editRulesButton").classList.toggle("is-hidden", !isHost);
  $("#hostTip").innerHTML = isHost
    ? `<span>⚡</span><p>${order.filter((id) => room.players[id]?.connected).length >= 2 ? "Herkes hazırsa maçı başlatabilirsin." : "Bir arkadaşının daha bağlanmasını bekle."}</p>`
    : `<span>👑</span><p>${safeText(playerName(room, room.hostId))} oyunu başlatacak.</p>`;
  const startButton = $("#startButton");
  startButton.classList.toggle("is-hidden", !isHost);
  startButton.disabled = order.filter((id) => room.players[id]?.connected).length < 2 || state.actionBusy;
}

function cardSymbol(value) {
  return ({
    skip: "⊘",
    reverse: "↻",
    draw2: "+2",
    wild: "◆",
    wild4: "+4",
    swap: "⇄",
    flip: "FLIP",
    draw10: "+10",
    draw100: "+100"
  })[value] || value;
}

function cardMarkup(card, selectedColor = null) {
  if (!card) return "";
  const symbol = cardSymbol(card.value);
  const word = ["skip", "reverse", "wild", "swap", "flip"].includes(card.value);
  return `<div class="game-card" data-color="${safeText(card.color)}" data-value="${safeText(card.value)}">
    <span class="card-corner">${safeText(symbol)}</span>
    <b class="card-center ${word ? "is-word" : ""}">${safeText(symbol)}</b>
    <span class="card-corner bottom">${safeText(symbol)}</span>
    ${card.color === "wild" && selectedColor ? `<i class="color-indicator ${safeText(selectedColor)}"></i>` : ""}
  </div>`;
}

function opponentPositions(count) {
  if (count === 1) return ["top"];
  if (count === 2) return ["left", "right"];
  return ["left", "top", "right"];
}

function miniCards(count) {
  return Array.from({ length: Math.min(count, 5) }, () => '<i class="mini-card-back"></i>').join("");
}

function actionText(room) {
  const action = room.game?.lastAction;
  if (!action) return "Oyun başladı";
  const actor = playerName(room, action.playerId);
  if (action.type === "start") return "Oyun başladı — ilk sıra hazır";
  if (action.type === "win") return `${actor} eli kazandı!`;
  if (action.type === "uno") return `${actor}: UNO!`;
  if (action.type === "catch") return `${actor}, ${playerName(room, action.targetId)} oyuncusunu yakaladı (+${action.count})`;
  if (action.type === "draw") return `${actor} ${action.count} kart çekti`;
  if (action.type === "drawPlayable") return `${actor} kart çekti — isterse hemen oynayabilir`;
  if (action.type === "combo") return `${actor}: ${CARD_LABELS[action.card?.value]} KOMBOSU!`;
  if (action.type === "comboEnd") return `${actor} komboyu bitirdi`;
  if (action.type === "pass") return `${actor} çektiği kartı pas geçti`;
  if (action.type === "death") return `☠ ${actor}, ${playerName(room, action.targetId)} oyuncusunu +100 ile devirdi!`;
  if (action.type === "timeout") return `${actor} süresi dolduğu için ${action.count} kart çekti`;
  if (action.type === "play") return `${actor}: ${CARD_LABELS[action.card?.value] || action.card?.value || "kart"}`;
  return action.text || "Hamle yapıldı";
}

function renderReactions(room) {
  const reactions = room.reactions || {};
  const now = Date.now();
  Object.values(reactions).forEach((reaction) => {
    if (!reaction || now - Number(reaction.createdAt || 0) > 3000) return;
    const key = `${reaction.playerId}:${reaction.createdAt}`;
    if (state.lastReactionKeys.has(key)) return;
    state.lastReactionKeys.add(key);
    if (state.lastReactionKeys.size > 80) state.lastReactionKeys = new Set([...state.lastReactionKeys].slice(-40));
    const item = document.createElement("span");
    item.className = "flying-reaction";
    item.textContent = reaction.emoji;
    item.style.setProperty("--drift", `${Math.round(Math.random() * 180 - 90)}px`);
    $("#reactionLayer").append(item);
    window.setTimeout(() => item.remove(), 2200);
  });
}

function renderGame() {
  const room = state.room;
  const game = room.game;
  if (!game) return;
  showScreen("game");
  $("#gameRoomCode").textContent = room.code;
  $("#menuRoomTitle").textContent = `Oda ${room.code}`;
  const order = normalizeOrder(game.playerOrder);
  game.playerOrder = order;
  const selfIndex = order.indexOf(state.playerId);
  const rotated = selfIndex >= 0
    ? [...order.slice(selfIndex + 1), ...order.slice(0, selfIndex)]
    : order.filter((id) => id !== state.playerId);
  const positions = opponentPositions(rotated.length);
  const activeId = activePlayerId(game);
  const modeNames = { classic: "KLASİK PRO", death: "☠ ÖLÜMCÜL", flipDance: "✦ FLIP DANCE", chaos: "⚡ KAOS", turbo: "» TURBO" };
  const mode = normalizeSettings(room.settings).gameMode;
  $("#gameModeBadge").textContent = modeNames[mode] || modeNames.classic;
  $("#opponents").innerHTML = rotated.map((id, index) => {
    const player = room.players[id] || { name: "Oyuncu", avatar: "🙂", connected: false };
    const count = game.hands?.[id]?.length || 0;
    return `<article class="opponent position-${positions[index]} ${activeId === id ? "is-active" : ""} ${player.connected ? "" : "is-offline"}">
      <span class="player-avatar">${safeText(player.avatar || "🙂")}</span>
      <span class="opponent-copy"><b>${safeText(player.name)}</b><small>${count} kart • ${Number(player.wins || 0)} galibiyet</small></span>
      <span class="opponent-cards">${miniCards(count)}</span>
    </article>`;
  }).join("");

  const self = room.players[state.playerId] || { name: "Oyuncu", avatar: "🙂", wins: 0 };
  $("#selfProfile").innerHTML = `<span class="player-avatar">${safeText(self.avatar || "🙂")}</span><div><b>${safeText(self.name)} (Sen)</b><small>${Number(self.wins || 0)} galibiyet</small></div>`;
  const isSelfTurn = activeId === state.playerId && room.status === "playing";
  const active = room.players[activeId];
  const banner = $("#turnBanner");
  banner.classList.toggle("is-self", isSelfTurn);
  $("b", banner).textContent = isSelfTurn ? "SIRA SENDE" : `${active?.name || "Oyuncu"} oynuyor`;
  $("#turnSubtext").textContent = game.comboValue
    ? `${game.comboValue} kombosu • devam et veya bitir`
    : game.drawnCardId
      ? "Çektiğin kartı oyna veya pas geç"
      : game.pendingDraw
        ? `+${game.pendingDraw} ceza bekliyor`
        : `El ${game.roundNumber || 1}`;

  $("#deckCount").textContent = String(game.deck?.length || 0);
  const discard = topCard(game);
  $("#discardPile").innerHTML = cardMarkup(discard, discard?.color === "wild" ? game.currentColor : null);
  $("#directionOrb").classList.toggle("is-reversed", game.direction < 0);
  $("#directionOrb").textContent = game.direction < 0 ? "↺" : "↻";
  $("#pendingBadge").classList.toggle("is-hidden", !game.pendingDraw);
  $("#pendingBadge").textContent = `CEZA +${game.pendingDraw || 0}`;

  const lastAction = $("#lastAction");
  lastAction.textContent = actionText(room);
  const actionKey = `${game.turnNumber}:${game.lastAction?.type}:${game.lastAction?.playerId}:${game.winnerId || ""}`;
  if (state.lastActionKey && state.lastActionKey !== actionKey) {
    lastAction.classList.remove("pulse");
    requestAnimationFrame(() => lastAction.classList.add("pulse"));
    if (game.lastAction?.type === "win") sounds.play("win");
  }
  state.lastActionKey = actionKey;

  const hand = game.hands?.[state.playerId] || [];
  const handArea = $("#playerHand");
  if (!hand.length) {
    handArea.innerHTML = '<span class="hand-empty">Elinde kart yok.</span>';
  } else {
    const middle = (hand.length - 1) / 2;
    handArea.innerHTML = hand.map((card, index) => {
      const playable = isSelfTurn && canPlayCard(card, game, room.settings);
      const rotation = Math.max(-9, Math.min(9, (index - middle) * 1.4));
      return `<button class="hand-card ${playable ? "is-playable" : ""}" type="button" data-card-id="${safeText(card.id)}" style="--rotation:${rotation}deg" ${playable ? "" : "disabled"} aria-label="${safeText(CARD_LABELS[card.value] || card.value)} ${safeText(card.color)}">${cardMarkup(card)}</button>`;
    }).join("");
  }

  const unoReady = isSelfTurn && hand.length === 2 && !game.unoArmed?.[state.playerId];
  $("#unoButton").disabled = !unoReady;
  $("#unoButton").textContent = game.unoArmed?.[state.playerId] ? "HAZIR!" : "UNO!";
  const drawButton = $("#drawButton");
  drawButton.disabled = !isSelfTurn;
  const heldTurn = isSelfTurn && (game.comboValue || game.drawnCardId);
  $("#deckPile").disabled = !isSelfTurn || Boolean(heldTurn);
  $("span", drawButton).textContent = game.comboValue ? "BİTİR" : game.drawnCardId ? "PAS" : "ÇEK";
  $("#drawCountLabel").textContent = game.comboValue
    ? "komboyu kapat"
    : game.drawnCardId
      ? "sırayı geçir"
      : game.pendingDraw
        ? (game.pendingDraw >= 100 ? "ölümcül darbe" : `${game.pendingDraw} kart`)
        : normalizeSettings(room.settings).drawMode === "untilPlayable" ? "oynayana kadar" : "1 kart";

  const vulnerable = game.unoVulnerable;
  const canCatch = vulnerable && vulnerable.playerId !== state.playerId && vulnerable.expiresAt > Date.now() && room.status === "playing";
  $("#catchButton").classList.toggle("is-hidden", !canCatch);
  if (canCatch) $("#catchButton").textContent = `🚨 ${safeText(playerName(room, vulnerable.playerId))} UNO DEMEDİ!`;

  renderReactions(room);
  renderResult(room);
  updateTimer();
}

function buildConfetti() {
  const colors = ["#7d5cff", "#22dcff", "#ffcb4b", "#ff4164", "#32e59b"];
  $("#confetti").innerHTML = Array.from({ length: 36 }, (_, index) => {
    const left = (index * 31) % 100;
    const drift = ((index * 47) % 180) - 90;
    const duration = 2.5 + (index % 8) * 0.18;
    const delay = -((index % 10) * 0.27);
    return `<i style="left:${left}%;--drift:${drift}px;--duration:${duration}s;--delay:${delay}s;--confetti-color:${colors[index % colors.length]}"></i>`;
  }).join("");
}

function renderResult(room) {
  const overlay = $("#resultOverlay");
  if (!["roundOver", "finished"].includes(room.status) || !room.game?.winnerId) {
    overlay.hidden = true;
    return;
  }
  const winner = room.players[room.game.winnerId];
  const final = room.status === "finished";
  $("#resultIcon").textContent = final ? "🏆" : "⚡";
  $("#resultKicker").textContent = final ? "MAÇ TAMAMLANDI" : `EL ${room.game.roundNumber || 1} TAMAMLANDI`;
  $("#resultTitle").textContent = room.game.winnerId === state.playerId
    ? (final ? "Şampiyon sensin!" : "Eli kazandın!")
    : `${winner?.name || "Oyuncu"} kazandı!`;
  $("#resultText").textContent = final
    ? `${normalizeSettings(room.settings).roundsToWin} galibiyete ilk ulaşan oyuncu maçı aldı.`
    : "Skor güncellendi. Bir sonraki el için hazır ol.";
  const order = normalizeOrder(room.playerOrder);
  $("#scoreboard").innerHTML = order
    .map((id) => room.players[id])
    .filter(Boolean)
    .sort((a, b) => Number(b.wins || 0) - Number(a.wins || 0))
    .map((player) => `<div class="score-row"><span>${safeText(player.avatar || "🙂")}</span><b>${safeText(player.name)}</b><strong>${Number(player.wins || 0)} galibiyet</strong></div>`)
    .join("");
  const button = $("#nextRoundButton");
  const isHost = room.hostId === state.playerId;
  button.disabled = !isHost;
  button.innerHTML = isHost
    ? `${final ? "Rövanş başlat" : "Sonraki el"} <span>→</span>`
    : `Oda sahibi bekleniyor <span>…</span>`;
  overlay.hidden = false;
  const resultKey = `${room.status}:${room.game.roundNumber}:${room.game.winnerId}`;
  if (state.lastResultKey !== resultKey) {
    state.lastResultKey = resultKey;
    buildConfetti();
    sounds.play("win");
    haptic([60, 45, 60, 45, 100]);
  }
}

function renderRoom() {
  if (!state.room) return;
  setLoading(false);
  if (state.room.status === "lobby") renderLobby();
  else renderGame();
}

function updateTimer() {
  const game = state.room?.game;
  const fill = $("#timerFill");
  if (!game || state.room.status !== "playing" || !fill) return;
  const settings = normalizeSettings(state.room.settings);
  if (!settings.turnTimer || !game.turnDeadline) {
    fill.style.transform = "scaleX(1)";
    fill.classList.remove("is-low");
    return;
  }
  const total = settings.turnTimer * 1000;
  const remaining = Math.max(0, game.turnDeadline - Date.now());
  const ratio = Math.min(1, remaining / total);
  fill.style.transform = `scaleX(${ratio})`;
  fill.classList.toggle("is-low", ratio < 0.25);
  if (remaining <= 0) advanceTimedOutTurn();
}

function copyRoomCode() {
  if (!state.roomCode) return;
  navigator.clipboard?.writeText(state.roomCode)
    .then(() => showToast("Kod kopyalandı", state.roomCode))
    .catch(() => showToast("Oda kodu", state.roomCode));
}

async function shareRoom() {
  if (!state.roomCode) return;
  const url = new URL(location.href);
  url.searchParams.set("room", state.roomCode);
  const shareData = {
    title: "Uno Pro Max odama gel",
    text: `Uno Pro Max oda kodu: ${state.roomCode}`,
    url: url.toString()
  };
  if (navigator.share) {
    try { await navigator.share(shareData); return; } catch (error) {
      if (error?.name === "AbortError") return;
    }
  }
  try {
    await navigator.clipboard.writeText(`${shareData.text}\n${shareData.url}`);
    showToast("Davet bağlantısı kopyalandı");
  } catch {
    showToast("Oda kodu", state.roomCode);
  }
}

function savePreferences() {
  state.preferences = {
    sound: $("#preferenceSound").checked,
    haptics: $("#preferenceHaptics").checked,
    reducedMotion: $("#preferenceMotion").checked
  };
  writeJson(STORAGE_KEYS.preferences, state.preferences);
  document.body.classList.toggle("reduce-motion", state.preferences.reducedMotion);
  closeDialogs();
  showToast("Cihaz ayarları kaydedildi");
}

async function resumeLastRoom() {
  const code = normalizeCode(localStorage.getItem(STORAGE_KEYS.lastRoom));
  if (code.length !== 6) throw new Error("Devam edilecek bir oda yok.");
  await joinRoom(code);
}

function openSwapTargetDialog(cardId) {
  const room = state.room;
  const order = normalizeOrder(room?.game?.playerOrder).filter((id) => id !== state.playerId && room?.players?.[id]);
  if (!order.length) throw new Error("El değiştirecek başka oyuncu yok.");
  state.pendingWildCardId = cardId;
  state.pendingWildTargetId = null;
  $("#swapTargets").innerHTML = order.map((id) => {
    const player = room.players[id];
    const count = room.game.hands?.[id]?.length || 0;
    return `<button type="button" data-action="choose-swap-target" data-player-id="${safeText(id)}"><span>${safeText(player.avatar || "🙂")}</span><b>${safeText(player.name)}</b><small>${count} kart</small></button>`;
  }).join("");
  openDialog("swapDialog");
}

async function handleAction(action, element) {
  if (!action) return;
  sounds.unlock();
  try {
    if (action === "home") {
      if (state.roomCode) await leaveRoom();
      else showScreen("home");
    } else if (action === "open-help") {
      openDialog("helpDialog");
    } else if (action === "open-preferences") {
      $("#preferenceSound").checked = state.preferences.sound;
      $("#preferenceHaptics").checked = state.preferences.haptics;
      $("#preferenceMotion").checked = state.preferences.reducedMotion;
      openDialog("preferencesDialog");
    } else if (action === "save-preferences") {
      savePreferences();
    } else if (action === "open-create") {
      getProfile();
      state.rulesMode = "create";
      fillRuleForm(state.roomSettings);
      openDialog("rulesDialog");
    } else if (action === "open-join") {
      getProfile();
      openDialog("joinDialog");
      window.setTimeout(() => $("#roomCodeInput").focus(), 80);
    } else if (action === "join-room") {
      await joinRoom($("#roomCodeInput").value);
    } else if (action === "resume-room") {
      await resumeLastRoom();
    } else if (action === "save-rules") {
      await saveRoomRules();
    } else if (action === "edit-rules") {
      state.rulesMode = "edit";
      fillRuleForm(state.room.settings);
      openDialog("rulesDialog");
    } else if (action === "start-game") {
      await startCurrentGame();
    } else if (action === "copy-code") {
      copyRoomCode();
      closeDialogs();
    } else if (action === "share-room") {
      await shareRoom();
    } else if (action === "leave-room") {
      await leaveRoom();
    } else if (action === "kick-player") {
      await kickPlayer(element.dataset.playerId);
    } else if (action === "draw-card") {
      await drawForSelf();
    } else if (action === "say-uno") {
      await sayUno();
    } else if (action === "catch-uno") {
      await catchMissedUno();
    } else if (action === "choose-color") {
      const cardId = state.pendingWildCardId;
      const targetId = state.pendingWildTargetId;
      state.pendingWildCardId = null;
      state.pendingWildTargetId = null;
      closeDialogs();
      if (cardId) await playSelectedCard(cardId, element.dataset.color, targetId);
    } else if (action === "choose-swap-target") {
      state.pendingWildTargetId = element.dataset.playerId;
      openDialog("colorDialog");
    } else if (action === "react") {
      await sendReaction(element.dataset.emoji);
    } else if (action === "open-game-menu") {
      openDialog("gameMenuDialog");
    } else if (action === "next-round") {
      await nextRoundOrMatch();
    } else if (action === "close-dialog") {
      state.pendingWildCardId = null;
      state.pendingWildTargetId = null;
      closeDialogs();
    }
  } catch (error) {
    reportError(error);
  }
}

document.addEventListener("click", async (event) => {
  const avatar = event.target.closest("[data-avatar]");
  if (avatar) {
    state.selectedAvatar = avatar.dataset.avatar;
    $$(".avatar-option").forEach((button) => button.classList.toggle("is-selected", button === avatar));
    $("#selectedAvatarPreview").textContent = state.selectedAvatar;
    haptic(7);
    return;
  }

  const handCard = event.target.closest("[data-card-id]");
  if (handCard && !handCard.disabled) {
    const cardId = handCard.dataset.cardId;
    const card = state.room?.game?.hands?.[state.playerId]?.find((item) => item.id === cardId);
    if (card?.value === "swap") {
      try { openSwapTargetDialog(cardId); } catch (error) { reportError(error); }
    } else if (card?.color === "wild") {
      state.pendingWildCardId = cardId;
      state.pendingWildTargetId = null;
      openDialog("colorDialog");
    } else {
      try { await playSelectedCard(cardId); } catch (error) { reportError(error); }
    }
    return;
  }

  const actionElement = event.target.closest("[data-action]");
  if (actionElement && !actionElement.disabled) await handleAction(actionElement.dataset.action, actionElement);
});

$("#modalBackdrop").addEventListener("click", () => closeDialogs());
$("#playerName").addEventListener("input", (event) => {
  event.target.value = cleanName(event.target.value);
  $("#nameCounter").textContent = `${event.target.value.length}/16`;
});
$("#roomCodeInput").addEventListener("input", (event) => { event.target.value = normalizeCode(event.target.value); });
$("#roomCodeInput").addEventListener("keydown", (event) => {
  if (event.key === "Enter") handleAction("join-room", event.target);
});
document.addEventListener("change", (event) => {
  if (event.target.name !== "settingGameMode") return;
  const presets = {
    classic: { text: "Dengeli deste, el değiştirme kartı ve tüm ev kuralları.", cards: 7, timer: 45, rounds: 3, combos: true, stacking: true },
    death: { text: "+10 kartları ve karşılanmazsa eli bitiren ölümcül +100.", cards: 7, timer: 30, rounds: 3, combos: true, stacking: true },
    flipDance: { text: "FLIP kartı elleri döndürür, oyun yönünü tersine çevirir.", cards: 7, timer: 30, rounds: 3, combos: true, stacking: true },
    chaos: { text: "FLIP, +10, +100 ve el değiştirme aynı destede.", cards: 10, timer: 30, rounds: 3, combos: true, stacking: true },
    turbo: { text: "5 kart, 20 saniye ve tek galibiyetlik hızlı kapışma.", cards: 5, timer: 20, rounds: 1, combos: true, stacking: true }
  };
  const preset = presets[event.target.value] || presets.classic;
  $("#modeHint").textContent = preset.text;
  $("#settingStartingCards").value = String(preset.cards);
  $("#settingTurnTimer").value = String(preset.timer);
  $("#settingRounds").value = String(preset.rounds);
  $("#settingCombos").checked = preset.combos;
  $("#settingStacking").checked = preset.stacking;
});
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && state.roomCode && state.room?.players?.[state.playerId]) {
    update(ref(database, `rooms/${state.roomCode}/players/${state.playerId}`), { connected: true, lastSeen: Date.now() }).catch(() => {});
  }
});

onValue(ref(database, ".info/connected"), (snapshot) => {
  state.connected = snapshot.val() === true;
  updateConnectionPill(state.connected);
  if (state.connected && state.roomCode) setupPresence(state.roomCode);
});

window.setInterval(updateTimer, 250);

function init() {
  const storedName = cleanName(localStorage.getItem(STORAGE_KEYS.playerName));
  $("#playerName").value = storedName;
  $("#nameCounter").textContent = `${storedName.length}/16`;
  $("#selectedAvatarPreview").textContent = state.selectedAvatar;
  $$(".avatar-option").forEach((button) => button.classList.toggle("is-selected", button.dataset.avatar === state.selectedAvatar));
  document.body.classList.toggle("reduce-motion", state.preferences.reducedMotion);
  updateResumeCard();

  const inviteCode = normalizeCode(new URL(location.href).searchParams.get("room"));
  if (inviteCode.length === 6) {
    $("#roomCodeInput").value = inviteCode;
    if (storedName.length >= 2) openDialog("joinDialog");
    else showToast("Davet kodu hazır", "Önce adını yaz, sonra Kodla katıl düğmesine bas.");
  }

  if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
    window.addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}), { once: true });
  }
}

init();
