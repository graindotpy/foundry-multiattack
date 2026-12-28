/**
 * Working out when a GM needs to be told about a feature that isn't an action, from its wording. No Foundry in here.
 */
import { baseName, plainText } from "./text.mjs";

/**
 * The moments a feature can be shown at:
 * - turnStart, turnEnd: when the creature's own turn starts or ends
 * - turn: on each of its turns, because it changes what the creature does
 * - nearStart, nearEnd: when another creature starts or ends its turn within `range` feet
 * - hurt: when it loses hit points; bloodied: when it falls to half or fewer; death: when it drops to 0
 * - save: when it makes a saving throw
 * - first: once, on its first turn
 * - never
 */
export const MOMENTS = ["turnStart", "turnEnd", "turn", "nearStart", "nearEnd", "hurt", "bloodied", "death", "save", "first", "never"];

/** Activations that put a feature on a button of its own, so it needs no prompt. */
const BUTTONS = new Set(["action", "bonus", "reaction", "reactiondamage", "reactionmanual", "legendary", "lair", "mythic", "crew"]);

const SOMEONE = "(?:creatures?|enem(?:y|ies)|targets?|humanoids?|characters?|players?|all(?:y|ies)|beasts?|undead|anyone|everyone|opponents?|foes?|hostiles?)";

/** Whether an item is a feature worth a prompt: not a button of its own, not Multiattack, not a list of legendary actions. */
export function isPassive(item) {
  if (item.type !== "feat" || /\bmultiattack\b/i.test(item.name)) return false;
  if (/^(legendary actions?|lair actions?|regional effects?|mythic actions?|(innate )?spellcasting|reactions?|bonus actions?|actions?)\b/i.test(baseName(item.name))) return false;
  return !(item.activations ?? []).some((type) => BUTTONS.has(type));
}

/**
 * When to show a feature.
 * @param {{name: string, description: string, activations?: string[], range?: number}} feature
 * @param {string} [creature]  The creature's name: "the abomination" in its own text is itself.
 * @returns {{when: string[], range: number|null, whom: "all"|"enemies"|"allies"}}  `whom` is whose turns nearStart and nearEnd are about.
 */
export function classify(feature, creature = "") {
  // What's in brackets never decides anything, and "any creature (other than a mephit) that…" reads worse with it.
  const text = plainText(feature.description).toLowerCase().replace(/\s*\([^()]*\)/g, "").replace(/\bautomation:.*$/, "");
  const self = selfPattern(creature);
  const when = new Set();
  const whom = new Set();
  let range = null;

  for (const sentence of text.split(/(?<=[.!?])\s+/)) {
    const about = (index) => subject(sentence.slice(0, index), self);

    // Whose turn starts or ends? "Any creature that starts its turn within 5 feet" is someone else's.
    for (const match of sentence.matchAll(/\b(starts?|begins?|ends?) (?:its|their|his|her|a|the) turns?\b/g)) {
      const start = !match[1].startsWith("end");
      if (about(match.index) === "other") {
        when.add(start ? "nearStart" : "nearEnd");
        whom.add(sideOf(sentence.slice(0, match.index)));
      }
      else if (start) when.add("turnStart");
      // "It takes damage if it ends its turn inside an object" is a warning for the turn, not a thing that happens.
      else when.add(/\bif [^.,]*$/.test(sentence.slice(0, match.index)) ? "turn" : "turnEnd");
    }
    for (const match of sentence.matchAll(/\b(start|beginning|end) of (?:each of |every one of )?(its|their|his|her|the monster's|(?:the |a |an |another |any |each |every |that )?[\w' -]*?'s?) (?:first |next |subsequent |own |other )*turns?\b/g)) {
      const start = match[1] !== "end";
      const owner = match[2];
      const before = sentence.slice(0, match.index);
      if (/\b(until|before) the $|\bby the $/.test(before)) continue; // how long something lasts, not when it happens
      if (/^(?:a|an|another|any|each|every|that|the) /.test(owner) && !self.test(owner)) {
        if (new RegExp(`\\b${SOMEONE}`).test(owner.replace(/'s?$/, ""))) {
          when.add(start ? "nearStart" : "nearEnd");
          whom.add(sideOf(owner));
        }
        continue;
      }
      // "The target repeats the save at the end of each of its turns" is the target's business.
      const possessive = /^(?:its|their|his|her)$/.test(owner);
      if (possessive && (about(match.index) === "other" || /\brepeat|\bsav(?:e|ing throw) (?:again )?at the $/.test(before))) continue;
      when.add(start ? "turnStart" : "turnEnd");
    }
    const me = `(?:it|he|she|${self.source})`;
    const thing = /\b(?:weapon|ammunition|rope|bag|object|penalty)\b/.test(sentence); // "it is destroyed" is then the thing
    if (new RegExp(`(?<!until )\\b${thing ? self.source : me}(?: that)? (?:dies|is (?:killed|destroyed|slain))\\b`).test(sentence)
      || new RegExp(`\\b${me}\\b[^.,]{0,40}\\b(?:drops?|(?:is|be) reduced|falls?) to 0 (?:hit points|hp)\\b`).test(sentence) && !thing
      || new RegExp(`\\breduces? ${me} to 0 (?:hit points|hp)\\b`).test(sentence)) when.add("death");
    if (/\bbloodied\b(?! (?:creature|target|enem|ally|allies))|\bhalf (?:of )?(?:its|his|her|their)(?: maximum| total)? (?:hit points|hp)|\b\d+ (?:hit points|hp) or (?:fewer|less|lower)|\bbelow half\b/.test(sentence)
      && !new RegExp(`\\b(?:against|any|each|a) [^.]*\\b${SOMEONE}[^.]*\\b(?:is bloodied|half|or fewer)`).test(sentence)) when.add("bloodied");
    // Being hurt: "a creature that hits it", "whenever it takes fire damage". Not "if it moves 20 feet and then hits it".
    const struck = new RegExp(`\\b(?:touch(?:es)?|hits?|damages?|strikes?) (?:or (?:hits?|touch(?:es)?) )?${me}\\b(?! scores)`).exec(sentence);
    if ((struck && about(struck.index) !== "self" && !new RegExp(`${me} (?:moves|surprises)\\b`).test(sentence))
      || new RegExp(`\\b(?:when|whenever|if|(?:each|any|every|the first) time)\\b[^.,]*\\b${me} (?:would )?(?:takes?|is (?:hit|dealt|subjected to [\\w ]*damage|damaged))\\b(?![^.,]* to 0 )`).test(sentence)
      || new RegExp(`\\b${me} takes only half\\b`).test(sentence)) when.add("hurt");
    if (/\badvantage on (?:[\w', ]+ )?sav(?:es|ing throws?)\b|\bfails? a sav|\bmake (?:a|any) [\w ]*saving throw to take only half\b|\bbonus to (?:all |its )?saving throws\b|\bsucceeds on saving throws\b/.test(sentence)
      && subject(sentence.split(/\b(?:dis)?advantage\b/)[0], self) !== "other") when.add("save");
    if (/\bon a hit\b(?! points)|\b(?:hits?|attacks?) (?:a|an|the|any|one) |\battack rolls?\b(?! (?:of spells |made )?(?:against (?:it|the monster)|automatically))|\bwhen(?:ever)? (?:it|the monster)\b[^.]*\bhits?\b(?! points)|\bonce per turn\b|\bon (?:each of )?(?:its|his|her|their) turns?\b|\bfirst (?:turn|round)\b|\bopportunity attacks?\b|\bextra (?:damage|attack)\b/.test(sentence)
      && subject(sentence.split(/\battack|\bhit/)[0], self) !== "other") when.add("turn");
    // "If it moves 20 feet straight toward a creature and then hits it", "if it surprises a creature and hits it"
    if (new RegExp(`\\b${me} (?:moves|surprises|charges)\\b[^.]*\\bhits?\\b`).test(sentence)) when.add("turn");
  }

  for (const type of feature.activations ?? []) {
    if (type === "turnStart" && !when.has("nearStart")) when.add("turnStart");
    if (type === "turnEnd" && !when.has("nearEnd")) when.add("turnEnd");
  }
  if (when.has("nearStart") || when.has("nearEnd")) range = readRange(text) ?? feature.range ?? null;
  // Told at the very moment it matters, so not on every turn as well.
  if (when.size > 1 && ["turnStart", "turnEnd", "nearStart", "nearEnd", "hurt", "death"].some((moment) => when.has(moment))) when.delete("turn");
  if (!when.size) when.add("first");
  return { when: MOMENTS.filter((moment) => when.has(moment)), range, whom: whom.size === 1 ? [...whom][0] : "all" };
}

function selfPattern(creature) {
  const words = baseName(creature).split(" ").filter(Boolean);
  // A statblock often shortens its own name: "Plague Abomination" is "the abomination".
  const endings = words.map((_, index) => words.slice(index).join(" "));
  const names = ["monster", ...endings, words[0]].filter((name) => name && name.length > 2 && !/^(?:the|of)\b/.test(name));
  return new RegExp(`\\b(?:the |this )?(?:${[...new Set(names)].map((name) => name.replace(/[^\w ]/g, ".")).join("|")})\\b`);
}

/** Who a piece of a sentence is about: "self", "other", or null when it only says "it". */
function subject(before, self) {
  const last = (pattern) => [...before.matchAll(new RegExp(pattern, "g"))].at(-1)?.index ?? -1;
  const other = last(`\\b(?:any|each|every|a|an|another|other|the|that|those|all|if a|one)(?: [\\w-]+)* ${SOMEONE}\\b|\\b(?:any|each|every) [\\w -]+? (?:that|who)\\b|\\b(?:anyone|everyone|enemies|creatures)\\b`);
  const own = last(self.source);
  if (other === -1 && own === -1) return null;
  if (other === -1) return "self";
  // "Each creature within 5 feet of the monster" is still about the creature.
  if (own > other && !/\b(?:of|from|to|by|near|around|against|with|at|see|sees|hear|hears) $/.test(before.slice(0, own))) return "self";
  return "other";
}

/**
 * Which side the creature in these words is on, seen from the monster: "any enemy that" is not "any creature that".
 * Anything unclear is "all": that only adds a whisper, while a wrong side hides one.
 */
function sideOf(words) {
  // "Any creature other than its allies", "each creature that isn't an ally"
  if (/\b(?:other than|except(?: for)?|besides|(?:is|are)(?:n't| not)) (?:(?:an?|any|its|his|her|their|the monster's) )?(?:all(?:y|ies)|(?:allied|friendly) creatures?)\b/.test(words)) return "enemies";
  // Only "any enemy", "each hostile creature" and the like. "Including its allies" and "or one of its allies" are asides.
  const sides = [...words.matchAll(new RegExp(`(?:^|\\b(?:any|each|every|all|an?|another)(?: of (?:its|his|her|their))? )(?:[\\w-]+ ){0,2}?${SOMEONE}\\b(?: (?:that (?:is|are) )?(?:hostile|friendly|allied)\\b)?`, "g"))]
    .map(([who]) => (/\bnon-?/.test(who) ? "all"
      : /\b(?:enem|hostile|foe|opponent)/.test(who) ? "enemies"
        : /\b(?:all(?:y|ies)|allied|friendly)\b/.test(who) ? "allies" : "all"));
  return sides.length && sides.every((side) => side === sides[0]) ? sides[0] : "all";
}

function readRange(text) {
  const match = /\bwithin (\d+) ?-?(?:feet|foot|ft)|\b(\d+)[- ](?:feet|foot|ft)\.?[- ](?:radius|emanation|aura|sphere)|\b(\d+) ?(?:feet|ft)\.? of\b/.exec(text);
  return match ? Number(match[1] ?? match[2] ?? match[3]) : null;
}
