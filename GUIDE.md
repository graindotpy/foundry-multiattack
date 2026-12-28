---
category: Running combat
audience: GM
---

# Monster Prompts

Whispers you what a monster's multiattack allows and which of its features matter right now, and marks the attacks it has left on Argon's combat bar.

## What it's for

A monster's sheet holds a lot you only need at one moment: how many attacks it makes and with what, the aura that hurts whoever starts a turn beside it, the burst when it dies. This module reads the sheet for you and tells you at that moment, so you can play the monster without its sheet open.

Only you see any of it. It works for monsters and other NPCs that no player controls, and it never changes hit points or applies anything.

## When to use it

Turn it on in any D&D 5e world and leave it on. It only speaks during combat, when you move the turns forward in the combat tracker. The marks on the bar need **Argon - Combat HUD**. Without it you still get the whispers.

## How it plays at the table

### At the start of a monster's turn

You get a whisper with:

- **Its multiattack** in short, such as "2 × Cleaver, 1 × Crush" and what an attack can be swapped for, with the sheet's own text below it.
- **What happens now**, such as regrowing hit points.
- **What to keep in mind this turn**, such as Pack Tactics, folded up. Click a name to read it.
- **What comes at the end of its turn.**
- On the first turn of that kind of monster in the fight, **everything else it has that isn't an action**, folded up too.

**Use** posts a feature's own card, with its saving throw and damage buttons.

### Marks on Argon's bar

On its turn, the attacks its multiattack still allows glow green, with the number left in the corner. An attack that can replace another one has an amber mark. An attack that's used up is dimmed. A button that opens a list is outlined when there's an allowed attack inside.

- The numbers go down as you attack, from the bar or from the sheet.
- When attacks share a count ("three attacks, using Greatsword or Longbow"), each shows the number left between them.
- When there's a choice, the first attack settles which one it is.
- Opportunity attacks, bonus actions and legendary actions don't count. If the monster uses a different action first, the marks disappear.
- Rolled one by mistake? Delete its chat message and the attack comes back. **Start count over** on the whisper clears the count.

The marks are a guide. Nothing stops you from attacking more often.

### Between turns

You also get a whisper with the feature's text when:

- another creature starts or ends its turn inside a monster's aura. This includes creatures on the monster's own side and characters at 0 hit points, so you decide who is really affected. Only when the feature's text says enemies (or allies) is the other side left out. The dead are skipped: characters after a third failed death save or with the Dead condition, and other NPCs at 0 hit points unless they're important or have the Unconscious condition. Height isn't measured
- a monster is hurt and has a feature that answers it, once a round
- a monster falls to half its hit points or to 0, and something happens then
- a monster makes a saving throw and has something that helps, such as Magic Resistance
- a monster's turn ends and something happens then

When several of the same monster are hit or save together, you get one whisper for all of them.

If you use Icecrown Citadel Automation, the features it already rolls for you aren't repeated.

### When the wording is unusual

Most multiattacks read well. When one doesn't, the whisper says so and shows the text as it is. Click **Edit** on the whisper, or pick **Monster Prompts** in the menu at the top of the monster's sheet, and:

- write the multiattack in plain words, using the attacks' names. You see right away how it's read
- or turn it off for that monster
- choose when each feature is shown, how close "nearby" is, or never

Your choices belong to the monster in the Actors list, so every copy of it on a map uses them. The sheet's own text isn't touched.

## Settings

In **Configure Settings**, under this module's name.

| Setting | Who | Default | What it does |
| --- | --- | --- | --- |
| Whisper the multiattack | GM | On | Sends the multiattack at the start of a monster's turn. |
| Mark allowed attacks on Argon's bar | GM | On | Shows the marks and the numbers left on Argon's bar. |
| Remind me of features on a monster's turn | GM | On | Adds the features that matter on its turn to the whisper, and the full list on its first turn. |
| Remind me of features at other moments | GM | On | Sends the whispers for auras, being hurt, saving throws, dropping to 0 and the end of a turn. |
