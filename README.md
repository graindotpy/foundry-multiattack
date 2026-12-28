# [Grainserver] Monster Prompts

A Foundry VTT v14 module for dnd5e that helps a GM play a monster without its sheet open. It whispers what the
monster's multiattack allows and which of its features matter at that moment, and marks the attacks it has left on the
bar of [Argon - Combat HUD](https://github.com/theripper93/enhancedcombathud). The GM-facing guide is
[GUIDE.md](GUIDE.md).

## Install

Manifest URL:

```
https://github.com/graindotpy/foundry-multiattack/releases/latest/download/module.json
```

Foundry v14 only (verified 14.371) with dnd5e 6 (verified 6.1.2). Argon 6.0.9 with its dnd5e module 6.1.3 is optional:
without it there are whispers but no marks. The module's id is `grainserver-monster-prompts`.

## How it works

- `scripts/text.mjs` turns a description into plain words, with every mention of one of the creature's items (written
  out, or as a link) replaced by a marker.
- `scripts/multiattack.mjs` reads a Multiattack description into a plan: options, each a list of "n attacks with any of
  these items", and swaps. `remainingOf` works out what is left after the attacks made so far, keeping every reading
  that still fits.
- `scripts/features.mjs` decides from a feature's wording when it matters (start or end of its turn, another creature's
  turn nearby, being hurt, dying, saving throws, every turn, or once), and whether a nearby creature's turn counts for
  everyone, enemies only or allies only.
- `scripts/rules.mjs` holds the other decisions: what counts as an attack, distances, grouping.

These four use no Foundry globals and are covered by the unit tests. `model.mjs` reads actors, `cards.mjs` builds the
whispers, `argon.mjs` marks the bar, `editor.mjs` is the window, and `main.mjs` holds the hooks.

The active GM's client alone sends whispers and counts attacks. It counts `usage` and `attack` chat messages on the
creature's own turn. A card and the attack rolled from it are one attack, and an entry whose message was deleted no
longer counts. The count is kept on the encounter (`flags.grainserver-monster-prompts.turn`), and each GM's client draws
the marks from it. On Argon's bar the module only adds classes and a badge to Argon's own elements.

What the GM sets in the window is kept on the sidebar actor (`flags.grainserver-monster-prompts`), so every token of it
shares it. Features that ICC Automation already rolls are only listed on the first turn, not prompted again.

## API

`game.modules.get("grainserver-monster-prompts").api`:

- `read(actor)`: the multiattacks as read (with `status` "read", "partial" or "unread") and when each feature is shown.
- `setWording(actor, text)`: read the multiattack from this text instead of the sheet. Empty goes back to the
  sheet. It also turns the multiattack back on if it was turned off for that creature.
- `setFeature(actor, itemId, { when, range })`: when to show a feature (see `MOMENTS` in `features.mjs`, or "auto").
- `edit(actor)`: open the window.

## Development

- `npm test` runs the unit tests.
- `node tests/live/run-live.mjs [instance]` runs the live test on a private Foundry v14 instance with FoundryKeeper's
  `fk-live` tool (Adam-PC, with `FK_LIVE_HOME` set to the `live-test-v14` folder). It needs unzipped copies of
  `enhancedcombathud` and `enhancedcombathud-dnd5e` in `argon-test-modules` there. Screenshots go to
  `monster-prompts-shots`.

## Releases

Every merge to `main` publishes a GitHub release (`.github/workflows/release.yml`): version = MAJOR.MINOR from
`module.json` plus the workflow run number, and the zip + `module.json` are attached so the manifest URL above
always points at the latest build.
