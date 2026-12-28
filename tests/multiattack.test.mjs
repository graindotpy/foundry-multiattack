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

test("attacks twice with one, once with another: each count goes with the attack after it", () => {
  const names = ["Glaive", "Skull Lantern", "Claw", "Bite", "Longbow", "*Fear Gaze"];
  const cases = {
    "He attacks twice with his Glaive and once with his Skull Lantern.": "2 Glaive, 1 Skull Lantern",
    "The warden attacks three times, twice with his Glaive and once with his Skull Lantern.": "2 Glaive, 1 Skull Lantern",
    "It attacks once with its Bite and twice with its Claws.": "1 Bite, 2 Claw",
    "It attacks three times: once with its Bite and twice with its Claws.": "1 Bite, 2 Claw",
    "It attacks with its Glaive twice and its Bite once.": "2 Glaive, 1 Bite",
    "It attacks twice with a Glaive and once with a Bite.": "2 Glaive, 1 Bite",
    "It strikes twice with its Glaive.": "2 Glaive",
    "It attacks with its Bite and Claw.": "1 Bite, 1 Claw",
    "It makes one attack with its Bite and Claw.": "1 Bite/Claw",
    "It makes one attack with each of its Claw and Bite.": "1 Claw, 1 Bite",
    "It attacks twice with its Claw or Bite.": "2 Claw/Bite",
    "It can attack twice with its Claw or once with its Longbow.": "2 Claw | 1 Longbow",
    "It attacks twice with its Glaive or three times with its Longbow.": "2 Glaive | 3 Longbow",
    "It attacks twice with its Claw or uses Fear Gaze.": "2 Claw | 1 Fear Gaze",
    "It uses Fear Gaze and attacks twice with its Claw and once with its Bite.": "1 Fear Gaze, 2 Claw, 1 Bite",
    "It makes a Bite attack twice and a Claw attack once.": "2 Bite, 1 Claw",
    "It uses its Glaive twice and its Bite once.": "2 Glaive, 1 Bite",
    // An attack's name in the creature's own name.
    "The claw keeper attacks twice with its Glaive.": "2 Glaive"
  };
  for (const [text, wanted] of Object.entries(cases)) {
    const plan = read(text, ...names);
    assert.equal(show(plan), wanted, text);
    assert.equal(plan.status, "read", text);
  }
  assert.equal(show(read("It attacks twice.", "Claw", "Bite")), "2 Claw/Bite");
  assert.equal(show(read("The attack hits. Its attacks are magical.", "Claw")), "");
});

test("only once with one of them limits that one", () => {
  const plan = read("It attacks three times, but only once with its Bite.", "Claw", "Bite");
  assert.deepEqual(left(plan), { Claw: 3, Bite: 1 });
  const roar = read("It attacks three times, but only once with its Bite, and uses Roar.", "Claw", "Bite", "*Roar");
  assert.deepEqual(left(roar), { Claw: 3, Bite: 1, Roar: 1 });
  assert.deepEqual(left(roar, "Roar"), { Claw: 3, Bite: 1 });
});

test("three attacks instead of two is another way, not a swap", () => {
  const plan = read("Vashka makes two Claw attacks. While Bloodied, she makes three Claw attacks instead of two.", "Claw");
  assert.equal(show(plan), "2 Claw | 3 Claw?");
  assert.deepEqual(plan.swaps, []);
  assert.equal(plan.status, "read");
  assert.equal(show(read("She attacks twice with her Claw. While Bloodied, she attacks three times with her Claw instead of twice.", "Claw")), "2 Claw | 3 Claw?");
  // The attacks it doesn't mention stay as they are.
  assert.equal(show(read("She makes two Claw attacks and one Bite attack. While Bloodied, she makes three Claw attacks instead of two.", "Claw", "Bite")),
    "2 Claw, 1 Bite | 3 Claw?, 1 Bite");
  // Still swaps.
  for (const text of ["one Bite attack instead of one attack", "one Bite attack instead of one"]) {
    const swap = read(`She makes two Claw attacks. She can make ${text}.`, "Claw", "Bite");
    assert.equal(show(swap), "2 Claw", text);
    assert.deepEqual(swap.swaps, [{ max: 1, items: ["Bite"], for: null }], text);
  }
  assert.equal(read("She makes two Claw attacks. She can make two Bite attacks instead of one.", "Claw", "Bite").status, "partial");
  // Two clauses in one sentence: not two Claws and a Spit on top.
  for (const text of ["It makes two Claw attacks, and it can use Spit instead of one attack.", "It makes two Claw attacks and can use Spit instead of one attack."]) {
    assert.notEqual(read(text, "Claw", "*Spit").status, "read", text);
  }
  assert.equal(read("She makes two Claw attacks. She can use Spit instead of one attack.", "Claw", "*Spit").swaps.length, 1);
  assert.equal(read("She makes two Claw attacks. She can make a Bite attack instead of one Claw attack.", "Claw", "Bite").swaps.length, 1);
});

test("parts that don't add up to the stated total are not passed off as read", () => {
  assert.equal(read("She attacks three times: twice with her Claw.", "Claw", "Bite").status, "partial");
  assert.equal(read("She makes four attacks: two with her Claw and one with her Bite.", "Claw", "Bite").status, "partial");
  assert.equal(read("She makes three attacks: two with her Claw and one with her Bite.", "Claw", "Bite").status, "read");
  assert.equal(read("It attacks twice with its Claw and once with its Halberd.", "Claw").status, "partial");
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
