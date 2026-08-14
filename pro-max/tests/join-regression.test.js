import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("oda koduyla katılım soğuk Firebase önbelleğinde sunucu verisiyle başlar", () => {
  const source = readFileSync(new URL("../js/app.js", import.meta.url), "utf8");
  const start = source.indexOf("async function joinRoom");
  const end = source.indexOf("async function mutateRoom", start);
  const joinSource = source.slice(start, end);
  const warmRead = joinSource.indexOf("await get(roomRef)");
  const transaction = joinSource.indexOf("await runTransaction(roomRef");
  assert.ok(warmRead >= 0, "joinRoom önce exact room read yapmalı");
  assert.ok(transaction > warmRead, "transaction, room read işleminden sonra başlamalı");
  assert.match(joinSource, /const initialRoom = initialSnapshot\.val\(\)/);
  assert.match(joinSource, /room = JSON\.parse\(JSON\.stringify\(initialRoom\)\)/);
});
