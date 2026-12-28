import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { addUse, concerns, countNames, countUse, feetBetween, footprint, groupNotes, hurtMoments, isDead, momentsOf, plannedId, standing, tally } from "../scripts/rules.mjs";
import { MOMENTS } from "../scripts/features.mjs";

test("a card and the roll made from it are one attack", () => {
  let used = addUse([], { type: "usage", message: "m1", item: "claw" });
  used = addUse(used, { type: "attack", message: "m2", origin: "m1", item: "claw" });
  assert.deepEqual(tally(used).items, ["claw"]);
  // Rolling again from the same card is a second attack.
  used = addUse(used, { type: "attack", message: "m3", origin: "m1", item: "claw" });
  assert.deepEqual(tally(used).items, ["claw", "claw"]);
  // The same message twice changes nothing.
  assert.equal(addUse(used, { type: "attack", message: "m3", origin: "m1", item: "claw" }), used);
});

test("a roll without a card is an attack", () => {
  assert.deepEqual(tally(addUse([], { type: "attack", message: "m1", origin: null, item: "claw" })).items, ["claw"]);
  assert.deepEqual(tally(addUse([], { type: "attack", message: "m1", origin: "unknown", item: "claw" })).items, ["claw"]);
});

test("deleting the message gives the attack back", () => {
  let used = addUse([], { type: "usage", message: "m1", item: "claw" });
  used = addUse(used, { type: "attack", message: "m2", origin: "m1", item: "claw" });
  assert.deepEqual(standing(used, (id) => id !== "m1"), []);
  // Only the roll is gone: it comes back too, and rolling again from the card counts once.
  const undone = standing(used, (id) => id !== "m2");
  assert.deepEqual(undone, []);
  assert.deepEqual(tally(addUse(undone, { type: "attack", message: "m3", origin: "m1", item: "claw" })).items, ["claw"]);
});

test("of several attacks from one card, each can be given back", () => {
  let used = addUse([], { type: "usage", message: "m1", item: "ray" });
  for (const message of ["m2", "m3", "m4"]) used = addUse(used, { type: "attack", message, origin: "m1", item: "ray" });
  assert.equal(used.length, 3);
  assert.equal(standing(used, (id) => id !== "m2").length, 2);
  assert.equal(standing(used, (id) => id !== "m3").length, 2);
});

test("an action spent on something else first ends the multiattack", () => {
  const breath = addUse([], { type: "usage", message: "m1", item: "breath", other: true });
  assert.equal(tally(breath).elsewhere, true);
  const late = addUse(addUse([], { type: "usage", message: "m1", item: "claw" }), { type: "usage", message: "m2", item: "breath", other: true });
  assert.deepEqual(tally(late), { items: ["claw"], elsewhere: false });
});

test("what counts", () => {
  const planned = new Set(["claw", "web", "casting"]);
  const use = (more) => ({ id: "claw", isSpell: false, casterId: null, attackItem: true, activation: "action", activityType: "attack", ...more });
  assert.deepEqual(countUse(use(), planned), { item: "claw", other: false });
  assert.equal(countUse(use({ activation: "reaction" }), planned), null);
  assert.equal(countUse(use({ activation: "legendary" }), planned), null);
  assert.equal(countUse(use({ activityType: "save" }), planned), null); // the poison's save
  assert.deepEqual(countUse(use({ id: "web", attackItem: false, activityType: "save" }), planned), { item: "web", other: false });
  assert.deepEqual(countUse(use({ id: "breath", attackItem: false, activityType: "save" }), planned), { item: "breath", other: true });
  assert.equal(countUse(use({ id: "stench", attackItem: false, activation: "", activityType: "save" }), planned), null);
});

test("a spell stands for the feature that casts it", () => {
  const planned = new Set(["casting"]);
  assert.equal(plannedId({ id: "fireball", isSpell: true, casterId: "casting" }, planned), "casting");
  assert.equal(plannedId({ id: "fireball", isSpell: true, casterId: "wand" }, planned, ["casting"]), null);
  assert.equal(plannedId({ id: "fireball", isSpell: true, casterId: null }, planned, ["casting"]), "casting");
  assert.equal(plannedId({ id: "breath", isSpell: false, casterId: null }, planned, ["casting"]), null);
});

test("distance goes from edge to edge", () => {
  const grid = { size: 100, distance: 5 };
  const at = (x, y, squares = 1) => footprint({ x: x * 100, y: y * 100, width: squares, height: squares }, 100);
  assert.equal(feetBetween(at(0, 0), at(1, 0), grid), 5);
  assert.equal(feetBetween(at(0, 0, 2), at(5, 1), grid), 20);
  assert.equal(feetBetween(at(0, 0, 2), at(6, 1), grid), 25);
});

test("losing hit points", () => {
  assert.deepEqual(hurtMoments({ before: 40, after: 30, max: 40 }), ["hurt"]);
  assert.deepEqual(hurtMoments({ before: 30, after: 20, max: 40 }), ["hurt", "bloodied"]);
  assert.deepEqual(hurtMoments({ before: 20, after: 10, max: 40 }), ["hurt"]);
  assert.deepEqual(hurtMoments({ before: 30, after: 0, max: 40 }), ["hurt", "death"]);
  assert.deepEqual(hurtMoments({ before: 0, after: 0, max: 40 }), ["hurt"]);
});

test("copies of one creature share a note", () => {
  const note = (name, actorKey = "ghoul") => ({ moment: "save", name, actorKey, itemId: "turn", other: null, item: {} });
  const groups = groupNotes([note("Ghoul"), note("Ghoul"), note("Ghoul 3"), note("Ghast", "ghast")]);
  assert.deepEqual(groups.map(({ names }) => names), ["Ghoul (2), Ghoul 3", "Ghast"]);
  assert.equal(countNames(["A"]), "A");
});

test("the GM's choice wins over the text", () => {
  const read = { when: ["hurt"], range: 10 };
  assert.deepEqual(momentsOf(read, null), { when: ["hurt"], range: 10, whom: "all" });
  assert.deepEqual(momentsOf(read, { when: "auto", range: 30 }), { when: ["hurt"], range: 30, whom: "all" });
  assert.deepEqual(momentsOf(read, { when: "never" }), { when: ["never"], range: 10, whom: "all" });
});

test("down isn't dead", () => {
  const none = new Set(), dead = new Set(["dead"]), out = new Set(["unconscious"]);
  assert.equal(isDead({ type: "character", hp: 0, statuses: none }), false);
  assert.equal(isDead({ type: "character", hp: 0, failures: 2, statuses: out }), false);
  assert.equal(isDead({ type: "character", hp: 0, failures: 3, statuses: out }), true);
  assert.equal(isDead({ type: "character", hp: 0, statuses: dead }), true);
  assert.equal(isDead({ type: "npc", hp: 0, statuses: none }), true);
  assert.equal(isDead({ type: "npc", hp: 0, statuses: out }), false);
  assert.equal(isDead({ type: "npc", important: true, hp: 0, statuses: none }), false);
  assert.equal(isDead({ type: "npc", hp: 5, statuses: none }), false);
  assert.equal(isDead({ type: "vehicle", hp: undefined, statuses: undefined }), false);
});

test("whose turn an aura is about", () => {
  assert.deepEqual(["all", "enemies", "allies"].map((whom) => [concerns(whom, true), concerns(whom, false)]), [[true, true], [false, true], [true, false]]);
  assert.equal(momentsOf({ when: ["nearStart"], range: 10, whom: "enemies" }, { range: 30 }).whom, "enemies");
});

test("every text the module asks for exists, and none is left over", () => {
  const lang = JSON.parse(readFileSync(new URL("../lang/en.json", import.meta.url))).GSMA;
  const has = (key) => typeof key.split(".").reduce((node, part) => node?.[part], lang) === "string";
  for (const moment of [...MOMENTS, "auto"]) assert.ok(has(`When.${moment}`), moment);
  for (const moment of ["turnEnd", "nearStart", "nearEnd", "hurt", "bloodied", "death", "save"]) assert.ok(has(`Event.${moment}`), moment);
  const sources = ["cards", "editor", "argon", "main", "model"].map((name) => readFileSync(new URL(`../scripts/${name}.mjs`, import.meta.url), "utf8")).join("\n")
    + readFileSync(new URL("../templates/editor.hbs", import.meta.url), "utf8");
  const asked = [...sources.matchAll(/\bL\([^`"]*"([\w.]+)"|GSMA\.([A-Z][\w.]+)|: "(Bar\.\w+)"/g)].map((match) => match[1] ?? match[2] ?? match[3]);
  assert.ok(asked.length > 30);
  for (const key of asked) if (!key.endsWith(".")) assert.ok(has(key), key);
});
