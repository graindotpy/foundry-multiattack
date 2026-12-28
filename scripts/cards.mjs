/** The whispers: what they say and how they're sent. */
import { L, MOD, baseActor, esc, featuresOf, multiattacksOf } from "./model.mjs";

const NOTES = "grainserver-monster-notes";

/** A multiattack in short lines: "2 × Cleaver, 1 × Crush". Also used by the wording window's preview. */
export function planLines(plan, actor) {
  const names = (ids) => {
    const list = [...new Set(ids.map((id) => actor.items.get(id)?.name).filter(Boolean))];
    return list.map((name) => `<strong>${esc(name)}</strong>`).join(` ${L("Or")} `);
  };
  const options = plan.options.map((option) => option.map((slot) => {
    const text = slot.n === null ? L("Card.Any", { names: names(slot.items) }) : `${slot.n} × ${names(slot.items)}`;
    return slot.conditional ? L("Card.Sometimes", { attack: text }) : text;
  }).join(", "));
  const swaps = plan.swaps.map((swap) => {
    const what = names(swap.items);
    const target = swap.for ? names(swap.for) : null;
    if (swap.max === null) return target ? L("Card.SwapAnyOf", { what, target }) : L("Card.SwapAny", { what });
    return target ? L("Card.SwapSomeOf", { n: swap.max, what, target }) : L("Card.SwapSome", { n: swap.max, what });
  });
  return { options, swaps };
}

const enrich = (item) => foundry.applications.ux.TextEditor.implementation.enrichHTML(item.system.description?.value ?? "",
  { relativeTo: item, rollData: item.getRollData(), secrets: true });

const button = (action, icon, label, data = {}) => `<button type="button" class="gsma-button" data-gsma="${action}"`
  + `${Object.entries(data).map(([key, value]) => ` data-${key}="${esc(value)}"`).join("")}><i class="fa-solid ${icon}" inert></i> ${label}</button>`;

/** Uses left, such as "2/3", for a feature that has them. */
function usesOf(item) {
  const { max, value } = item.system.uses ?? {};
  return max ? ` <span class="gsma-uses">${L("Card.Uses", { value, max })}</span>` : "";
}

async function featureBody(item) {
  // Posting its own card gives the feature's save and damage buttons, as from the sheet.
  const use = item.system.activities?.size ? button("use", "fa-dice-d20", L("Card.Use"), { uuid: item.uuid }) : "";
  return `<div class="gsma-text">${await enrich(item)}</div>${use}`;
}

const openFeature = async (item) => `<div class="gsma-feature"><h4>${esc(item.name)}${usesOf(item)}</h4>${await featureBody(item)}</div>`;

const foldedFeature = async ({ item, automated }) => `<details class="gsma-feature"><summary>${esc(item.name)}${usesOf(item)}`
  + `${automated ? ` <em>${L("Card.Automated")}</em>` : ""}</summary>${await featureBody(item)}</details>`;

const list = async (features, draw) => (await Promise.all(features.map(draw))).join("");

async function multiattackSection(actor) {
  const multiattacks = multiattacksOf(actor);
  const parts = await Promise.all(multiattacks.map(async ({ plan, item, label, wording }) => {
    const { options, swaps } = planLines(plan, actor);
    const heading = label ? L("Card.MultiattackOf", { label: esc(label) }) : L("Card.Multiattack");
    const lines = options.map((option, index) => `<li>${index ? `<em>${L("Or")}</em> ` : ""}${option}</li>`).join("");
    const text = wording ? `<p>${esc(wording)}</p>` : await enrich(item);
    return `<h4>${heading}</h4>${lines ? `<ul class="gsma-plan">${lines}</ul>` : ""}`
      + swaps.map((swap) => `<p class="gsma-swaps"><i class="fa-solid fa-right-left" inert></i> ${swap}</p>`).join("")
      + `<div class="gsma-text gsma-wording">${text}</div>`
      + (plan.status === "read" ? "" : `<p class="gsma-warning">${plan.status === "partial" ? L("Card.Partial") : L("Card.Unread")}</p>`);
  }));
  return parts.length ? `<section class="gsma-multiattack">${parts.join("")}</section>` : "";
}

/**
 * The card for the start of a creature's turn, or null when there's nothing to tell.
 * @param {object} options
 * @param {boolean} options.first      The first turn of this kind of creature in the fight: include everything else to know.
 * @param {object} options.turn        The turn the card is for, { combat, combatant, round }, so its button resets no other.
 * @param {boolean} options.repeat     Another copy already had its turn this round: only what matters right now.
 */
export async function turnCard(actor, { name = actor.name, multiattack = true, features = true, first = false, repeat = false, turn = {} } = {}) {
  const multi = multiattack ? await multiattackSection(actor) : "";
  const all = features ? featuresOf(actor) : [];
  const at = (moment) => all.filter((feature) => !feature.automated && feature.when.includes(moment));
  const now = at("turnStart");
  const during = at("turn").filter((feature) => !now.includes(feature));
  const later = at("turnEnd");
  const rest = first ? all.filter((feature) => ![...now, ...during].includes(feature) && !feature.when.includes("never")) : [];
  if (!multi && !now.length && !rest.length && (repeat || (!during.length && !later.length))) return null;

  const sections = [
    multi,
    now.length ? `<section><h3>${L("Card.Now")}</h3>${await list(now, ({ item }) => openFeature(item))}</section>` : "",
    during.length ? `<section><h3>${L("Card.During")}</h3>${await list(during, foldedFeature)}</section>` : "",
    later.length ? `<p class="gsma-later">${L("Card.Later", { names: later.map(({ item }) => `<strong>${esc(item.name)}</strong>`).join(", ") })}</p>` : "",
    rest.length ? `<section><h3>${L("Card.First")}</h3>${await list(rest, foldedFeature)}</section>` : ""
  ];
  const buttons = [
    multi ? button("reset", "fa-rotate-left", L("Card.StartOver"), turn) : "",
    button("edit", "fa-pen", L("Card.Edit"), { uuid: baseActor(actor).uuid }),
    game.modules.get(NOTES)?.api?.has?.(actor) ? button("notes", "fa-book-open", L("Card.Notes"), { uuid: actor.uuid }) : ""
  ];
  return `<div class="gsma-card"><h3 class="gsma-title">${L("Card.Turn", { name: esc(name) })}</h3>${sections.join("")}<footer>${buttons.join("")}</footer></div>`;
}

/** One card for everything that matters at one moment. Each note is { moment, names, other, item }. */
export async function eventCard(notes) {
  const parts = await Promise.all(notes.map(async ({ moment, names, other, item }) =>
    `<section><p class="gsma-reason">${L(`Event.${moment}`, { name: `<strong>${esc(names)}</strong>`, other: `<strong>${esc(other)}</strong>` })}</p>${await openFeature(item)}</section>`));
  return `<div class="gsma-card gsma-event">${parts.join("")}</div>`;
}

/** Sends a card to the GMs only. */
export function whisper(content, { token = null, actor = null, kind }) {
  const ChatMessage = getDocumentClass("ChatMessage");
  return ChatMessage.create({
    content, whisper: ChatMessage.getWhisperRecipients("GM").map((user) => user.id),
    speaker: ChatMessage.getSpeaker(token ? { token } : { actor }),
    flags: { [MOD]: { card: kind } }
  });
}
