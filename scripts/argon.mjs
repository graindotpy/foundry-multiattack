/**
 * Marking the allowed attacks on Argon's bar. Only adds a class and a small badge to Argon's own elements, so its
 * clicks, tooltips and drawing stay as they are.
 */
import { MOD, L, allowance } from "./model.mjs";

/** Argon's color numbers for bonus actions and reactions. */
const OTHER_SCHEMES = new Set([1, 3]);
const CLASSES = ["gsma-allowed", "gsma-swap", "gsma-spent"];
const flat = (buttons) => (buttons ?? []).flatMap((button) => (button?.button1 || button?.button2 ? [button.button1, button.button2] : [button])).filter(Boolean);

function mark(element, entry) {
  if (!element) return;
  const cls = !entry ? null : entry.spent ? "gsma-spent" : entry.swap ? "gsma-swap" : "gsma-allowed";
  for (const name of CLASSES) element.classList.toggle(name, name === cls);
  let badge = element.querySelector(":scope > .gsma-badge");
  if (!cls || entry.spent) {
    badge?.remove();
    return;
  }
  if (!badge) {
    badge = document.createElement("span");
    badge.className = "gsma-badge";
    element.append(badge);
  }
  const icon = entry.swap ? `<i class="fa-solid fa-right-left" inert></i>` : "";
  badge.innerHTML = `${icon}${entry.n ?? "∞"}`;
  badge.ariaLabel = L(entry.swap ? "Bar.Swap" : "Bar.Left", { n: entry.n ?? "∞" });
  if (getComputedStyle(element).position === "static") element.classList.add("gsma-anchor");
}

async function draw() {
  const bar = ui.ARGON;
  if (!bar?.element && !bar?._actor) return;
  const actor = bar._actor;
  const allowed = game.user.isGM && actor && game.settings.get(MOD, "highlight") ? allowance(actor) : null;
  const look = (item) => (allowed && item?.system ? allowed.find(item) : null);

  // The reaction and bonus action parts of the bar repeat the attacks, but a multiattack is made with the action.
  const elsewhere = (bar.components?.main ?? []).filter((panel) => OTHER_SCHEMES.has(panel.colorScheme))
    .flatMap((panel) => [panel.element, ...flat(panel._buttons).map((button) => button.panel?.element)]).filter(Boolean);
  for (const button of bar.itemButtons ?? []) {
    mark(button.element, elsewhere.some((part) => part.contains(button.element)) ? null : look(button.item));
  }

  const sets = bar.components?.weaponSets;
  if (sets?.element) {
    const items = await sets._getSets?.() ?? {};
    if (bar._actor !== actor) return refresh(); // another creature was picked meanwhile
    for (const square of sets.element.querySelectorAll(".set[data-set][data-slot]")) mark(square, look(items[square.dataset.set]?.[square.dataset.slot]));
  }

  // A button that opens a list gets a mark when the list holds an allowed attack.
  for (const button of (bar.components?.main ?? []).flatMap((panel) => flat(panel._buttons))) {
    const list = button.panel?.element;
    if (list) button.element.classList.toggle("gsma-inside", !!list.querySelector(".gsma-allowed, .gsma-swap"));
  }
}

let waiting = false;
export function refresh() {
  if (waiting || !globalThis.ui?.ARGON) return;
  waiting = true;
  requestAnimationFrame(() => {
    waiting = false;
    draw().catch((error) => console.error(`${MOD} | Marking the attacks on Argon's bar failed`, error));
  });
}

export function watchArgon() {
  if (!game.modules.get("enhancedcombathud")?.active) return;
  for (const hook of ["renderItemButtonArgonComponent", "renderWeaponSetsArgonComponent", "renderButtonPanelButtonArgonComponent",
    "renderActionPanelArgonComponent", "argon-onSetChangeComplete", "updateCombat", "createCombat", "deleteCombat", "updateCombatant",
    "createChatMessage", "deleteChatMessage", "updateItem", "createItem", "deleteItem", "updateActor", "controlToken"]) Hooks.on(hook, () => refresh());
  refresh();
}
