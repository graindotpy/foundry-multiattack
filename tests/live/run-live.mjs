/**
 * Live test of [Grainserver] Monster Prompts on a private Foundry v14 instance managed by FoundryKeeper's fk-live tool
 * (Adam-PC: ~/Documents/FoundryKeeper/live-test-v14). Needs no LegendKeeper access.
 *
 *   node tests/live/run-live.mjs [instance=mp1]
 *
 * Creates the instance on first use (a copy of the test world, with the FoundryKeeper module removed so nothing
 * talks to LegendKeeper), links this checkout and Argon's two modules in, holds the instance's test lock, runs the
 * checks in a headless Chrome as GM user claude2, then stops the server again.
 *
 * Env: FK_LIVE_HOME (default live-test-v14), FOUNDRY_USER (default claude2), HEADED=1,
 *      KEEP_UP=1 (leave the server running), SHOTS (screenshot folder, default <FK_LIVE_HOME>/monster-prompts-shots),
 *      ARGON (folder with Argon's modules, default <FK_LIVE_HOME>/argon-test-modules).
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync, lstatSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const MODULE_DIR = resolve(HERE, "../..");
const HOME = resolve(process.env.FK_LIVE_HOME ?? join(homedir(), "Documents/FoundryKeeper/live-test-v14"));
const FK = join(HOME, "repo/tools/live/fk-live.mjs");
const NAME = process.argv[2] ?? "mp1";
const INST = join(HOME, "instances", NAME);
const SHOTS = resolve(process.env.SHOTS ?? join(HOME, "monster-prompts-shots"));
const USER = process.env.FOUNDRY_USER ?? "claude2";
const ARGON = resolve(process.env.ARGON ?? join(HOME, "argon-test-modules"));
const MOD = "grainserver-monster-prompts";
const win = process.platform === "win32";

const fk = (...args) => {
  const r = spawnSync(process.execPath, [FK, ...args], { stdio: "inherit", env: { ...process.env, FK_LIVE_HOME: HOME } });
  if (r.status !== 0) throw new Error(`fk-live ${args.join(" ")} failed (${r.status})`);
};
function link(target, at) {
  try { if (lstatSync(at)) rmSync(at, { recursive: false, force: true }); } catch {}
  symlinkSync(resolve(target), at, win ? "junction" : "dir");
}

// 1. Instance: create once.
if ( !existsSync(join(INST, "instance.json")) ) fk("init", NAME);
const meta = JSON.parse(readFileSync(join(INST, "instance.json"), "utf8"));
const URL_ = `http://127.0.0.1:${meta.port}`;

// 2. Lock (same format as fk-live, so `fk-live down` and the idle timer respect it).
const lockFile = join(INST, "test.lock");
const lockText = () => `monster prompts live test pid ${process.pid} ${new Date().toISOString()}\n`;
try { writeFileSync(lockFile, lockText(), { flag: "wx" }); }
catch (e) {
  if (e.code !== "EEXIST") throw e;
  const pid = Number(/pid (\d+)/.exec(readFileSync(lockFile, "utf8"))?.[1]);
  let alive = false; try { process.kill(pid, 0); alive = true; } catch {}
  if (alive) { console.error(`instance ${NAME} is in use: ${readFileSync(lockFile, "utf8")}`); process.exit(1); }
  writeFileSync(lockFile, lockText());
}
let cleaned = false;
const cleanUp = () => {
  if ( cleaned ) return; cleaned = true;
  rmSync(lockFile, { force: true });
  if ( process.env.KEEP_UP ) { console.log(`KEEP_UP set: server left running (stop with fk-live stop ${NAME})`); return; }
  try { fk("stop", NAME); } catch (e) { console.error(e.message); }
};
process.on("exit", cleanUp);
process.on("SIGINT", () => process.exit(130));

// 3. Swap FoundryKeeper out for this module and Argon.
const fkLink = join(INST, "Data/modules/foundrykeeper");
try { if (lstatSync(fkLink)) rmSync(fkLink, { recursive: false, force: true }); } catch {}
link(MODULE_DIR, join(INST, "Data/modules", MOD));
for ( const id of ["enhancedcombathud", "enhancedcombathud-dnd5e"] ) link(join(ARGON, id), join(INST, "Data/modules", id));

// 4. Run.
const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`);
};

let browser;
try {
  fk("start", NAME);
  mkdirSync(SHOTS, { recursive: true });
  const { chromium } = await import(pathToFileURL(join(HOME, "node_modules/playwright-core/index.mjs")).href);
  browser = await chromium.launch({ channel: "chrome", headless: !process.env.HEADED,
    args: ["--enable-gpu", "--ignore-gpu-blocklist"] });
  const page = await (await browser.newContext({ viewport: { width: 1920, height: 1080 } })).newPage();
  const errors = [];
  const others = new Set();
  let phase = "login";
  page.on("pageerror", e => /monster-prompts/.test(e.stack ?? "") ? errors.push(`[${phase}] ${e.stack}`) : others.add(String(e)));
  page.on("console", m => { if ( ["error", "warning"].includes(m.type()) && /monster-prompts/i.test(`${m.text()} ${m.location().url}`) ) errors.push(`[${phase}] ${m.text()}`); });

  const shot = name => page.screenshot({ path: join(SHOTS, `${name}.png`) });
  const login = async () => {
    await page.goto(`${URL_}/join`);
    await page.selectOption('select[name="userid"], select[name="userId"]', { label: USER });
    await page.click('button[name="join"]');
    await page.waitForFunction(() => window.game?.ready === true, null, { timeout: 120000 });
    await page.waitForFunction(() => !canvas.loading, null, { timeout: 60000 });
    await page.waitForTimeout(1000);
  };
  const setModules = async argon => {
    await page.evaluate(async ({ MOD, argon }) => {
      const conf = foundry.utils.deepClone(game.settings.get("core", "moduleConfiguration"));
      await game.settings.set("core", "moduleConfiguration", { ...conf, foundrykeeper: false, enhancedcombathud: argon, "enhancedcombathud-dnd5e": argon, [MOD]: true });
    }, { MOD, argon });
    await page.waitForTimeout(1000);
    await login();
  };

  /* ---- Helpers that run in the page ---- */
  const helpers = () => page.evaluate(MOD => {
    window.mp = {
      actor: name => game.combat?.combatants.find(c => c.name === name)?.actor ?? game.actors.getName(name),
      cards: since => game.messages.contents.slice(since).filter(m => m.flags[MOD]?.card).map(m => {
        const div = document.createElement("div"); div.innerHTML = m.content;
        return { kind: m.flags[MOD].card, id: m.id, text: div.textContent.replace(/\s+/g, " ").trim(), html: m.content, whisper: m.whisper.map(id => game.users.get(id).isGM) };
      }),
      wait: ms => new Promise(r => setTimeout(r, ms)),
      /** Uses an attack without its windows: the card, then the roll made from it. */
      attack: async (name, item) => {
        const activity = mp.actor(name).items.getName(item).system.activities.getByType("attack")[0];
        const { message } = await activity.use({ subsequentActions: false }, { configure: false }, {});
        await activity.rollAttack({}, { configure: false }, { data: { system: { origin: message.id } } });
        await mp.wait(700);
        return message.id;
      },
      use: async (name, item) => {
        const activity = mp.actor(name).items.getName(item).system.activities.contents[0];
        await activity.use({ subsequentActions: false, create: { measuredTemplate: false } }, { configure: false }, {});
        await mp.wait(700);
      },
      /** Moves the turn on and returns the cards that brings. */
      next: async () => { const n = game.messages.size; await game.combat.nextTurn(); await mp.wait(1500); return mp.cards(n); },
      goTo: async name => { let cards = []; for ( let i = 0; i < 8 && (!i || game.combat.combatant.name !== name); i++ ) cards = await mp.next(); return cards; },
      /** The marks on Argon's bar: { "Cleaver": "allowed 2" }, from its big buttons and lists. */
      marks: (reaction = false) => {
        const state = e => ["allowed", "swap", "spent"].find(s => e.classList.contains(`gsma-${s}`));
        const out = {};
        for ( const b of [...ui.ARGON.itemButtons].filter(b => reaction === ui.ARGON.components.main.some(p => p.colorScheme === 3 && p.element.contains(b.element))) ) { const s = b.item && state(b.element); if ( s ) out[b.item.name] = `${s} ${b.element.querySelector(":scope > .gsma-badge")?.textContent.trim() ?? ""}`.trim(); }
        return out;
      },
      /** The same for the small squares by the portrait, by picture. */
      squares: () => Object.fromEntries([...ui.ARGON.components.weaponSets.element.querySelectorAll(".set[data-slot]")].filter(e => /gsma-(allowed|swap|spent)/.test(e.className)).map(e => {
        const file = /([\w-]+)\.svg/.exec(e.style.backgroundImage)?.[1];
        return [file, `${["allowed", "swap", "spent"].find(s => e.classList.contains(`gsma-${s}`))} ${e.querySelector(".gsma-badge")?.textContent.trim() ?? ""}`.trim()];
      })),
      bind: async name => {
        const token = game.combat.combatants.find(c => c.name === name).token.object;
        await ui.ARGON.bind(null); ui.ARGON.bind(token); await mp.wait(2500);
      }
    };
  }, MOD);
  const run = (fn, arg) => page.evaluate(fn, arg);
  const same = (a, b) => JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort());

  await login();
  phase = "fixtures";
  await setModules(false);
  const removeFixtures = () => run(async () => {
    for ( const c of [...game.combats] ) if ( c.combatants.some(x => x.name.startsWith("MP ")) ) await c.delete();
    for ( const s of game.scenes.filter(s => s.name.startsWith("MP ")) ) await s.delete();
    for ( const a of game.actors.filter(a => a.name.startsWith("MP ")) ) await a.delete();
    await ChatMessage.deleteDocuments(game.messages.map(m => m.id));
  });
  await removeFixtures();
  await run(async () => {
    const id = n => `mp${n}`.padEnd(16, "0");
    const text = value => ({ value: `<p>${value}</p>` });
    const attack = (name, img, kind = "melee") => ({ name, type: "weapon", img: `icons/svg/${img}.svg`, system: { equipped: true, quantity: 1, description: text("A test attack."),
      activities: { [id("attack")]: { _id: id("attack"), type: "attack", activation: { type: "action" }, attack: { ability: "str", type: { value: kind, classification: "weapon" } }, damage: { parts: [{ number: 2, denomination: 6, types: ["slashing"] }] } } } } });
    const feat = (name, value, activation, save = false) => ({ name, type: "feat", img: "icons/svg/aura.svg", system: { description: text(value),
      activities: activation === undefined ? {} : { [id("feat")]: { _id: id("feat"), type: save ? "save" : "utility", activation: { type: activation },
        ...(save ? { save: { ability: ["con"], dc: { calculation: "", formula: "16" } }, damage: { parts: [{ number: 4, denomination: 6, types: ["poison"] }] } } : {}) } } } });
    const npc = (name, items, hp = 100) => ({ name, type: "npc", img: "icons/svg/skull.svg", items,
      system: { abilities: { str: { value: 20 } }, attributes: { hp: { value: hp, max: hp } }, details: { cr: 8 } }, prototypeToken: { name, actorLink: false, disposition: -1, width: 1, height: 1 } });
    await Actor.create([
      npc("MP Abomination", [
        feat("Multiattack", "The abomination makes two Cleaver attacks and one Crush attack. It can replace any attack with a Throw Flesh attack.", "action"),
        attack("Cleaver", "sword"), attack("Crush", "anchor"), attack("Throw Flesh", "bones", "ranged"),
        feat("Reeking Corpse", "The abomination emits an aura of toxic rot in a 20-foot Emanation. Constitution Saving Throw: DC 16, any creature that starts its turn in the Emanation. Failure: 14 ([[/damage 4d6 type=poison]]) damage.", "", true),
        feat("Rot Regrowth", "At the start of each of the abomination's turns, it regains 5 Hit Points."),
        feat("Shroud", "At the end of each of the abomination's turns, each creature in a 10-foot Emanation originating from it takes 9 (2d8) Necrotic damage."),
        feat("Pack Tactics", "The abomination has Advantage on an attack roll against a creature if at least one of its allies is within 5 feet of the creature."),
        feat("Bile Skin", "A creature that hits the abomination with a melee attack roll takes 7 (2d6) Poison damage.", "special"),
        feat("Magic Resistance", "The abomination has Advantage on saving throws against spells."),
        feat("Burst", "The abomination explodes when it dies. Constitution Saving Throw: DC 15, each creature in a 15-foot Emanation.", "special", true),
        feat("Water Breather", "The abomination can hold its breath for 15 minutes."),
        feat("Vile Breath", "Constitution Saving Throw: DC 16, each creature in a 30-foot Cone.", "action", true),
        feat("Hook Pull", "The abomination pulls a creature.", "bonus")
      ]),
      npc("MP Oddity", [feat("Multiattack", "The oddity flails about in ways nobody can count.", "action"), attack("Flail", "target"), feat("Hop", "The oddity hops.")]),
      { name: "MP Hero", type: "character", img: "icons/svg/mystery-man.svg", system: { attributes: { hp: { value: 40, max: 40 } } }, prototypeToken: { name: "MP Hero", actorLink: true, disposition: 1 },
        items: [{ ...feat("Multiattack", "The hero makes two Claw attacks.", "action") }, attack("Claw", "sword")] }
    ]);
    const scene = await Scene.create({ name: "MP Scene", width: 3000, height: 2000, padding: 0, grid: { size: 100, distance: 5, units: "ft" }, tokenVision: false });
    await scene.activate(); await scene.view();
    const at = async (name, x, y) => (await game.actors.getName(name).getTokenDocument({ x: x * 100, y: y * 100 })).toObject();
    const tokens = await scene.createEmbeddedDocuments("Token", [await at("MP Hero", 10, 10), await at("MP Abomination", 13, 10), await at("MP Oddity", 25, 10)]);
    const combat = await Combat.create({ scene: scene.id, active: true });
    await combat.createEmbeddedDocuments("Combatant", tokens.map(t => ({ tokenId: t.id, sceneId: scene.id, actorId: t.actorId, initiative: { "MP Hero": 20, "MP Abomination": 15, "MP Oddity": 10 }[t.name] })));
    await combat.activate();
  });
  await page.waitForTimeout(2000);
  await helpers();

  phase = "without Argon";
  const info = await run(MOD => {
    const gl = document.createElement("canvas").getContext("webgl2");
    const ext = gl?.getExtension("WEBGL_debug_renderer_info");
    return { foundry: game.version, dnd5e: game.system.version, active: game.modules.get(MOD)?.active, api: Object.keys(game.modules.get(MOD)?.api ?? {}), title: game.modules.get(MOD)?.title,
      renderer: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : "unknown", modules: game.modules.filter(m => m.active).map(m => `${m.id} ${m.version}`) };
  }, MOD);
  console.log("versions", JSON.stringify(info));
  check("module active with API", info.active === true && ["read", "setWording", "setFeature", "edit"].every(k => info.api.includes(k)), info.api.join(" "));
  check("title has the [Grainserver] prefix", info.title === "[Grainserver] Monster Prompts", info.title);

  const begin = await run(async () => { const n = game.messages.size; await game.combat.startCombat(); await mp.wait(1500); return mp.cards(n); });
  const aura = begin.find(c => c.kind === "event");
  check("a hero starting its turn in the aura brings its text", begin.length === 1 && /MP Hero starts its turn near MP Abomination/.test(aura?.text) && /Reeking Corpse/.test(aura?.text), JSON.stringify(begin.map(c => c.text)));
  check("the hero's own Multiattack is left alone", !begin.some(c => c.kind === "turn"));
  const turn = await run(() => mp.next());
  const card = turn.find(c => c.kind === "turn");
  check("the turn card has the options and the swap", /2 × Cleaver, 1 × Crush/.test(card?.text) && /Any attack can be swapped for Throw Flesh/.test(card?.text), card?.text);
  check("the turn card has the statblock's own words", /makes two Cleaver attacks and one Crush attack/.test(card?.text));
  check("the turn card opens with what happens now, and folds the rest", /Now, at the start of its turn.*Rot Regrowth/.test(card?.text) && /<details[^>]*><summary>Pack Tactics/.test(card?.html) && /At the end of its turn: Shroud/.test(card?.text));
  check("on its first turn the card lists everything else that isn't an action", ["Reeking Corpse", "Bile Skin", "Magic Resistance", "Burst", "Water Breather"].every(n => card?.html.includes(`<summary>${n}`)) && !/Hook Pull|Vile Breath/.test(card?.text));
  check("whispers go to GMs only", [...begin, ...turn].every(c => c.whisper.length && c.whisper.every(Boolean)));
  await page.evaluate(() => { ui.sidebar.toggleExpanded(true); ui.sidebar.changeTab?.("chat", "primary"); });
  await page.waitForTimeout(1500);
  await shot("1-turn-card");

  phase = "turn change";
  const after = await run(() => mp.next());
  check("ending its turn brings its end-of-turn feature", after.some(c => c.kind === "event" && /MP Abomination ends its turn/.test(c.text) && /Shroud/.test(c.text)), JSON.stringify(after.map(c => c.text)));
  const odd = after.find(c => c.kind === "turn");
  check("wording that can't be read is shown as it is, with a hint", /flails about/.test(odd?.text) && /couldn't be read/.test(odd?.text), odd?.text);
  const second = (await run(() => mp.goTo("MP Abomination"))).find(c => c.kind === "turn");
  check("later turns leave out the once-only list", !!second && !/Water Breather/.test(second.text) && /Pack Tactics/.test(second.text));
  const back = await run(async () => { const n = game.messages.size; await game.combat.previousTurn(); await mp.wait(1200); return mp.cards(n).length; });
  check("going back a turn says nothing", back === 0, String(back));

  phase = "own side";
  const ownSide = await run(async () => {
    const token = name => game.combat.combatants.find(c => c.name === name).token;
    const oddity = token("MP Oddity"), abomination = token("MP Abomination");
    const { x, y } = oddity;
    const turn = async () => { await mp.goTo("MP Abomination"); return (await mp.next()).filter(c => c.kind === "event").map(c => c.text); };
    const away = await turn();
    await oddity.update({ x: abomination.x + 200, y: abomination.y }, { animate: false });
    const near = await turn();
    const item = abomination.actor.items.getName("Reeking Corpse"), text = item.system.description.value;
    await item.update({ "system.description.value": text.replace("any creature", "any enemy") });
    const enemies = await turn();
    await mp.goTo("MP Abomination");
    const hero = (await mp.goTo("MP Hero")).filter(c => c.kind === "event").map(c => c.text);
    await item.update({ "system.description.value": text });
    await oddity.update({ x, y }, { animate: false });
    return { same: oddity.disposition === abomination.disposition, away, near, enemies, hero };
  });
  const corpseFor = (name, texts) => texts.some(t => new RegExp(`${name} starts its turn near MP Abomination`).test(t) && /Reeking Corpse/.test(t));
  check("a creature on the monster's own side brings the aura's text too", ownSide.same && corpseFor("MP Oddity", ownSide.near), JSON.stringify(ownSide));
  check("its own side out of range brings nothing", !ownSide.away.some(t => /Reeking/.test(t)), JSON.stringify(ownSide.away));
  check("an aura that names enemies leaves its own side out, and still brings a hero's", !ownSide.enemies.some(t => /Reeking/.test(t)) && corpseFor("MP Hero", ownSide.hero), JSON.stringify(ownSide));

  phase = "down and dead";
  const fallen = await run(async () => {
    const actor = mp.actor("MP Hero");
    const turn = async () => (await mp.goTo("MP Hero")).filter(c => c.kind === "event").map(c => c.text);
    await actor.update({ "system.attributes.hp.value": 0 });
    const down = await turn();
    await actor.update({ "system.attributes.death.failure": 3 });
    const dead = await turn();
    await actor.update({ "system.attributes.hp.value": 40, "system.attributes.death.failure": 0 });
    return { down, dead };
  });
  check("a hero at 0 hit points still brings the aura's text", corpseFor("MP Hero", fallen.down), JSON.stringify(fallen));
  check("a dead hero doesn't", !fallen.dead.some(t => /Reeking/.test(t)), JSON.stringify(fallen));

  phase = "out of range";
  const far = await run(async () => {
    const hero = game.combat.combatants.find(c => c.name === "MP Hero").token;
    await hero.update({ x: 0, y: 0 }, { animate: false });
    await mp.goTo("MP Oddity");
    const cards = await mp.next();
    await hero.update({ x: 1000, y: 1000 }, { animate: false });
    return cards.map(c => c.text);
  });
  check("a hero out of range brings nothing", !far.some(t => /Reeking/.test(t)), JSON.stringify(far));

  phase = "hit points and saves";
  const hurt = await run(async () => {
    const abo = mp.actor("MP Abomination");
    let n = game.messages.size; await abo.applyDamage(10); await mp.wait(1200); const one = mp.cards(n).map(c => c.text);
    n = game.messages.size; await abo.applyDamage(10); await mp.wait(1200); const again = mp.cards(n).map(c => c.text);
    n = game.messages.size; await abo.rollSavingThrow({ ability: "wis" }, { configure: false }); await mp.wait(1200); const save = mp.cards(n).map(c => c.text);
    n = game.messages.size; await mp.actor("MP Hero").rollSavingThrow({ ability: "wis" }, { configure: false }); await mp.wait(800); const hero = mp.cards(n).length;
    return { one, again, save, hero };
  });
  check("being hurt brings the feature that punishes it, once a round", hurt.one.length === 1 && /was hurt.*Bile Skin/.test(hurt.one[0]) && !hurt.again.length, JSON.stringify(hurt));
  check("a saving throw brings Magic Resistance, for monsters only", hurt.save.length === 1 && /makes a saving throw.*Magic Resistance/.test(hurt.save[0]) && hurt.hero === 0);

  phase = "with Argon";
  await setModules(true);
  await run(async () => {
    for ( const [k, v] of Object.entries({ styleOnboarding: true, targetPickerGuideShown: true, hudStyle: "fantasy", barScale: 1, barAlign: "center" }) ) await game.settings.set("enhancedcombathud", k, v);
    for ( const d of document.querySelectorAll("dialog.ech-onboarding") ) foundry.applications.instances.get(d.id)?.close();
    await game.scenes.getName("MP Scene").view();
  });
  await helpers();
  await run(async () => { await mp.goTo("MP Abomination"); await mp.bind("MP Abomination"); });
  const fresh = await run(() => ({ big: mp.marks(), small: mp.squares() }));
  check("the small squares show what is allowed and how often", same(fresh.small, { sword: "allowed 2", anchor: "allowed 1", bones: "swap 3" }), JSON.stringify(fresh));
  check("so does the big attack button, and nothing else is marked", Object.keys(fresh.big).every(k => ["Cleaver", "Crush", "Throw Flesh"].includes(k)) && Object.keys(fresh.big).length > 0, JSON.stringify(fresh.big));
  check("the reaction part of the bar isn't marked", !Object.keys(await run(() => mp.marks(true))).length);
  await shot("2-bar-start");
  const closeUp = async name => {
    const box = await run(() => { const r = ui.ARGON.element.querySelector(".ech-bar").getBoundingClientRect(); return { x: r.x - 10, y: r.y - 20, width: Math.min(r.width + 20, 700), height: r.height + 30 }; });
    await page.screenshot({ path: join(SHOTS, `${name}.png`), clip: box });
  };
  await closeUp("2b-bar-start-close");

  phase = "a real click";
  // The way Adam attacks: click the attack on the bar, then the roll window's button.
  const clicked = await run(() => { const b = ui.ARGON.itemButtons.find(b => b.item?.name === "Cleaver" && b.element.offsetWidth); if ( b ) b.element.dataset.mpClick = 1; return !!b; });
  if ( clicked ) await page.click("[data-mp-click]");
  // Argon asks for a target first.
  await page.waitForTimeout(800);
  await run(() => game.combat.combatants.find(c => c.name === "MP Hero").token.object.setTarget(true, { releaseOthers: true }));
  // The roll window can reach past the bottom of the screen, so its button is pressed from the page.
  const rolled = await run(async () => {
    const isAttack = m => m.type === "attack" && m.getAssociatedItem()?.name === "Cleaver";
    for ( let i = 0; i < 20; i++ ) {
      await mp.wait(500);
      if ( game.messages.some(isAttack) ) return true;
      document.querySelector('.roll-configuration button[data-action="normal"]')?.click();
    }
    return false;
  });
  await page.waitForTimeout(1000);
  const one = await run(MOD => ({ small: mp.squares(), used: game.combat.flags[MOD]?.turn?.used, types: game.messages.contents.slice(-3).map(m => m.type) }), MOD);
  check("one attack from the bar, with its roll, counts once", clicked && rolled && same(one.small, { sword: "allowed 1", anchor: "allowed 1", bones: "swap 2" }), JSON.stringify({ rolled, ...one }));
  await shot("3-after-one-cleaver");
  // The swap as the big button: pick the set it's in.
  await run(async () => {
    const squares = [...ui.ARGON.components.weaponSets.element.querySelectorAll(".set[data-slot]")];
    squares.find(e => /bones/.test(e.style.backgroundImage))?.click(); await mp.wait(900);
  });
  await closeUp("3b-swap-as-big-button");
  await run(async () => {
    const squares = [...ui.ARGON.components.weaponSets.element.querySelectorAll(".set[data-slot]")];
    squares.find(e => /sword/.test(e.style.backgroundImage))?.click(); await mp.wait(900);
  });

  phase = "counting";
  const count = await run(async () => {
    const out = {};
    const id = await mp.attack("MP Abomination", "Cleaver"); out.two = mp.squares();
    await game.messages.get(id).delete(); await mp.wait(900); out.undone = mp.squares();
    await mp.attack("MP Abomination", "Throw Flesh"); out.swapped = mp.squares();
    await mp.attack("MP Abomination", "Crush"); out.last = mp.squares();
    return out;
  });
  check("two Cleavers use up the Cleaver", same(count.two, { sword: "spent", anchor: "allowed 1", bones: "swap 1" }), JSON.stringify(count.two));
  check("deleting a card gives the attack back", same(count.undone, { sword: "allowed 1", anchor: "allowed 1", bones: "swap 2" }), JSON.stringify(count.undone));
  check("a swap takes one attack away, whichever it was", same(count.swapped, { sword: "allowed 1", anchor: "allowed 1", bones: "swap 1" }), JSON.stringify(count.swapped));
  check("after the last attack nothing is allowed", same(count.last, { sword: "spent", anchor: "spent", bones: "spent" }), JSON.stringify(count.last));
  await shot("4-bar-spent");
  await closeUp("4b-bar-spent-close");
  const old = await run(async () => {
    const buttons = [...document.querySelectorAll('#chat [data-gsma="reset"]')];
    if ( buttons.length < 2 ) return false;
    buttons[0].click(); await mp.wait(800); return true;
  });
  check("Start count over on an older card leaves this turn's count alone", old && same(await run(() => mp.squares()), count.last));
  // "Start count over" on the turn's card.
  await page.evaluate(() => { ui.sidebar.toggleExpanded(true); ui.sidebar.changeTab?.("chat", "primary"); });
  await page.locator('#chat [data-gsma="reset"], .chat-log [data-gsma="reset"]').last().click();
  await page.waitForTimeout(1000);
  check("Start count over does", same(await run(() => mp.squares()), fresh.small));
  await run(() => mp.use("MP Abomination", "Hook Pull"));
  check("a bonus action doesn't count", same(await run(() => mp.squares()), fresh.small));
  await run(() => mp.use("MP Abomination", "Reeking Corpse"));
  check("a feature without an action doesn't count", same(await run(() => mp.squares()), fresh.small));
  await run(() => mp.use("MP Abomination", "Vile Breath"));
  const breath = await run(() => ({ ...mp.squares(), ...mp.marks() }));
  check("another action instead turns the marks off", !Object.keys(breath).length, JSON.stringify(breath));

  phase = "other turns";
  const notIts = await run(async () => { await mp.next(); await mp.wait(500); return mp.squares(); });
  check("on another creature's turn nothing is marked", !Object.keys(notIts).length, JSON.stringify(notIts));
  const again = await run(async () => { await mp.goTo("MP Abomination"); await mp.wait(500); return mp.squares(); });
  check("a new turn starts a new count", same(again, fresh.small), JSON.stringify(again));
  check("a feature's Use button posts its card", await run(async () => {
    const n = game.messages.size;
    const el = [...document.querySelectorAll('[data-gsma="use"]')].find(b => /Item\./.test(b.dataset.uuid) && fromUuidSync(b.dataset.uuid)?.name === "Reeking Corpse");
    el?.click(); await mp.wait(2000);
    const got = game.messages.contents.slice(n).some(m => m.type === "usage" && m.getAssociatedItem()?.name === "Reeking Corpse");
    for ( const a of foundry.applications.instances.values() ) if ( a.constructor.name.includes("Usage") ) await a.close();
    return got;
  }));

  phase = "settings";
  const off = await run(async MOD => {
    await game.settings.set(MOD, "highlight", false); await mp.wait(500); const marks = mp.squares();
    await game.settings.set(MOD, "highlight", true); await mp.wait(500); const on = mp.squares();
    await game.settings.set(MOD, "multiattack", false); await game.settings.set(MOD, "turns", false); await game.settings.set(MOD, "events", false);
    const silent = [...await mp.next(), ...await mp.next(), ...await mp.next()].length;
    for ( const k of ["multiattack", "turns", "events"] ) await game.settings.set(MOD, k, true);
    return { marks, on, silent, turn: game.combat.combatant.name };
  }, MOD);
  check("the settings turn marks and whispers off and on", !Object.keys(off.marks).length && same(off.on, fresh.small) && off.silent === 0, JSON.stringify(off));

  phase = "the wording window";
  await run(async MOD => game.modules.get(MOD).api.edit(mp.actor("MP Oddity")), MOD);
  const editor = page.locator(".gsma-editor");
  await editor.waitFor({ timeout: 10000 });
  await page.fill(".gsma-editor [name=wording]", "It makes three Flail attacks and one Bonk attack.");
  await page.waitForTimeout(300);
  const partial = await editor.locator(".gsma-preview").innerText();
  await shot("5-editor");
  const row = await run(() => {
    const at = e => e.getBoundingClientRect();
    const [app, label, box] = [".gsma-editor", ".gsma-off-row label", ".gsma-off-row input"].map(q => at(document.querySelector(q)));
    return { inside: box.width > 0 && box.right <= app.right, sameLine: box.top < label.bottom && box.bottom > label.top, height: Math.round(label.height) };
  });
  check("the tick box sits beside its label, inside the window", row.inside && row.sameLine && row.height < 45, JSON.stringify(row));
  await page.fill(".gsma-editor [name=wording]", "It makes three Flail attacks.");
  const whole = await editor.locator(".gsma-preview").innerText();
  check("the window reads the wording as it's typed", /3 × Flail/.test(partial) && /bonk/i.test(partial) && /3 × Flail/.test(whole) && !/bonk/i.test(whole), JSON.stringify({ partial, whole }));
  await editor.locator("select[name^='when.']").first().selectOption("turnStart");
  await editor.locator("button[type=submit]").click();
  await page.waitForTimeout(1000);
  const saved = await run(async () => {
    await mp.goTo("MP Abomination"); await mp.goTo("MP Oddity"); // and once more, for a card with the new choices
    const cards = await mp.goTo("MP Oddity"); await mp.bind("MP Oddity");
    return { card: cards.find(c => c.kind === "turn")?.text, small: mp.squares(), flags: game.actors.getName("MP Oddity").flags["grainserver-monster-prompts"] };
  });
  check("saved wording makes the card and the marks", /3 × Flail/.test(saved.card) && /Now, at the start of its turn.*Hop/.test(saved.card) && same(saved.small, { target: "allowed 3" }), JSON.stringify(saved));
  const cleared = await run(async MOD => { await game.modules.get(MOD).api.setWording(mp.actor("MP Oddity"), ""); return game.modules.get(MOD).api.read(mp.actor("MP Oddity")).multiattacks[0].status; }, MOD);
  check("clearing the wording goes back to the sheet", cleared === "unread", cleared);
  const menu = await run(async () => {
    const sheet = game.actors.getName("MP Oddity").sheet; await sheet.render({ force: true }); await mp.wait(800);
    const labels = [...sheet._headerControlButtons()].map(c => c.label); await sheet.close();
    const hero = game.actors.getName("MP Hero").sheet; await hero.render({ force: true }); await mp.wait(800);
    const heroLabels = [...hero._headerControlButtons()].map(c => c.label); await hero.close();
    return { labels, heroLabels };
  });
  check("the sheet's menu opens it, for monsters only", menu.labels.includes("GSMA.Menu") && !menu.heroLabels.includes("GSMA.Menu"), JSON.stringify(menu));

  phase = "death";
  const death = await run(async () => { const n = game.messages.size; await mp.actor("MP Abomination").applyDamage(500); await mp.wait(1200); return mp.cards(n).map(c => c.text); });
  check("dropping to 0 brings what happens when it dies", death.length === 1 && /dropped to 0 hit points.*Burst/.test(death[0]), JSON.stringify(death));
  await page.waitForTimeout(800);
  await shot("6-event-cards");

  phase = "a group";
  const group = await run(async () => {
    const scene = game.scenes.getName("MP Scene");
    const data = [];
    for ( let i = 0; i < 3; i++ ) data.push((await game.actors.getName("MP Abomination").getTokenDocument({ x: 1500 + i * 100, y: 1500 })).toObject());
    const tokens = await scene.createEmbeddedDocuments("Token", data);
    await game.combat.createEmbeddedDocuments("Combatant", tokens.map(t => ({ tokenId: t.id, sceneId: scene.id, actorId: t.actorId, initiative: 1 })));
    const n = game.messages.size;
    await Promise.all(tokens.map(t => t.actor.rollSavingThrow({ ability: "con" }, { configure: false }))); await mp.wait(1500);
    return mp.cards(n).map(c => c.text);
  });
  check("a group's saving throws make one whisper", group.length === 1 && /MP Abomination \(3\) makes a saving throw/.test(group[0]), JSON.stringify(group));

  phase = "clean up";
  await run(async () => ui.ARGON.bind(null));
  await removeFixtures();
  check("no errors or warnings from the module", !errors.length, errors.join("\n"));
  if ( others.size ) console.log("other page errors (not from this module):", [...others].join(" | "));
  await page.evaluate(() => game.logOut?.());
} catch (e) {
  check("run finished", false, e.stack);
} finally {
  await browser?.close().catch(() => {});
}
const passed = results.filter(r => r.ok).length;
console.log(`\n${passed}/${results.length} checks passed`);
process.exitCode = passed === results.length ? 0 : 1;
