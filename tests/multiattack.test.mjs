import test from "node:test";
import assert from "node:assert/strict";
import { readMultiattack, remaining, remainingOf } from "../scripts/multiattack.mjs";

/** Items by name: "Claw" is a weapon, "*Web" a feature, "~Fireball" a spell. The id is the name without its mark. */
const items = (...names) => names.map((entry) => {
  const type = { "*": "feat", "~": "spell" }[entry[0]] ?? "weapon";
  const name = entry.replace(/^[*~]/, "");
  return { id: name, name, type, weaponAttack: type === "weapon", kinds: /bow|spit/i.test(name) ? ["ranged"] : ["melee"] };
});
const read = (text, ...names) => readMultiattack(`<p>${text}</p>`, items(...names));
/** "2 Cleaver, 1 Crush | …" with "/" between attacks that share a count and "?" for a conditional one. */
const show = (plan) => plan.options.map((option) => option.map((slot) => `${slot.n ?? "any"} ${slot.items.join("/")}${slot.conditional ? "?" : ""}`).join(", ")).join(" | ");
const left = (plan, ...used) => Object.fromEntries([...remaining(plan, used).left].map(([id, { n, swap }]) => [id, swap ? `swap ${n ?? "any"}` : n]));

const abomination = read("The abomination makes two Cleaver attacks and one Crush attack. It can replace any attack with a Throw Flesh attack.",
  "Cleaver", "Crush", "Throw Flesh", "*Reeking Corpse");

test("two of one attack, one of another, and a swap", () => {
  assert.equal(abomination.status, "read");
  assert.equal(show(abomination), "2 Cleaver, 1 Crush");
  assert.deepEqual(abomination.swaps, [{ max: null, items: ["Throw Flesh"], for: null }]);
});

test("the count goes down, and a swap can stand in for any attack", () => {
  assert.deepEqual(left(abomination), { Cleaver: 2, Crush: 1, "Throw Flesh": "swap 3" });
  assert.deepEqual(left(abomination, "Cleaver"), { Cleaver: 1, Crush: 1, "Throw Flesh": "swap 2" });
  assert.deepEqual(left(abomination, "Cleaver", "Cleaver"), { Crush: 1, "Throw Flesh": "swap 1" });
  // A thrown lump may have replaced a Cleaver or the Crush: both stay open until the rest is known.
  assert.deepEqual(left(abomination, "Throw Flesh"), { Cleaver: 2, Crush: 1, "Throw Flesh": "swap 2" });
  assert.deepEqual(left(abomination, "Throw Flesh", "Crush"), { Cleaver: 1, "Throw Flesh": "swap 1" });
  const over = remaining(abomination, ["Cleaver", "Cleaver", "Crush"]);
  assert.equal(over.left.size, 0);
  assert.equal(over.done, true);
});

test("an attack the plan doesn't allow leaves the count alone", () => {
  assert.deepEqual(left(abomination, "Tail"), left(abomination));
  assert.equal(remaining(abomination, ["Tail"]).done, false);
});

test("in any combination shares one count", () => {
  const plan = read("The champion makes three attacks, using Greatsword or Longbow in any combination.", "Greatsword", "Longbow");
  assert.equal(show(plan), "3 Greatsword/Longbow");
  assert.deepEqual(left(plan, "Longbow"), { Greatsword: 2, Longbow: 2 });
});

test("a magic copy of a weapon counts as that weapon", () => {
  const plan = read("Grim makes three attacks, using Greatsword or Longbow in any combination.", "Greatsword", "Longbow", "+1 Greatsword", "+1 Rapier");
  assert.deepEqual(left(plan, "+1 Greatsword"), { Greatsword: 2, "+1 Greatsword": 2, Longbow: 2 });
});

test("one attack may be replaced with a feature", () => {
  const plan = read("The fiend makes three Claw attacks. It can replace one attack with a use of Necrotic Web.", "Claw", "*Necrotic Web");
  assert.deepEqual(left(plan), { Claw: 3, "Necrotic Web": "swap 1" });
  assert.deepEqual(left(plan, "Necrotic Web"), { Claw: 2 });
});

test("attacks plus a feature, and a choice of features", () => {
  assert.equal(show(read("The horror makes two Slam attacks and uses Spit Plague.", "Slam", "*Spit Plague", "*Blight Bomb")), "2 Slam, 1 Spit Plague");
  assert.equal(show(read("The professor makes two Thrash attacks and uses Spawn Ooze or Spawn Cloud if available.", "Thrash", "*Spawn Ooze", "*Spawn Cloud")),
    "2 Thrash, 1 Spawn Ooze/Spawn Cloud");
});

test("two ways to do it: the first attack settles which", () => {
  const plan = read("Svalna makes three Bone Spear attacks or uses Divine Surge twice.", "Bone Spear", "*Divine Surge");
  assert.equal(show(plan), "3 Bone Spear | 2 Divine Surge");
  assert.deepEqual(left(plan, "Divine Surge"), { "Divine Surge": 1 });
  assert.deepEqual(left(plan, "Bone Spear"), { "Bone Spear": 2 });
});

test("if ... otherwise ... gives two ways", () => {
  const plan = read("If her Mana Shield is active, the lich makes three Shadow Bolt attacks. Otherwise, she makes three attacks, using Paralyzing Touch or Frostbolt in any combination.",
    "Paralyzing Touch", "Shadow Bolt", "Frostbolt", "*Mana Shield");
  assert.equal(show(plan), "3 Shadow Bolt? | 3 Paralyzing Touch/Frostbolt");
});

test("a sentence that ends in instead is another way, not more attacks", () => {
  for (const second of ["If it is bloodied, it makes three Claw attacks instead.", "While bloodied, it instead makes three Claw attacks."]) {
    const plan = read(`It makes two Claw attacks. ${second}`, "Claw");
    assert.equal(show(plan), "2 Claw | 3 Claw?");
    assert.deepEqual(left(plan), { Claw: 3 });
  }
});

test("one more for each step, up to a maximum", () => {
  const plan = read("The ooze makes one Pseudopod attack and can make one additional Pseudopod attack for each size category it is larger than Medium (maximum of three additional attacks).", "Pseudopod");
  assert.equal(show(plan), "1 Pseudopod, 3 Pseudopod?");
  assert.deepEqual(left(plan, "Pseudopod"), { Pseudopod: 3 });
});

test("the older wording", () => {
  assert.equal(show(read("The chimera makes three attacks: one with its bite, one with its horns, and one with its claws.", "Bite", "Horns", "Claws")), "1 Bite, 1 Horns, 1 Claws");
  assert.equal(show(read("The veteran makes two longsword attacks. If it has a shortsword drawn, it can also make a shortsword attack.", "Longsword", "Shortsword")), "2 Longsword, 1 Shortsword?");
  assert.equal(show(read("The captain makes three melee attacks: two with its scimitar and one with its dagger. Or the captain makes two ranged attacks with its daggers.", "Scimitar", "Dagger")), "2 Scimitar, 1 Dagger | 2 Dagger");
  assert.equal(show(read("The guard makes two melee attacks.", "Spear", "Shortbow")), "2 Spear");
});

test("links to items count as their names", () => {
  const list = [{ id: "aaaa", name: "Rend", type: "weapon", weaponAttack: true, kinds: ["melee"] }];
  assert.equal(show(readMultiattack("<p>It makes three [[/item .aaaa]] attacks.</p>", list)), "3 aaaa");
  assert.equal(show(readMultiattack("<p>It makes three @UUID[Actor.x.Item.aaaa]{Rend} attacks.</p>", list)), "3 aaaa");
});

test("what can't be read says so", () => {
  assert.equal(read("The swarm does something odd.", "Bite").status, "unread");
  assert.equal(read("The oddity flails about in ways nobody can count.", "Flail").status, "unread"); // a verb, not an attack
  const plan = read("The beast makes two Bite attacks and one Tentacle attack.", "Bite");
  assert.equal(plan.status, "partial");
  assert.deepEqual(plan.unmatched, ["tentacle"]);
  assert.equal(readMultiattack("", []).status, "unread");
});

test("several multiattacks: all count until the attacks made fit only one", () => {
  const one = read("It makes two Thrash attacks and uses Spawn.", "Thrash", "*Spawn");
  const two = read("It makes four Thrash attacks.", "Thrash", "*Spawn");
  const counts = (...used) => Object.fromEntries([...remainingOf([one, two], used).left].map(([id, { n }]) => [id, n]));
  assert.deepEqual(counts(), { Thrash: 4, Spawn: 1 });
  assert.deepEqual(counts("Spawn"), { Thrash: 2 });
  assert.deepEqual(counts("Thrash", "Thrash", "Thrash"), { Thrash: 1 });
  assert.equal(remainingOf([one, two], ["Thrash", "Thrash", "Thrash", "Thrash"]).done, true);
});
