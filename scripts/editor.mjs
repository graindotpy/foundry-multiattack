/** The window for wording that can't be read by itself, and for choosing when each feature is shown. */
import { MOMENTS } from "./features.mjs";
import { L, MOD, baseActor, describeItems, esc, featuresOf, multiattackItems } from "./model.mjs";
import { readMultiattack } from "./multiattack.mjs";
import { plainText } from "./text.mjs";
import { planLines } from "./cards.mjs";
import { refresh } from "./argon.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

export class PromptEditor extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    classes: ["gsma-editor"],
    tag: "form",
    position: { width: 560, height: "auto" },
    window: { icon: "fa-solid fa-comment-dots", contentClasses: ["standard-form"], resizable: true },
    form: { handler: PromptEditor.#save, closeOnSubmit: true }
  };

  static PARTS = {
    body: { template: `modules/${MOD}/templates/editor.hbs`, scrollable: [""] },
    footer: { template: "templates/generic/form-footer.hbs" }
  };

  constructor(actor, options = {}) {
    super({ ...options, id: `gsma-editor-${actor.id}` });
    this.actor = actor;
  }

  get title() {
    return L("Editor.Title", { name: this.actor.name });
  }

  async _prepareContext() {
    const { off = false, wording = "" } = this.actor.flags[MOD]?.multiattack ?? {};
    const sheet = multiattackItems(this.actor).map((item) => plainText(item.system.description?.value ?? "")).join(" / ");
    const label = (moment) => L(`When.${moment}`);
    return {
      wording, off, sheet, preview: this.#preview(wording),
      features: featuresOf(this.actor).map(({ item, read, choice, automated }) => ({
        id: item.id, name: item.name, img: item.img, automated, range: choice?.range ?? "", readRange: read.range ?? "",
        moments: [
          { value: "auto", label: L("When.auto", { when: read.when.map(label).join(", ").toLowerCase() }), selected: !choice?.when || choice.when === "auto" },
          ...MOMENTS.map((moment) => ({ value: moment, label: label(moment), selected: choice?.when === moment }))
        ]
      })),
      buttons: [{ type: "submit", icon: "fa-solid fa-floppy-disk", label: "GSMA.Editor.Save" }]
    };
  }

  _onRender(context, options) {
    super._onRender(context, options);
    const field = this.element.querySelector("[name=wording]");
    field.addEventListener("input", () => { this.element.querySelector(".gsma-preview").innerHTML = this.#preview(field.value); });
  }

  /** What the module makes of the wording, as it's typed. */
  #preview(wording) {
    const text = wording.trim() ? esc(wording) : null;
    const items = describeItems(this.actor);
    const sources = text !== null ? [text] : multiattackItems(this.actor).map((item) => item.system.description?.value ?? "");
    if (!sources.length) return `<p class="hint">${L("Editor.NoMultiattack")}</p>`;
    return sources.map((source) => {
      const plan = readMultiattack(source, items);
      const { options, swaps } = planLines(plan, this.actor);
      const lines = [...options.map((option, index) => (index ? `${L("Or")} ${option}` : option)), ...swaps];
      const warning = plan.status === "unread" ? L("Editor.Unread")
        : plan.unmatched.length ? L("Editor.Unmatched", { words: esc(plan.unmatched.join(", ")) })
          : plan.status === "partial" ? L("Card.Partial") : "";
      return `${lines.length ? `<ul>${lines.map((line) => `<li>${line}</li>`).join("")}</ul>` : ""}${warning ? `<p class="gsma-warning">${warning}</p>` : ""}`;
    }).join("");
  }

  static async #save(event, form, formData) {
    const { wording = "", off = false, when = {}, range = {} } = foundry.utils.expandObject(formData.object);
    const features = {};
    for (const [id, moment] of Object.entries(when)) {
      const feet = Number(range[id]) || null;
      if (moment !== "auto" || feet) features[id] = { when: moment, range: feet };
    }
    await save(this.actor, { multiattack: { wording: wording.trim(), off: !!off }, features });
  }
}

/** Keeps the GM's choices on the sidebar actor. Replaces both parts whole, so an emptied choice is really gone. */
export async function save(actor, { multiattack, features }) {
  const update = {};
  if (multiattack) update.multiattack = _replace(multiattack);
  if (features) update.features = _replace(features);
  await baseActor(actor).update({ flags: { [MOD]: update } });
  refresh();
}

export const openEditor = (actor) => new PromptEditor(baseActor(actor)).render({ force: true });
