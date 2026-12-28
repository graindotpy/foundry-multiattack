/** Reading a creature: its multiattack, its features, and what is left of its turn. */
import { classify, isPassive } from "./features.mjs";
import { readMultiattack, remainingOf } from "./multiattack.mjs";
import { momentsOf, plannedId, standing, tally } from "./rules.mjs";

export const MOD = "grainserver-monster-prompts";
export const L = (key, data) => (data ? game.i18n.format(`GSMA.${key}`, data) : game.i18n.localize(`GSMA.${key}`));
export const esc = (text) => foundry.utils.escapeHTML(String(text ?? ""));

const activitiesOf = (item) => [...(item.system.activities ?? [])];

/** A monster the GM runs. A summoned or shared creature that a player controls is the player's. */
export const isMonster = (actor) => actor?.type === "npc" && !actor.hasPlayerOwner;

/** The actor in the sidebar, which every copy of a creature shares. What the GM sets is kept there. */
export const baseActor = (actor) => game.actors.get(actor.id) ?? actor;

const flagsOf = (actor) => baseActor(actor).flags?.[MOD] ?? {};

/** What the multiattack reader needs to know of each item. */
export function describeItems(actor) {
  return actor.items.map((item) => {
    const attacks = activitiesOf(item).filter((activity) => activity.type === "attack");
    return {
      id: item.id, name: item.name, type: item.type, cachedFor: item.flags.dnd5e?.cachedFor,
      weaponAttack: item.type === "weapon" && attacks.some((attack) => attack.activation?.type === "action"),
      kinds: [...new Set(attacks.map((attack) => attack.attack?.type?.value).filter(Boolean))]
    };
  });
}

export const multiattackItems = (actor) => actor.items.filter((item) => item.type !== "spell" && /\bmultiattack\b/i.test(item.name));

/**
 * The creature's multiattacks: usually one, or one for each phase or form.
 * @returns {{plan: object, item: Item|null, label: string, wording: string|null}[]}
 */
export function multiattacksOf(actor) {
  const { off, wording } = flagsOf(actor).multiattack ?? {};
  if (off) return [];
  const items = describeItems(actor);
  const found = multiattackItems(actor);
  if (wording) return [{ plan: readMultiattack(esc(wording), items), item: found[0] ?? null, label: "", wording }];
  return found.map((item) => ({
    plan: readMultiattack(item.system.description?.value ?? "", items), item, wording: null,
    label: found.length > 1 ? item.name.replace(/^multiattack\s*/i, "").replace(/^\((.*)\)$/, "$1") : ""
  }));
}

/** Whether ICC Automation already rolls this feature and tells the GM about it. */
function isAutomated(item) {
  if (!item.flags["icc-automation"]?.auto || !game.modules.get("icc-automation")?.active) return false;
  return game.settings.get("icc-automation", "enabled");
}

/** The creature's features that aren't actions, and when each one matters. */
export function featuresOf(actor) {
  const choices = flagsOf(actor).features ?? {};
  return actor.items.contents.sort((a, b) => a.sort - b.sort).flatMap((item) => {
    const activities = activitiesOf(item);
    const facts = { name: item.name, type: item.type, activations: activities.map((activity) => activity.activation?.type ?? "") };
    if (!isPassive(facts)) return [];
    const area = activities.map((activity) => Number(activity.target?.template?.size) || Number(activity.range?.value)).find(Boolean);
    const read = classify({ ...facts, description: item.system.description?.value ?? "", range: area ?? null }, actor.name);
    return [{ item, read, choice: choices[item.id] ?? null, automated: isAutomated(item), ...momentsOf(read, choices[item.id]) }];
  });
}

/* ---- The turn that's running ---- */

/** The started encounter in which it is this creature's turn. */
export const combatOf = (actor) => game.combats.find((combat) => combat.started && combat.combatant?.actor?.uuid === actor?.uuid) ?? null;

/** What was used this turn, without the uses whose chat messages were deleted. */
export function usedThisTurn(combat) {
  const turn = combat.flags[MOD]?.turn;
  if (!turn || turn.combatant !== combat.combatant?.id || turn.round !== combat.round) return [];
  return standing(turn.used ?? [], (id) => game.messages.has(id));
}

export const plannedIds = (multiattacks) => new Set(multiattacks.flatMap(({ plan }) => [...plan.options.flat(), ...plan.swaps].flatMap((entry) => entry.items)));

export const castersOf = (actor) => actor.items.filter((item) => item.type === "feat" && /\bspellcasting\b/i.test(item.name)).map((item) => item.id);

/** What the rules above need to know about an item to match it with the multiattack. */
export const matchOf = (item) => ({ id: item.id, isSpell: item.type === "spell", casterId: /Item\.(\w+)/.exec(item.flags.dnd5e?.cachedFor ?? "")?.[1] ?? null });

/**
 * What the multiattack still allows this turn, or null when there's nothing to say: not its turn, no multiattack that
 * could be read, or its action went to something else.
 * @returns {{find: (item: Item) => {n: number|null, swap: boolean, spent: boolean}|null}|null}
 */
export function allowance(actor) {
  if (!isMonster(actor)) return null;
  const combat = combatOf(actor);
  if (!combat) return null;
  const multiattacks = multiattacksOf(actor).filter(({ plan }) => plan.options.length);
  if (!multiattacks.length) return null;
  const { items, elsewhere } = tally(usedThisTurn(combat));
  if (elsewhere) return null;
  const { left } = remainingOf(multiattacks.map(({ plan }) => plan), items);
  const planned = plannedIds(multiattacks);
  const casters = castersOf(actor);
  return {
    find(item) {
      const id = plannedId(matchOf(item), planned, casters);
      if (!id) return null;
      const entry = left.get(id);
      if (!entry) return { n: 0, swap: false, spent: true };
      // A feature whose uses are gone can't be used, whatever the multiattack says.
      const uses = item.system.uses;
      if (uses?.max && !(uses.value > 0)) return { ...entry, n: 0, spent: true };
      return { ...entry, spent: false };
    }
  };
}
