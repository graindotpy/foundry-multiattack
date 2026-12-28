/** Reading a statblock's own text: item links and item names become markers, everything else becomes plain words. */

/** What the creature's own name becomes when the text looks it up. */
const SELF = "the monster";

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', nbsp: " ", rsquo: "'", lsquo: "'", ldquo: '"', rdquo: '"', ndash: "-", mdash: "-", minus: "-" };

function decode(text) {
  return text
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([\da-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&(\w+);/g, (all, name) => ENTITIES[name] ?? all)
    .replace(/[\u2018\u2019]/g, "'").replace(/[\u2010-\u2015\u2212]/g, "-").replace(/\u00a0/g, " ");
}

/** Tags out, with the end of a paragraph or list entry kept as the end of a sentence. */
function stripTags(html) {
  return html
    .replace(/<\/(p|li|h\d|div|tr)>|<br\s*\/?>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/\s*\n\s*/g, "\n").trim()
    .replace(/([^.:;!?\n])\n+/g, "$1. ").replace(/\n+/g, " ");
}

/** What a reader would see for the inline commands and links Foundry fills in later. */
function plainEnrichers(text) {
  return text
    .replace(/\[\[lookup @name[^\]]*\]\](\{[^}]*\})?/gi, SELF)
    .replace(/\[\[lookup @target\.affects\.type[^\]]*\]\](\{[^}]*\})?/gi, "creature")
    .replace(/\[\[lookup[^\]]*\]\](?:\{([^}]*)\})?/gi, (_, label) => label ?? "some").replace(/\bthe the monster\b/gi, SELF)
    .replace(/\[\[([^\]]*)\]\](?:\{([^}]*)\})?/g, (_, body, label) => label ?? readableCommand(body))
    .replace(/&reference\[([^\]]*)\](?:\{([^}]*)\})?/gi, (_, body, label) => label ?? body.replace(/\s*\b\w+=\S*/g, "").replace(/^.*=/, ""))
    .replace(/@\w+\[([^\]]*)\](?:\{([^}]*)\})?/g, (_, __, label) => label ?? "");
}

function readableCommand(body) {
  const [command, ...rest] = body.trim().split(/\s+/);
  if (!command.startsWith("/")) return body.trim();
  const words = rest.filter((word) => !word.includes("=")).join(" ");
  if (/^\/(save|check|skill|concentration)$/i.test(command)) return `${words} ${/save/i.test(command) ? "saving throw" : "check"}`.trim();
  if (/^\/item$/i.test(command)) return words.startsWith(".") ? "" : words;
  return words;
}

/** The description as a person would read it, without markup. */
export function plainText(html) {
  return plainEnrichers(decode(stripTags(html ?? ""))).replace(/\s+/g, " ").replace(/ ([.,;:])/g, "$1").trim();
}

/** An item's name without what sheets add in brackets: "Throw Flesh (Recharge 5-6)" is "throw flesh", and so is a "+1 Throw Flesh". */
export function baseName(name) {
  const base = decode(name ?? "").replace(/\s*[([][^)\]]*[)\]]\s*/g, " ").replace(/\s+/g, " ").trim().replace(/^\+\d+ /, "");
  return (base || (name ?? "").trim()).toLowerCase();
}

/** The spellings a name may have in a sentence: itself, one of it, several of it. */
export function nameForms(name) {
  const base = baseName(name);
  const forms = new Set([base, `${base}s`]);
  if (/(s|x|ch|sh)$/.test(base)) forms.add(`${base}es`);
  if (/[^aeiou]y$/.test(base)) forms.add(`${base.slice(0, -1)}ies`);
  if (/es$/.test(base) && base.length > 4) forms.add(base.slice(0, -2));
  if (/[^s]s$/.test(base) && base.length > 3) forms.add(base.slice(0, -1));
  return forms;
}

const NOT_NAMES = new Set(["attack", "attacks", "melee", "ranged", "multiattack", "one", "two", "three", "form", "use", "action"]);

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * The text with every mention of one of the creature's items replaced by "§n§".
 * @param {string} html
 * @param {{id: string, name: string, type: string, cachedFor?: string}[]} items
 * @returns {{text: string, refs: string[][]}}  refs[n] holds the ids of the items that mention n can mean.
 */
export function markItems(html, items) {
  const refs = [];
  const mark = (ids) => ` §${refs.push([...new Set(ids)]) - 1}§ `;
  const byId = new Map(items.map((item) => [item.id, item]));
  const sameName = (item) => items.filter((other) => baseName(other.name) === baseName(item.name)).map((other) => other.id);
  const byName = (name) => {
    const wanted = baseName(name);
    const exact = items.filter((item) => baseName(item.name) === wanted);
    return (exact.length ? exact : items.filter((item) => nameForms(item.name).has(wanted))).map((item) => item.id);
  };

  /** A link's target: ".id", "….Item.id", "….Item.id.Activity.id" or a name. */
  const resolve = (target, label) => {
    const parts = target.split(".").filter(Boolean);
    const activityAt = parts.indexOf("Activity");
    const idParts = activityAt === -1 ? parts : parts.slice(0, activityAt);
    const item = byId.get(idParts.at(-1));
    if (item && activityAt !== -1) {
      const spells = items.filter((other) => other.cachedFor?.endsWith(`${item.id}.Activity.${parts[activityAt + 1]}`));
      if (spells.length) return spells.map((spell) => spell.id);
    }
    if (item) return sameName(item);
    const named = byName(target.replace(/\s+\w+=\S+/g, "").trim());
    return named.length || !label ? named : byName(label);
  };

  let text = decode(stripTags(html ?? ""));
  text = text.replace(/\[\[\/(?:item|use|attack)\s+([^\]]*)\]\](?:\{([^}]*)\})?/gi, (_, target, label) => {
    const ids = resolve(target, label);
    return ids.length ? mark(ids) : label ?? target;
  });
  text = text.replace(/@UUID\[([^\]]*)\](?:\{([^}]*)\})?/g, (_, target, label) => {
    const ids = resolve(target, label);
    return ids.length ? mark(ids) : label ?? "";
  });
  text = plainEnrichers(text);

  // Names written out: longest first, so "Bone Claw" is never read as "Claw". Spells only when capitalised, because
  // "light", "command" and "fly" are ordinary words too.
  const names = new Map();
  for (const item of items) {
    for (const form of nameForms(item.name)) {
      if (form.length < 3 || NOT_NAMES.has(form)) continue;
      const entry = names.get(form) ?? { ids: [], spell: true };
      entry.ids.push(item.id);
      if (item.type !== "spell") entry.spell = false;
      names.set(form, entry);
    }
  }
  for (const [form, { spell }] of [...names].sort((a, b) => b[0].length - a[0].length)) {
    text = text.replace(new RegExp(`(?<![\\w§-])${escape(form)}(?![\\w§-])`, "gi"), (found) =>
      spell && found[0] === found[0].toLowerCase() ? found : mark(byName(form)));
  }
  return { text: text.replace(/\s+/g, " ").trim(), refs };
}
