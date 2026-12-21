---
name: launch-video-skill
description: Turn a working app into a short cinematic product launch video by writing launch.json (states + screens) into a zip. No code, no network, no customer data.
---

# Product Launch Video skill

You are given a working app (its screens, states and actions). Write one `launch.json`
manifest that a PseudoOS Launch Studio player turns into a playable OS scene timeline:
each screen shows a real state of the app, a caption grounded in that state, a camera
move, effects and a transition.

## Output

Create a folder `launch-export/` containing:

- `launch.json` — the manifest below (required, at the zip root).
- `notes.md` — optional: what the video shows and any limitation.

Zip the folder with **stored (uncompressed) entries** and upload it, or paste the
folder contents as files JSON (`{ "launch.json": "<json>", "notes.md": "..." }`).
Only `launch.json` is read; other files are listed back to the user.

Do not include source code, secrets, real customer data, URLs or executable content.
Do not claim the launch video reproduces the whole product.

## Manifest v1

```json
{
  "version": 1,
  "title": "Photoshop Retouch launch",
  "app": { "id": "photoshop-retouch", "name": "Photoshop Retouch", "accent": "#10b981" },
  "states": [
    {
      "id": "open",
      "state": {
        "type": "layers", "width": 1920, "height": 1080,
        "layers": [
          { "id": "bg", "name": "Background", "visible": true, "opacity": 1, "blend": "normal" },
          { "id": "subject", "name": "Subject cutout", "visible": true, "opacity": 0.9, "blend": "normal" },
          { "id": "grade", "name": "Colour grade", "visible": true, "opacity": 0.35, "blend": "soft-light" }
        ]
      }
    },
    {
      "id": "graded",
      "state": {
        "type": "layers", "width": 1920, "height": 1080,
        "layers": [
          { "id": "bg", "name": "Background", "visible": true, "opacity": 1, "blend": "normal" },
          { "id": "subject", "name": "Subject cutout", "visible": true, "opacity": 0.9, "blend": "normal" },
          { "id": "grade", "name": "Colour grade", "visible": false, "opacity": 0.35, "blend": "soft-light" }
        ]
      }
    }
  ],
  "screens": [
    {
      "id": "opening",
      "title": "Opening workspace",
      "caption": "Photoshop Retouch · 3 layers",
      "state": "open",
      "os": "win11",
      "duration": 2400,
      "motion": { "camera": "push-in", "from": { "scale": 1, "x": 0, "y": 0 }, "to": { "scale": 1.08, "x": 0, "y": -1 }, "easing": "ease-out", "duration": 1800 },
      "effects": [{ "type": "caption-in", "at": 0.08, "duration": 500 }, { "type": "glow", "at": 0.3, "duration": 1200 }],
      "transition": { "type": "cut", "duration": 0 }
    },
    {
      "id": "grade-off",
      "title": "Hide colour grade",
      "caption": "Hide colour grade · 2 visible layers",
      "state": "graded",
      "os": "mac",
      "duration": 3000,
      "motion": { "camera": "focus", "from": { "scale": 1.02, "x": 0, "y": 0 }, "to": { "scale": 1.06, "x": 0, "y": -1 }, "easing": "ease-in-out", "duration": 1600 },
      "effects": [{ "type": "spotlight", "at": 0.1, "duration": 900 }, { "type": "pulse", "at": 0.55, "duration": 400 }],
      "transition": { "type": "dissolve", "duration": 350 }
    },
    {
      "id": "finale",
      "title": "Finished result",
      "caption": "Photoshop Retouch · 3 layers · grade hidden",
      "state": "graded",
      "os": "win11",
      "duration": 2600,
      "motion": { "camera": "pull-out", "from": { "scale": 1.08, "x": 0, "y": -1 }, "to": { "scale": 1, "x": 0, "y": 0 }, "easing": "ease-out", "duration": 1800 },
      "effects": [{ "type": "caption-in", "at": 0.05, "duration": 500 }, { "type": "glow", "at": 0.4, "duration": 1400 }],
      "transition": { "type": "dissolve", "duration": 500 }
    }
  ]
}
```

## Rules the validator enforces

- `version` must be `1`; `title` is required. `app` is optional (`id` simple identifier,
  `name` non-empty, `accent` hex `#rrggbb`).
- `states` must contain at least one `{ id, state }`; state ids are unique; each `state`
  is the real state object the app is in at that moment (screenshots come from it).
- `screens` must contain at least one screen, in play order. Each screen needs a unique
  `id`, a `title`, a `caption` (160 characters max) and a `state` that is either a state
  id from `states` or an inline state object. Unknown state ids fail.
- **Captions are grounded in state.** A caption must reuse at least one word of 4+
  letters or one number that appears in the screen's `title`, `source` or `state`
  (for example a record id, count, price or status). Marketing copy with no link to the
  state fails validation. Use 3–6 screens: opening, one per meaningful action, finale.
- `os` (default `win11`) is one of `win11`, `win10`, `win7`, `winxp`, `mac`, `android`,
  `ios`. If a state has its own `os` field it is set to the screen's `os`.
- `duration` (default `3000`) is 600–20000 ms. `transition.type` is one of `cut`,
  `dissolve`, `slide`, `wipe`; `transition.duration` 0–2000 ms.
- `motion` is optional (defaults to a focus move). `motion.camera` is one of `static`,
  `push-in`, `pull-out`, `pan-left`, `pan-right`, `focus`, `tilt-up`; `motion.easing` is
  one of `linear`, `ease-in`, `ease-out`, `ease-in-out`; `from` and `to` each carry a
  positive `scale` and numeric `x`, `y`; `motion.duration` 0–10000 ms.
- `effects` is optional (defaults to spotlight + pulse). Each entry is `{ type, at?,
  duration? }`; `type` is one of `caption-in`, `spotlight`, `glow`, `blur-in`, `pulse`,
  `shake`, `type-on`; `at` is 0–1 across the scene; `duration` 0–5000 ms.
- `camera` is optional; when given it needs positive `width` and `height` (defaults to
  1360×540, or 400×590 for `android`/`ios`).

## Before you answer

Parse your `launch.json`, confirm every screen's `state` resolves, every caption reuses
a word or number from its state or title, and list the scenes in order. If a real app
state cannot be expressed in this manifest, leave it out and say so in your reply.
