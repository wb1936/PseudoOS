# PseudoOS Studio

**Live demo:** https://wb1936.github.io/PseudoOS/

A programmable simulated OS with five creation experiences and one global **Parallel Universes** timeline:

1. **Business Digital Twin** — describe a business, role or workflow; reviewed cached examples compile into scripted PseudoOS workdays with intent, specialist-app planning, runbooks and provenance. (Static demo replays reviewed cached examples; live generation runs in the local Studio build.)
2. **App Prototyping & Store** — Microsoft Store-style prompt → local app factory (timeline video editor, layer photo editor, flow automation) → validated package → install → interactive app runtime with timeline/layers/flow state.
3. **Product Launch Video** — copyable capture skill (`launch-skill.md`), upload a stored zip/`launch.json` of real app states, or prompt a launch video; playable OS scene timeline with camera motion, effects, transitions, burned-in grounded captions and timeline JSON export.
4. **AI Agent Playground** — three visible example prompts (find photos, MS Paint flower, photo + draft) driven step by step in the live OS by a deterministic scripted agent with state-derived verification checks.
5. **Employee Onboarding** — an OpenRefine-inspired venue-data cleanup tool loaded from an onboarding skill: six verified steps, native in-app tutorial highlights, hints-off retry, checkpoint/resume, and a Mail Compose handoff draft with the clean CSV attached (not sent).

**Parallel Universes timeline** records every live OS action; open it to scrub, restore a recorded position, compare A/B, and return live without losing the parked workspace. **OS scripting console** runs a script against the live PseudoOS engine (`os.snapshot/load/dispatch/batch/record/finish/getState/stop/subscribe`). The browser shows an offline notice in this static build; real-URL proxying and local paid generation are available in the local Studio server build.

## Honesty

PseudoOS is pre-existing technology (base simulator, OS shells, apps, scripting engine), disclosed separately from the new Studio shell, five experiences, timeline, compiler, app factory, launch player, onboarding lesson engine and evidence. This hosted demo replays reviewed cached Digital Twin examples and uses no owner API keys. The agent is a fixed script, not a live model. App archetypes use local keyword planning. Internal people/records and `.test` sites are fictional. Launch output is a playable timeline/JSON, not an encoded video. The optional OpenRouter BYOK widget is isolated and memory-only; it is not wired to Digital Twin generation.

## Run locally (static)

```bash
python -m http.server 8000 --directory .
```

Built with Preact, immer, zod, papaparse, lucide-preact and pdfjs-dist (licenses in `os/licenses.txt`). PseudoOS icon atlases/device images are part of the pre-existing simulator; see the local project's audit notes for provenance questions.
