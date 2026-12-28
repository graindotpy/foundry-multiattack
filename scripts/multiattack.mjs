/**
 * Reading a Multiattack description, and counting it down. No Foundry in here.
 *
 * A plan is { status, options, swaps, unmatched }:
 * - options: the ways the creature can take its multiattack. Each is a list of slots
 *   { n, items, attack, conditional }: n attacks (null for "as many as it likes"), each made with any of `items`.
 * - swaps: { max, items, for }: up to `max` attacks (null for any number) may be replaced with one of `items`. `for`
 *   limits which attacks can be replaced (null for any attack).
 * - status: "read", "partial" (something in the text wasn't understood) or "unread".
 */
import { baseName, markItems } from "./text.mjs";

const NUMBERS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12 };
const NUMBER = `(?:${Object.keys(NUMBERS).join("|")}|\\d+)`;
const TIMES = { once: 1, twice: 2, thrice: 3 };
const FILLER = new Set(["melee", "ranged", "weapon", "weapons", "spell", "other", "of", "its", "his", "her", "their", "the", "different",
  "additional", "more", "separate", "such", "or", "and", "extra", "single", "natural", "with"]);

/** "once", "twice", "three times" or a plain number. */
const COUNT = `(?:${Object.keys(TIMES).join("|")}|${NUMBER})`;

const toNumber = (word) => TIMES[word] ?? NUMBERS[word] ?? (/^\d+$/.test(word ?? "") ? Number(word) : null);

export function readMultiattack(html, items) {
  const usable = items.filter((item) => !/multiattack/i.test(item.name));
  const { text, refs } = markItems(html, usable);
  const context = { refs, items: usable, unmatched: [], partial: false };
  // "Spellcasting to cast Fireball" is about Fireball. "(A)" and "(B)" only number the choices.
  const clean = text.toLowerCase().replace(/\([a-z]\)/g, " ").replace(/§\d+§(\s*to cast\s*§)/g, "$1").replace(/\s+/g, " ");

  let options = [];
  const swaps = [];
  for (const sentence of clean.split(/(?<!\d)\.(?!\d)|;|\.\s/).map((part) => part.trim()).filter(Boolean)) {
    const { main, swap, trade, insteadOf } = readSwap(sentence, context);
    if (swap) swaps.push(swap);
    if (trade) options.push(...options.map((option) => tradeSlots(option, trade)).filter(Boolean));
    const ways = main ? readWays(main, context) : [];
    if (!ways.length) continue;
    const startsAnother = /^(or|otherwise|alternatively|if not|in [\w ]+ form)\b/.test(sentence)
      // "While bloodied, it makes three Claw attacks instead": not on top of the others. "Instead of" was read as a swap.
      || /\binstead\b/.test(main);
    if (!options.length) options = ways;
    else if (insteadOf) {
      // "Two Bite attacks instead of one" after two Claws: which attacks it is about is anyone's guess.
      const before = new Set(options.flat().flatMap((slot) => slot.items));
      if (!ways.flat().some((slot) => slot.items.some((id) => before.has(id)))) context.partial = true;
      options.push(...options.flatMap((option) => ways.map((way) => recount(option, way, insteadOf))));
    }
    else if (startsAnother) options.push(...ways);
    else options = options.flatMap((option) => ways.map((way) => [...option, ...way]));
  }
  options = options.map(mergeSlots).filter((option) => option.length);
  const status = !options.length ? "unread" : context.unmatched.length || context.partial ? "partial" : "read";
  return { status, options, swaps, unmatched: [...new Set(context.unmatched)] };
}

const refsIn = (text, { refs }) => [...new Set([...text.matchAll(/§(\d+)§/g)].flatMap((match) => refs[match[1]]))];

/**
 * "It makes three Claw attacks instead of two": more of the same, where "one Bite attack instead of one attack" is a
 * swap. The two counts have to belong together, with no other count or verb between them.
 */
const RAISED = new RegExp(`^(.*\\b(?:makes?|attacks?|strikes?) (${COUNT})\\b(?:(?!(?<!§)\\b(?:uses?|casts?|makes?|can|${COUNT})\\b)[^,])*?),?\\s*\\binstead of `
  + `(?:the |its |his |her |their )?(?:usual |normal )?(${COUNT})(?: times?| attacks?)?$`);

/** "It can replace one attack with X", "It can use X in place of one attack", "each of which it can replace with X". */
function readSwap(sentence, context) {
  const replace = /^(.*?)\breplac\w*\b(.*)$/.exec(sentence);
  if (replace) {
    const [, before, after] = replace;
    const each = /\b(each|any|either) of which\b/.test(before);
    const split = /^(.*?)\bwith\b(.*)$/.exec(after);
    if (!split) return { main: before };
    const items = refsIn(split[2], context);
    if (!items.length) {
      context.partial = true;
      return { main: before };
    }
    const target = refsIn(split[1], context);
    const swap = { max: each ? null : howMany(split[1]), items, for: target.length ? target : null };
    return { main: before.replace(/,?\s*\b(each|any|either) of which\b.*$/, ""), swap };
  }
  const raised = RAISED.exec(sentence);
  if (raised && toNumber(raised[2]) > toNumber(raised[3])) return { main: raised[1], insteadOf: toNumber(raised[3]) };
  const place = /^(.*?)\b(?:in place|instead) of\b(.*)$/.exec(sentence);
  if (place) {
    const items = refsIn(place[1], context);
    const target = refsIn(place[2], context);
    if (!items.length) {
      context.partial = true;
      return {};
    }
    const count = howMany(place[2]);
    // "One Tail attack in place of its two Claw attacks" gives up two attacks for one: that's another way to do it.
    if (count > 1 && target.length) return { trade: { items, for: target, count } };
    return { swap: { max: count, items, for: target.length ? target : null } };
  }
  return { main: sentence };
}

/** How many attacks a swap may replace: null for "any attack", "each attack" and "any number of attacks". */
function howMany(text) {
  const plain = text.replace(/§\d+§/g, " ");
  const word = new RegExp(`\\b(any|each|every|all|either|both|${NUMBER})\\b`).exec(plain)?.[1];
  if (!word) return 1;
  if (word === "any" && /\bany (one|single)\b/.test(plain)) return 1;
  if (word === "both") return 2;
  return toNumber(word);
}

/** The option with the attack that `way` counts anew made that often; `way` alone when the option has no such attack. */
function recount(option, way, before) {
  const slot = way.length === 1 && option.find((candidate) => candidate.n === before && sameSet(candidate.items, way[0].items));
  return slot ? option.map((candidate) => (candidate === slot ? way[0] : candidate)) : way;
}

function tradeSlots(option, { items, for: target, count }) {
  const slot = option.find((candidate) => candidate.n >= count && candidate.items.some((id) => target.includes(id)));
  if (!slot) return null;
  return [...option.map((candidate) => (candidate === slot ? { ...slot, n: slot.n - count } : candidate)), { n: 1, items, attack: true, conditional: false }];
}

/** The ways one sentence gives, split where "or" starts a new count or a new verb instead of another attack's name. */
function readWays(sentence, context) {
  // "If it has a shortsword drawn, it can also make a shortsword attack": the attack is after the comma.
  const lead = /^(?:if|while|when|whenever)\b[^,]*,(.*)$/.exec(sentence);
  const boundary = new RegExp(`,?\\s*-?\\s*\\bor (?=(?:(?:it|he|she|they|the [\\w' -]+?) )?(?:can |may |also )*(?:makes?|uses?|casts?|(?:attacks?|strikes?) (?:with|${COUNT})|${COUNT})\\b)`);
  const ways = [];
  for (const part of (lead?.[1] ?? sentence).split(boundary)) {
    const [does, condition] = part.split(/,?\s*\bif (?!(?:it can|able|available|possible|they can|he can|she can)\b)/);
    const conditional = !!lead || condition !== undefined;
    // "One more for each size it is above Medium (maximum of three)": up to three, and only sometimes.
    const [fixed, each] = splitForEach(does);
    const slots = readSlots(fixed, context).map((slot) => ({ ...slot, conditional }));
    if (each) slots.push(...readSlots(each.text, context).map((slot) => ({ ...slot, n: each.max, conditional: true })));
    if (slots.length) ways.push(slots);
  }
  return ways;
}

function splitForEach(text) {
  const match = new RegExp(`^(.*?)(?:,|\\band\\b)?\\s*((?:(?:it|he|she|they) )?(?:can |may )?(?:also )?(?:makes? )?(?:an|one) (?:additional|extra|more|other)\\b.*?)\\bfor (?:each|every)\\b(.*)$`).exec(text);
  if (!match) return [text, null];
  const max = new RegExp(`\\b(?:maximum|max|most|up to)\\b(?: of)? (${NUMBER})\\b`).exec(match[3]);
  return [match[1], { text: match[2], max: max ? toNumber(max[1]) : null }];
}

const TOKEN = new RegExp([
  "§(?<ref>\\d+)§",
  `(?<limit>(?:only|no more than|up to) ${NUMBER} of (?:which|them|these|those)|${NUMBER} of (?:which|them|these|those) (?:can|must|may)|(?:only|no more than|at most) (?:once|twice)(?= with\\b))`,
  "(?<any>\\d*d\\d+|as many|a number of|any number of)",
  `(?<times>\\b(?:once|twice|thrice|${NUMBER} times?)\\b)`,
  // "DC 14" and "10 feet" count nothing.
  `(?<number>(?<!\\bdc )\\b${NUMBER}\\b(?!-| ?(?:feet|foot|ft|hit|hours?|minutes?|rounds?)\\b))`,
  "(?<article>\\ban?\\b(?=\\s*§\\d+§))",
  // "Strikes twice" is an attack; any other strike is a name or a turn of phrase.
  `(?<attack>\\battacks?\\b|\\bstrikes?\\b(?= ${COUNT}\\b))`,
  "(?<use>\\b(?:uses?|casts?)\\b)",
  "(?<using>\\busing\\b)",
  "(?<own>\\bwith (?:its|his|her|their)\\b|\\bto\\b(?= §))",
  "(?<word>[a-z][\\w'-]*)",
  "(?<mark>[,:-])"
].join("|"), "g");

/** What comes just before "attacks" when it is what the creature does, not a word for the attacks it makes. */
const DOER = /^(?:it|he|she|they|can|may|also|then)$/;
const LINK = /^(?:and|or|[,:-])$/;

function readSlots(text, context) {
  const groups = [];
  let current = null;
  let limit = null;
  let named = false; // after "with its": the words that follow name an attack
  let words = [];
  const combination = /in any combination|any combination of/.test(text);

  const open = (group) => {
    flush();
    groups.push((current = { refs: [], joins: [], attack: false, use: false, kind: null, ...group }));
  };
  // Words that should have named an attack but matched none of the creature's items.
  const flush = () => {
    const unknown = words.filter((word) => !FILLER.has(word));
    words = [];
    if (!unknown.length || !current || current.use || current.refs.length) return;
    const found = looseMatch(unknown, context.items);
    if (found.length) current.refs.push(found);
    else {
      context.unmatched.push(unknown.join(" "));
      current.unknown = true;
    }
  };

  // "It attacks twice", "the knight attacks with", "uses Howl and attacks twice"; but "two attacks", "a Claw attack twice".
  const isVerb = (previous, rest) => {
    if (!current || DOER.test(previous)) return true;
    if (previous.startsWith("§")) return !!current.bare && new RegExp(`^\\s*${COUNT}\\b(?: times?)? with\\b`).test(rest);
    // An item's name in the creature's own name: "the lantern keeper attacks".
    if (current.bare) return true;
    return (current.use || current.attack) && LINK.test(previous);
  };

  let last = "";
  for (const { groups: token, 0: raw, index } of text.matchAll(TOKEN)) {
    const previous = last;
    const rest = text.slice(index + raw.length);
    last = raw;
    // "Only once with its Bite, and uses Roar": what follows with a count or a verb of its own isn't limited.
    if (limit?.open && limit.ids.length && (token.use || token.times || token.number)) limit.open = false;
    if (token.ref !== undefined) {
      words = [];
      named = false;
      const ids = context.refs[token.ref];
      if (limit?.open) limit.ids.push(...ids);
      else {
        // No count before it: "flails about" names no attack, "a Flail attack" does.
        if (!current) open({ n: 1, bare: true });
        // "uses X and Y" is one of each.
        if (current.use && current.refs.length && current.lastWord === "and") open({ n: 1, use: true });
        // "With its Glaive twice and its Lantern once": the first count is already given.
        else if (current.closed) open({ n: 1, use: current.use, attack: !current.use });
        current.refs.push(ids);
        current.joins.push(current.lastWord);
      }
    } else if (token.limit) {
      const count = toNumber(new RegExp(`\\b${COUNT}\\b`).exec(token.limit)[0]);
      limit = { n: count, ids: [], open: true };
    } else if (token.any) open({ n: null });
    else if (token.number) open({ n: toNumber(token.number) });
    else if (token.article) {
      // "Two attacks with a glaive" is still two.
      if (previous !== "with" || !current?.attack || current.refs.length) open({ n: 1 });
    } else if (token.times) {
      const n = toNumber(token.times.split(" ")[0]);
      if (current?.verb && !current.counted && !current.refs.length) Object.assign(current, { n, counted: true });
      // "Twice with its Glaive and once with its Lantern": each count goes with the attack after it.
      else if (/^\s*(?:with|using)\b/.test(rest)) open({ n, attack: true, counted: true });
      // "A Bite attack twice", "uses Divine Surge twice": the count goes with the attack before it.
      else if (current) Object.assign(current, { n, closed: true });
    } else if (token.attack) {
      if (limit?.open) continue;
      if (isVerb(previous, rest)) {
        open({ n: 1, attack: true, verb: true });
        named = false;
        continue;
      }
      if (current) {
        flush();
        current.attack = true;
      }
      named = false;
    } else if (token.use) {
      open({ n: 1, use: true });
      named = false;
    } else if (token.using || token.mark) {
      if (named) flush();
      named = false;
      words = [];
    } else if (token.own) {
      words = [];
      named = true;
    } else {
      if (!current) continue;
      if (raw === "each" && previous === "with") current.each = true;
      if (raw === "melee" || raw === "ranged") current.kind = raw;
      if (raw === "and" || raw === "or") {
        if (named) flush();
        named = false;
        words = [];
        current.lastWord = raw;
      } else if (named || !current.attack) words.push(raw);
    }
  }
  if (named) flush();
  return toSlots(groups, limit, combination, context);
}

/** An attack the text names only in part: "stinger" for "Tail Stinger". */
function looseMatch(words, items) {
  const wanted = words.map((word) => word.replace(/(?<=\w{3})s$/, ""));
  return items.filter((item) => item.type !== "spell").filter((item) => {
    const own = baseName(item.name).split(/[\s-]+/).map((word) => word.replace(/(?<=\w{3})s$/, ""));
    return wanted.every((word) => own.includes(word));
  }).map((item) => item.id);
}

function toSlots(groups, limit, combination, context) {
  const slots = [];
  // Not an attack: an item's name in passing ("flails about"), or "attacks" with neither a count nor a name.
  const passing = (group) => (group.bare && !group.attack && !group.closed) || (group.verb && !group.counted && !group.refs.length);
  const real = groups.filter((group) => !passing(group));
  const detailed = real.some((group) => !group.use && group.refs.length);
  if (detailed && !limit) checkTotals(real, context);
  for (const group of real) {
    if (group.unknown) continue;
    const ids = [...new Set(group.refs.flat())];
    if (ids.length) {
      const joined = group.refs.length > 1 && !combination && group.joins.slice(1).every((join) => join !== "or") && group.joins.includes("and");
      // "Two attacks with its bite and claws" is one of each.
      if (!group.use && joined && group.each) slots.push(...group.refs.map((refs) => ({ n: group.n, items: refs, attack: true })));
      // So is "attacks with its bite and claws", but not "one attack with its bite and claws".
      else if (!group.use && joined && (((group.verb || group.bare) && !group.counted) || group.refs.length === group.n)) slots.push(...group.refs.map((refs) => ({ n: 1, items: refs, attack: true })));
      else slots.push({ n: group.n, items: ids, attack: !group.use });
      continue;
    }
    // "Makes three attacks: one with …" only announces what follows; without details, any weapon will do.
    if (group.use || !group.attack || (detailed && !limit)) continue;
    const weapons = anyWeapon(group.kind, context.items);
    if (!weapons.length) {
      context.partial = true;
      continue;
    }
    const limited = limit?.ids.length && group.n !== null && limit.n < group.n;
    if (limited) {
      const others = weapons.filter((id) => !limit.ids.includes(id));
      slots.push({ n: group.n - limit.n, items: others.length ? others : weapons, attack: true });
      slots.push({ n: limit.n, items: [...new Set([...weapons, ...limit.ids])], attack: true });
    } else slots.push({ n: group.n, items: weapons, attack: true });
  }
  return slots;
}

/** "Makes three attacks: …" with parts that don't add up to three: something was missed, so say so. */
function checkTotals(groups, context) {
  let left = null; // no total stated yet
  for (const group of groups.filter((entry) => !entry.use)) {
    if (group.refs.length || group.unknown) {
      if (left !== null) left -= group.each ? group.n * group.refs.length : group.n;
    } else if (group.attack) {
      if (left !== null) break;
      left = group.n;
    }
  }
  if (left) context.partial = true;
}

function anyWeapon(kind, items) {
  const weapons = items.filter((item) => item.weaponAttack);
  const ofKind = kind ? weapons.filter((item) => item.kinds?.includes(kind)) : weapons;
  return (ofKind.length ? ofKind : weapons).map((item) => item.id);
}

const sameSet = (a, b) => a.length === b.length && a.every((id) => b.includes(id));

function mergeSlots(option) {
  const merged = [];
  for (const slot of option) {
    if (slot.n === 0) continue;
    const twin = merged.find((other) => sameSet(other.items, slot.items) && other.attack === slot.attack && other.conditional === slot.conditional);
    if (twin) twin.n = twin.n === null || slot.n === null ? null : twin.n + slot.n;
    else merged.push({ ...slot });
  }
  return merged;
}

/**
 * A creature can have several Multiattack entries, one for each phase or form. All of them count until the attacks
 * already made fit only some of them.
 */
export function remainingOf(plans, used = []) {
  const results = plans.map((plan) => remaining(plan, used));
  const counted = Math.max(0, ...results.map((result) => result.counted));
  const left = new Map();
  for (const result of results.filter((entry) => entry.counted === counted)) {
    for (const [id, entry] of result.left) {
      const best = left.get(id);
      if (!best || (best.n !== null && (entry.n === null || entry.n > best.n)) || (best.swap && !entry.swap)) left.set(id, entry);
    }
  }
  return { left, counted, done: counted > 0 && !left.size };
}

/* -------------------------------------------- */
/*  Counting down                               */
/* -------------------------------------------- */

const MANY = 99;

/**
 * What is still allowed after the attacks in `used` (item ids, in order).
 * @returns {{left: Map<string, {n: number|null, swap: boolean}>, counted: number, done: boolean}}
 *   n is how many more times that item can be used (null for no limit); swap marks one that replaces an attack.
 */
export function remaining(plan, used = []) {
  let states = plan.options.map((option) => ({
    slots: option.map((slot) => ({ ...slot, n: slot.n ?? MANY })),
    swaps: plan.swaps.map((swap) => ({ ...swap, n: swap.max ?? MANY }))
  }));
  let counted = 0;
  for (const id of used) {
    const next = states.flatMap((state) => spend(state, id));
    if (!next.length) continue; // an attack the plan doesn't allow, such as a house rule: leave the count alone
    counted++;
    states = unique(next);
  }
  const left = new Map();
  for (const state of states) {
    const ids = new Set([...state.slots, ...state.swaps].flatMap((entry) => entry.items));
    for (const id of ids) {
      const own = sum(state.slots.filter((slot) => slot.items.includes(id)));
      const swapped = sum(state.swaps.filter((swap) => swap.items.includes(id)).map((swap) => ({
        n: Math.min(swap.n, sum(state.slots.filter((slot) => replaceable(slot, swap) && !slot.items.includes(id))))
      })));
      const total = own + swapped;
      if (!total) continue;
      const best = left.get(id);
      if (!best || total > best.n || (total === best.n && best.swap && own)) left.set(id, { n: total, swap: !own });
    }
  }
  for (const entry of left.values()) if (entry.n >= MANY / 2) entry.n = null;
  return { left, counted, done: counted > 0 && !left.size };
}

const sum = (entries) => entries.reduce((total, entry) => total + entry.n, 0);
const replaceable = (slot, swap) => slot.attack && slot.n > 0 && (!swap.for || slot.items.some((id) => swap.for.includes(id)));

function spend(state, id) {
  const out = [];
  state.slots.forEach((slot, index) => {
    if (slot.n > 0 && slot.items.includes(id)) out.push({ ...state, slots: less(state.slots, index) });
  });
  if (out.length) return out;
  state.swaps.forEach((swap, swapIndex) => {
    if (swap.n <= 0 || !swap.items.includes(id)) return;
    state.slots.forEach((slot, index) => {
      if (replaceable(slot, swap)) out.push({ slots: less(state.slots, index), swaps: less(state.swaps, swapIndex) });
    });
  });
  return out;
}

const less = (entries, index) => entries.map((entry, i) => (i === index ? { ...entry, n: entry.n - 1 } : entry));

function unique(states) {
  const seen = new Map();
  for (const state of states) seen.set(JSON.stringify([state.slots, state.swaps].map((list) => list.map((entry) => [entry.items, entry.n]))), state);
  return [...seen.values()];
}
