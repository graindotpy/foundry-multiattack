import test from "node:test";
import assert from "node:assert/strict";
import { classify, isPassive } from "../scripts/features.mjs";
import { baseName, plainText } from "../scripts/text.mjs";

const when = (description, creature = "Abomination", extra = {}) => classify({ name: "Test", description: `<p>${description}</p>`, ...extra }, creature).when.join(" ");

test("auras: whose turn is it?", () => {
  const corpse = classify({ name: "Reeking Corpse", description: "<p>The abomination emits an aura of toxic rot in a 20-foot @variantrule[Emanation|XPHB]{Emanation}. Constitution Saving Throw: DC 16, any creature that starts its turn in the Emanation. Failure: 14 ([[/damage 4d6 type=poison]]) damage.</p>", activations: [""] }, "Abomination");
  assert.deepEqual(corpse, { when: ["nearStart"], range: 20, whom: "all" });
  assert.equal(when("At the end of each of Lana'thel's turns, each creature in a 20-foot Emanation originating from her takes 9 (2d8) damage.", "Blood-Queen Lana'thel"), "turnEnd");
  assert.equal(when("At the start of each of the balor's turns, each creature within 5 feet of it takes 10 (3d6) fire damage. A creature that touches the balor or hits it with a melee attack takes 10 damage.", "Balor"), "turnStart hurt");
  assert.equal(when("At the start of Rotface's first turn, the pool is 10 feet wide. At the start of each of Rotface's subsequent turns, it grows.", "Rotface"), "turnStart");
  assert.equal(when("Constitution Saving Throw: DC 10, any creature (other than a ghast) that starts its turn in a 5-foot Emanation originating from the ghast.", "Ghast"), "nearStart");
});

test("auras: whose side is it?", () => {
  const whom = (description) => { const read = classify({ name: "Test", description }, "Abomination"); assert.match(read.when.join(), /near/, description); return read.whom; };
  for (const text of ["Any creature that starts its turn within 10 feet of the abomination takes 5 damage.",
    "Each creature that ends its turn in the Emanation takes 5 damage.",
    "Any creature other than an undead that starts its turn within 10 feet takes 5 damage.",
    "At the start of each creature's turn, it takes 5 damage.",
    "Any creature that starts its turn within 10 feet of the abomination takes 5 damage. Its allies regain 5 Hit Points.",
    "Any creature, including its allies, that starts its turn within 10 feet of the abomination takes 5 damage.",
    "Each creature within 10 feet of the abomination or one of its allies that starts its turn there takes 5 damage.",
    "When an enemy dies, any creature that starts its turn within 10 feet takes 5 damage.",
    "Any creature that does not have an ally within 5 feet when it starts its turn takes 5 damage.",
    "Any non-hostile creature that starts its turn within 10 feet takes 5 damage."]) assert.equal(whom(text), "all", text);
  for (const text of ["Any enemy that starts its turn within 10 feet of the abomination takes 5 damage.",
    "Each hostile creature that ends its turn within 10 feet takes 5 damage.",
    "Any creature hostile to the abomination that starts its turn within 10 feet takes 5 damage.",
    "Any creature other than its allies that starts its turn within 10 feet takes 5 damage.",
    "Any creature that isn't an ally and starts its turn within 10 feet takes 5 damage.",
    "Enemies that start their turn within 10 feet take 5 damage.",
    "At the start of each enemy's turn, it takes 5 damage."]) assert.equal(whom(text), "enemies", text);
  assert.equal(whom("Each ally that starts its turn within 10 feet of the abomination regains 5 Hit Points."), "allies");
  assert.equal(whom("Any enemy that starts its turn within 10 feet takes 5 damage. Any creature that ends its turn there is Poisoned."), "all");
});

test("a target's own turns are not the creature's", () => {
  assert.equal(when("The target repeats the save at the end of each of its turns."), "first");
  assert.equal(when("Failure: the target is Poisoned until the start of its next turn."), "first");
});

test("being hurt and dying", () => {
  assert.equal(when("A creature that hits the horror with a melee attack roll takes 7 (2d6) Poison damage.", "Pustulating Horror"), "hurt");
  assert.equal(when("Whenever the golem is subjected to fire damage, it takes no damage and regains hit points.", "Iron Golem"), "hurt");
  assert.equal(when("The horror explodes when it dies. Constitution Saving Throw: DC 15, each creature in a 15-foot Emanation.", "Pustulating Horror"), "death");
  assert.equal(when("If damage reduces the crypt fiend to 0 Hit Points, it makes a Constitution saving throw (DC 5 plus the damage taken).", "Nerubian Crypt Fiend"), "death");
  assert.equal(when("The hag has a bag. The bag turns to dust if it is reduced to 0 Hit Points.", "Night Hag"), "first");
});

test("saving throws and attacks", () => {
  assert.equal(when("The mage has Advantage on saving throws against spells.", "Mage"), "save");
  assert.equal(when("If the wyrm fails a saving throw, it can choose to succeed instead.", "Frost Wyrm"), "save");
  assert.equal(when("The dog has Advantage on an attack roll against a creature if at least one of its allies is within 5 feet of the creature.", "Dog"), "turn");
  assert.equal(when("If the boar moves at least 20 feet straight toward a creature and then hits it with a tusk attack on the same turn, the target takes an extra 7 damage.", "Boar"), "turn");
  assert.equal(when("While Bloodied, the berserker has Advantage on attack rolls.", "Berserker"), "turn bloodied");
});

test("everything else is told once", () => {
  assert.equal(when("The gargoyle can hold its breath for 15 minutes.", "Gargoyle"), "first");
  assert.equal(when(""), "first");
});

test("an activation set on the item counts when the text says nothing", () => {
  assert.equal(when("The room shakes.", "Boss", { activations: ["turnStart"] }), "turnStart");
});

test("a note about automation is not a rule", () => {
  assert.equal(when("The room is cold. Automation: rolled for you when it dies."), "first");
});

test("features with a button of their own need no prompt", () => {
  const feat = (name, ...activations) => ({ type: "feat", name, activations });
  assert.equal(isPassive(feat("Reeking Corpse", "")), true);
  assert.equal(isPassive(feat("Pack Tactics")), true);
  assert.equal(isPassive(feat("Plague Stench", "special")), true);
  for (const type of ["action", "bonus", "reaction", "legendary", "lair", "mythic"]) assert.equal(isPassive(feat("X", type)), false);
  for (const name of ["Multiattack", "Multiattack (Phase 2)", "Legendary Actions", "Spellcasting"]) assert.equal(isPassive(feat(name)), false);
  assert.equal(isPassive({ type: "weapon", name: "Claw", activations: [] }), false);
});

test("text and names", () => {
  assert.equal(plainText("<p>Hits for 7 ([[/damage 2d6 type=poison]]) damage &amp; more.</p><p>Next</p>"), "Hits for 7 (2d6) damage & more. Next");
  assert.equal(baseName("Throw Flesh (Recharge 5–6)"), "throw flesh");
  assert.equal(baseName("+1 Greatsword"), "greatsword");
});
