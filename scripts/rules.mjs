/** The module's other decisions, with no Foundry in here, so `node --test` can cover them. */

/* ---- Distance ---- */

/** A token's footprint in pixels, where its data says it is. While a token moves, only the source holds the destination. */
export function footprint(token, gridSize) {
  const { x, y } = token._source ?? token;
  return { x, y, width: token.width * gridSize, height: token.height * gridSize };
}

/** Distance between two footprints, edge to edge, in the scene's units. Neighbouring squares are one square apart. */
export function feetBetween(a, b, { size, distance }) {
  const dx = Math.max(0, b.x - (a.x + a.width), a.x - (b.x + b.width));
  const dy = Math.max(0, b.y - (a.y + a.height), a.y - (b.y + b.height));
  return (Math.round(Math.max(dx, dy) / size) + 1) * distance;
}

/* ---- What a creature did this turn ---- */

/**
 * One entry is { m: message id, i: item id, r?: the attack roll made from that card, o?: true when the item isn't
 * part of the multiattack }.
 * Using an attack posts a card and then a roll made from that card: together they are one attack. A second roll from
 * the same card, or a roll without a card, is another attack.
 */
export function addUse(used, { type, message, origin, item, other = false }) {
  if (used.some((entry) => entry.m === message || entry.r === message)) return used;
  if (type === "attack" && origin) {
    const card = used.find((entry) => entry.m === origin && !entry.r);
    if (card) return used.map((entry) => (entry === card ? { ...entry, r: message } : entry));
  }
  return [...used, { m: message, i: item, ...(type === "attack" ? { r: message } : {}), ...(other ? { o: true } : {}) }];
}

/**
 * The uses that still stand: deleting the card or the roll of a mistaken attack gives it back. Rolling again from a card
 * whose roll was deleted is then a new use.
 */
export const standing = (used, exists) => used.filter((entry) => exists(entry.m) && (!entry.r || exists(entry.r)));

/** The multiattack's own attacks in order, and whether the creature's action went to something else instead. */
export function tally(used) {
  return { items: used.filter((entry) => !entry.o).map((entry) => entry.i), elsewhere: !!used[0]?.o };
}

/** Kinds of use that never take the action. */
const NOT_THE_ACTION = new Set(["bonus", "reaction", "reactiondamage", "reactionmanual", "legendary", "lair", "mythic"]);

/**
 * Whether a use counts, and as which item.
 * @param {{id, isSpell, casterId, attackItem: boolean, activation: string, activityType: string}} use
 * @param {Set<string>} planned  the ids in the multiattack
 * @param {string[]} casters     the ids of features named Spellcasting
 * @returns {{item: string, other: boolean}|null}
 */
export function countUse(use, planned, casters = []) {
  if (NOT_THE_ACTION.has(use.activation)) return null;
  // A weapon can have a second activity, such as the save its poison calls for. Only its attack is an attack.
  if (use.attackItem && use.activityType !== "attack") return null;
  const item = plannedId(use, planned, casters);
  if (item) return { item, other: false };
  return use.activation === "action" ? { item: use.id, other: true } : null;
}

/** The multiattack entry an item stands for: itself or, for a spell, the feature that casts it. */
export function plannedId({ id, isSpell, casterId }, planned, casters = []) {
  if (planned.has(id)) return id;
  if (!isSpell) return null;
  if (casterId && planned.has(casterId)) return casterId;
  return casterId ? null : casters.find((caster) => planned.has(caster)) ?? null;
}

/* ---- Event prompts ---- */

/** Puts the same feature of several copies of a creature together, so ten ghouls make one note. */
export function groupNotes(notes) {
  const groups = new Map();
  for (const note of notes) {
    const key = [note.moment, note.actorKey, note.itemId, note.other ?? ""].join("|");
    const group = groups.get(key);
    if (!group) groups.set(key, { ...note, names: [note.name] });
    else group.names.push(note.name);
  }
  return [...groups.values()].map(({ name, ...group }) => ({ ...group, names: countNames(group.names) }));
}

/** ["Ghoul", "Ghoul", "Ghast"] is "Ghoul (2), Ghast". */
export function countNames(names) {
  const counts = new Map();
  for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1);
  return [...counts].map(([name, n]) => (n > 1 ? `${name} (${n})` : name)).join(", ");
}

/** The moments a loss of hit points brings: a hit, falling to half, falling to 0. */
export function hurtMoments({ before, after, max }) {
  const moments = ["hurt"];
  if (before > max / 2 && after <= max / 2 && after > 0) moments.push("bloodied");
  if (before > 0 && after <= 0) moments.push("death");
  return moments;
}

/**
 * Whether a creature is dead, not just down. Characters (and NPCs marked as important) lie at 0 hit points until a third
 * failed death save. Any other NPC dies at 0, unless it was knocked unconscious.
 */
export function isDead({ type, important = false, hp, failures = 0, statuses }) {
  if (statuses?.has("dead")) return true;
  if ((hp ?? 1) > 0) return false;
  return type === "character" || important ? failures >= 3 : !statuses?.has("unconscious");
}

/** Whether a feature about "all" creatures, "enemies" or "allies" is about a creature on this side. */
export const concerns = (whom, sameSide) => (whom === "enemies" ? !sameSide : whom === "allies" ? sameSide : true);

/** The moments to show a feature at: the GM's own choice, or what was read from its text. */
export function momentsOf(read, choice) {
  const picked = choice?.when && choice.when !== "auto";
  return { when: picked ? [choice.when] : read.when, range: choice?.range || read.range || null, whom: read.whom ?? "all" };
}
