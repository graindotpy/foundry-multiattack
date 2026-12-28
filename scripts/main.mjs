/**
 * [Grainserver] Monster Prompts
 * Whispers the GM what a monster can do and what to remember, when it matters, and marks the attacks its multiattack
 * still allows on Argon's bar. Only the active GM's client sends whispers and counts attacks. It never changes a
 * creature's hit points, uses or effects.
 */
import { refresh, watchArgon } from "./argon.mjs";
import { eventCard, turnCard, whisper } from "./cards.mjs";
import { openEditor, save } from "./editor.mjs";
import { MOD, baseActor, castersOf, combatOf, featuresOf, isMonster, matchOf, multiattacksOf, plannedIds, usedThisTurn } from "./model.mjs";
import { addUse, concerns, countUse, feetBetween, footprint, groupNotes, hurtMoments, isDead } from "./rules.mjs";

const SETTINGS = ["multiattack", "highlight", "turns", "events"];
const isActiveGM = () => game.user === game.users.activeGM;
const setting = (key) => game.settings.get(MOD, key);

Hooks.once("init", () => {
  for (const key of SETTINGS) {
    game.settings.register(MOD, key, {
      name: `GSMA.Settings.${key}.Name`, hint: `GSMA.Settings.${key}.Hint`, scope: "world", config: true, type: Boolean, default: true,
      onChange: () => refresh()
    });
  }
});

Hooks.once("ready", () => {
  for (const combat of game.combats) lastTurn.set(combat.id, combat.combatant?.id);
  game.modules.get(MOD).api = {
    /** What was read from a creature's sheet or set by the GM: { multiattacks, features }. */
    read: (actor) => ({
      multiattacks: multiattacksOf(actor).map(({ plan, label, wording }) => ({ ...plan, label, wording })),
      features: featuresOf(actor).map(({ item, when, range, choice, automated }) => ({ id: item.id, name: item.name, when, range, chosen: !!choice, automated }))
    }),
    /** Reads the multiattack from this text instead of the sheet. An empty text goes back to the sheet. */
    setWording: (actor, wording) => save(actor, { multiattack: { wording: String(wording ?? "").trim(), off: false } }),
    /** When a feature is shown: { when: one of the moments, "auto" or "never", range: feet }. */
    setFeature: (actor, itemId, { when = "auto", range = null } = {}) => save(actor, {
      features: { ...foundry.utils.deepClone(baseActor(actor).flags[MOD]?.features ?? {}), [itemId]: { when, range } }
    }),
    edit: openEditor
  };
  if (game.user.isGM) watchArgon();
});

/* ---- Turns ---- */

// Whose turn it was, for each encounter, so it's known who just finished.
const lastTurn = new Map();
Hooks.on("deleteCombat", (combat) => {
  lastTurn.delete(combat.id);
  for (const key of hurtShown.keys()) if (key.startsWith(`${combat.id}|`)) hurtShown.delete(key);
});

Hooks.on("updateCombat", (combat, changed, options) => {
  if (!("turn" in changed) && !("round" in changed)) return;
  const ended = combat.combatants.get(lastTurn.get(combat.id));
  lastTurn.set(combat.id, combat.combatant?.id);
  // Going back a turn is a correction, so it says nothing.
  if (!isActiveGM() || !combat.started || (options?.direction ?? 1) < 0) return;
  const starting = "round" in changed && combat.round <= 1;
  const started = combat.combatant;
  if (!starting && ended?.id === started?.id && !("round" in changed)) return;
  queue(() => onTurn(combat, { ended: starting ? null : ended, started, round: combat.round }));
});

const isUp = (combatant) => !!combatant?.actor && !combatant.defeated && (combatant.actor.system.attributes?.hp?.value ?? 1) > 0;
/** An aura is about whoever is down as well: only the dead are left out, and an NPC the GM marked as defeated. */
const isGone = ({ actor, defeated }) => (defeated && actor.type !== "character") || isDead({ type: actor.type, important: actor.system.traits?.important,
  hp: actor.system.attributes?.hp?.value, failures: actor.system.attributes?.death?.failure, statuses: actor.statuses });

async function onTurn(combat, { ended, started, round }) {
  if (setting("events")) {
    const notes = [];
    if (isUp(ended) && isMonster(ended.actor)) notes.push(...notesFor(ended.actor, ["turnEnd"], { name: ended.name }));
    notes.push(...nearNotes(combat, ended, "nearEnd"), ...nearNotes(combat, started, "nearStart"));
    if (notes.length) await whisper(await eventCard(groupNotes(notes)), { actor: notes[0].item.actor, kind: "event" });
  }
  if (!isUp(started) || !isMonster(started.actor)) return;
  const id = baseActor(started.actor).id;
  const met = combat.flags[MOD]?.met?.[id];
  const card = await turnCard(started.actor, {
    name: started.name, multiattack: setting("multiattack"), features: setting("turns"), first: met === undefined, repeat: met === round,
    turn: { combat: combat.id, combatant: started.id, round }
  });
  if (met !== round && game.combats.has(combat.id)) await combat.update({ [`flags.${MOD}.met.${id}`]: round });
  if (card) await whisper(card, { token: started.token, actor: started.actor, kind: "turn" });
}

/** The creature's features for these moments, as notes. What ICC Automation rolls by itself is left to it. */
function notesFor(actor, moments, { name, other = null, applies = () => true }) {
  return featuresOf(actor).filter((feature) => !feature.automated).flatMap((feature) => moments
    .filter((moment) => feature.when.includes(moment) && applies(feature))
    .map((moment) => ({ moment, name, other, item: feature.item, itemId: feature.item.id, actorKey: baseActor(actor).id })));
}

/** Auras and the like: another creature starts or ends its turn near a monster. */
function nearNotes(combat, mover, moment) {
  if (!mover?.actor || isGone(mover)) return [];
  return combat.combatants.contents.flatMap((holder) => {
    if (holder === mover || !isUp(holder) || !isMonster(holder.actor)) return [];
    // "Any creature" is its own side too: the GM decides who is really affected.
    const sameSide = holder.token?.disposition === mover.token?.disposition;
    return notesFor(holder.actor, [moment], { name: holder.name, other: mover.name, applies: ({ range, whom }) => concerns(whom, sameSide) && within(holder.token, mover.token, range) });
  });
}

/** Whether two tokens are this close. Without a range or a shared map, better one prompt too many. */
function within(a, b, range) {
  if (!range || !a?.parent || a.parent !== b?.parent) return true;
  const { size, distance } = a.parent.grid;
  return feetBetween(footprint(a, size), footprint(b, size), { size, distance }) <= range;
}

/* ---- Hit points and saving throws ---- */

let gathered = [];
let gathering = null;
const hurtShown = new Map(); // "combat|actor|item" to the round it was last shown in

/** Waits a moment, so damage to a whole group makes one whisper. */
function gather(notes) {
  if (!notes.length) return;
  gathered.push(...notes);
  gathering ??= setTimeout(() => {
    const all = gathered;
    gathered = [];
    gathering = null;
    queue(async () => whisper(await eventCard(groupNotes(all)), { actor: all[0].item.actor, kind: "event" }));
  }, 250);
}

const combatantOf = (actor) => {
  for (const combat of game.combats) {
    const combatant = combat.started && combat.combatants.find((entry) => entry.actor?.uuid === actor.uuid);
    if (combatant) return { combat, combatant };
  }
  return null;
};

Hooks.on("dnd5e.damageActor", (actor, changes) => {
  if (!isActiveGM() || !setting("events") || !isMonster(actor)) return;
  const found = combatantOf(actor);
  if (!found) return;
  const { value, max, effectiveMax } = actor.system.attributes.hp;
  const moments = hurtMoments({ before: value - (changes.hp ?? 0), after: value, max: effectiveMax ?? max });
  gather(notesFor(actor, moments, { name: found.combatant.name }).filter((note) => {
    if (note.moment !== "hurt") return true;
    // Once a round is enough for "whoever hits it takes damage".
    const key = [found.combat.id, actor.uuid, note.itemId].join("|");
    if (hurtShown.get(key) === found.combat.round) return false;
    hurtShown.set(key, found.combat.round);
    return true;
  }));
});

// Fires only for whoever rolls, as the roll's window opens: the moment to remember advantage.
Hooks.on("dnd5e.preRollSavingThrow", (config) => {
  const actor = config.subject;
  if (!game.user.isGM || !setting("events") || !isMonster(actor)) return;
  const found = combatantOf(actor);
  if (found) gather(notesFor(actor, ["save"], { name: found.combatant.name }));
});

/* ---- Counting the multiattack ---- */

Hooks.on("createChatMessage", (message) => {
  if (!isActiveGM() || !["usage", "attack"].includes(message.type)) return;
  const actor = message.getAssociatedActor?.();
  if (!isMonster(actor) || !combatOf(actor)) return;
  const item = message.getAssociatedItem?.();
  const activity = message.getAssociatedActivity?.();
  if (!item || !activity || /\bmultiattack\b/i.test(item.name)) return;
  const use = {
    ...matchOf(item), activityType: activity.type, activation: activity.activation?.type ?? "",
    attackItem: [...(item.system.activities ?? [])].some((entry) => entry.type === "attack")
  };
  const counted = countUse(use, plannedIds(multiattacksOf(actor)), castersOf(actor));
  if (!counted) return;
  const origin = message.type === "attack" ? message.getOriginatingMessage?.() : null;
  queue(async () => {
    const combat = combatOf(actor);
    if (!combat) return;
    const used = usedThisTurn(combat);
    const next = addUse(used, { type: message.type, message: message.id, origin: origin && origin !== message ? origin.id : null, ...counted });
    if (next !== used) await setUsed(combat, next);
  });
});

const setUsed = (combat, used) => combat.update({ [`flags.${MOD}.turn`]: { combatant: combat.combatant.id, round: combat.round, used } });

/* ---- The buttons on the cards ---- */

const ACTIONS = {
  use: async ({ uuid }, event) => (await fromUuid(uuid))?.use({ event }),
  edit: async ({ uuid }) => {
    const actor = await fromUuid(uuid);
    if (actor) openEditor(actor);
  },
  notes: async ({ uuid }) => {
    const actor = await fromUuid(uuid);
    if (actor) game.modules.get("grainserver-monster-notes")?.api?.open?.(actor);
  },
  // Only for the turn the card was sent for: an old card must not clear another creature's count.
  reset: async ({ combat: id, combatant, round }) => {
    const combat = game.combats.get(id);
    if (combat?.combatant?.id === combatant && combat.round === Number(round)) await queue(() => setUsed(combat, []));
  }
};

Hooks.on("renderChatMessageHTML", (message, html) => {
  // The buttons act with the GM's rights, so only on cards that a GM's client sent.
  if (!message.flags[MOD]?.card || !message.author?.isGM || !game.user.isGM) return;
  for (const element of html.querySelectorAll("[data-gsma]")) {
    element.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      ACTIONS[element.dataset.gsma]?.(element.dataset, event);
    });
  }
});

/* ---- The sheet's menu ---- */

Hooks.on("getHeaderControlsApplicationV2", (app, controls) => {
  const actor = app.document;
  if (!game.user.isGM || actor?.documentName !== "Actor" || !isMonster(actor) || controls.some((control) => control.action === "gsmaEdit")) return;
  controls.push({ action: "gsmaEdit", icon: "fa-solid fa-comment-dots", label: "GSMA.Menu", onClick: () => openEditor(actor) });
});

/* ---- One thing at a time ---- */

let last = Promise.resolve();
function queue(task) {
  last = last.then(task).catch((error) => console.error(`${MOD} |`, error));
  return last;
}
