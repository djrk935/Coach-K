# Coach K

> **An AI fitness coach that actually coaches.** Form analysis from video. Evidence-based programming. Long-term memory across sessions. Branded program PDFs you'd actually save. Runs on Cloudflare's edge.

<sub>Built by **Dayan Kijege** — Software developer apprentice, Austin TX · [LinkedIn](https://www.linkedin.com/in/dayan-kijege) · [dayanusa7@gmail.com](mailto:dayanusa7@gmail.com) · MIT License</sub>

<p align="center">
  <img src="screenshots/hero.png" alt="Coach K UI" width="800" />
</p>

---

## Screenshots

<img src="docs/screenshots/home.png" alt="Coach K chat UI on desktop" width="640" />&nbsp;<img src="docs/screenshots/home-mobile.png" alt="Coach K chat UI on mobile" width="180" />

## What it does

- **Talks like a real coach** — Motivational Interviewing playbook, drip-intake (no questionnaires), reads your "why" before your "what." Adapts tone to who you are.
- **Watches your form** — Drop a video. The browser extracts ~5 keyframes locally and only those reach the model — your video never uploads. Coach K reads the rep as a temporal sequence (setup → bottom → lockout), names faults specifically, and prescribes from a curated database of evidence-based corrective drills.
- **Adapts as you train** — Logs workouts, body metrics, meals, and pain. Auto-detects PRs, computes adherence vs your weekly target, and surfaces deload windows from training-load heuristics.
- **Remembers everything** — RAG over a per-user Vectorize index. Mention your knee in week 2; in week 7 Coach K opens with "how's that knee felt since you switched to high-bar?"
- **Generates real documents** — Polished dark-theme PDFs (workout programs, weekly meal plans, milestone roadmaps) with proper layout — not Markdown dumps.
- **Sport-aware** — Vetted training pillars for basketball, soccer, running, powerlifting (vertical jump drills, repeat sprint ability, etc.). Coach K consults the database before designing a sport-specific program.

## Architecture

```
┌────────────────────────────────────────────────────────────┐
│  Client (React + Tailwind, dark theme, mobile-first)        │
│   ─ Chat UI · drag-drop attachments · stats sidebar         │
│   ─ Client-side video → keyframes (privacy)                 │
└────────────────────────────────────────────────────────────┘
                       │ WebSocket
                       ▼
┌────────────────────────────────────────────────────────────┐
│  Durable Object (one per user) — agents SDK ChatAgent       │
│   ─ State: profile, workouts, meals, pain, body, PRs        │
│   ─ Memory write/read (Vectorize)                           │
│   ─ Tool execution (14 typed tools)                         │
│   ─ Streaming chat (Vercel AI SDK)                          │
└────────────────────────────────────────────────────────────┘
        │              │              │              │
        ▼              ▼              ▼              ▼
   Anthropic /     Workers AI       Vectorize       pdf-lib
   GitHub /         (embeddings)    (per-user        (branded
   Workers AI       bge-base-       namespace,       red/black
   (chat brain)     en-v1.5)        768d, cosine)    PDFs)
```

| Component    | Tech                                                    |
| ------------ | ------------------------------------------------------- |
| Compute      | Cloudflare Workers + Durable Objects                    |
| Chat brain   | Pluggable: Anthropic / GitHub Models / Workers AI       |
| Embeddings   | Workers AI `bge-base-en-v1.5` (free)                    |
| Memory       | Cloudflare Vectorize (per-user namespace, cosine, 768d) |
| Frontend     | React 19 + Tailwind + Streamdown                        |
| Document gen | pdf-lib (server-side, branded dark-theme renderer)      |
| Streaming    | Vercel AI SDK                                           |

## Quick start

### 1. Clone and install

```bash
git clone <this-repo>
cd coach-k
npm install
```

### 2. Create the memory index (one-time)

Coach K's memory lives in Cloudflare Vectorize. Create the index in your account:

```bash
npx wrangler vectorize create coach-k-memory --dimensions=768 --metric=cosine
```

If you've created it before, this command will error with `vectorize.index.duplicate_name` — that's fine, the index is already there. Verify with `npx wrangler vectorize list`.

### 3. Pick a chat provider

Copy the example secrets file:

```bash
cp .dev.vars.example .dev.vars
```

Then edit `.dev.vars` and uncomment **one** option:

- **`GITHUB_TOKEN`** — Free for GitHub Education / Copilot users. Get a fine-grained token at https://github.com/settings/tokens with `Models: Read-only` permission. Uses GPT-4o.
- **`ANTHROPIC_API_KEY`** — Paid. Best quality (Claude Opus 4.7 with adaptive thinking + prompt caching). Get a key at https://console.anthropic.com.
- **Neither** — Coach K falls back to Workers AI Llama 4 Scout (free tier, ~10k neurons/day).

### 4. Run

```bash
npm run dev
```

Open the URL Wrangler prints (typically `http://localhost:5173`).

## Deploy

```bash
# Set the secret on the deployed Worker (pick the same provider you used locally)
npx wrangler secret put GITHUB_TOKEN
# or: npx wrangler secret put ANTHROPIC_API_KEY

# Deploy
npm run deploy
```

The Worker URL will be `<name>.<your-subdomain>.workers.dev`. Update `name` in `wrangler.jsonc` first if you want a different subdomain.

## Privacy

- **Videos never leave your device.** The browser extracts keyframes and only those frames are sent to the model.
- **Memory is per-user-instance.** Each Durable Object has its own Vectorize namespace; multiple users on the same deployment never see each other's memories.
- **Secrets stay on Cloudflare.** API keys live in encrypted secret storage, never in source.

## Tools the agent has

| Domain           | Tool                               |
| ---------------- | ---------------------------------- |
| Profile          | `getProfile`, `updateProfile`      |
| Memory recall    | `searchMemory`                     |
| Workouts         | `logWorkout`, `getWorkoutHistory`  |
| Body metrics     | `logBodyMetrics`, `getBodyMetrics` |
| Pain             | `logPain`                          |
| Nutrition        | `calculateNutrition`, `logMeal`    |
| Form correctives | `getCorrectiveDrills`              |
| Sport programs   | `getSportTrainingPillars`          |
| Stats            | `getCoachingSnapshot`              |
| Document         | `generatePDF`                      |

## Project layout

```
src/
  server.ts          The Durable Object (ChatAgent) + all tools
  app.tsx            React UI — chat, sidebar, hero
  state.ts           FitnessState schema + normalization
  signals.ts         Pure-function analytics (PRs, adherence, deload, trend)
  correctives.ts     Curated database of 15 movement faults + drills
  sports.ts          Sport-specific training pillars (basketball, soccer, running, powerlifting)
  styles.css         Brand tokens + Tailwind
  client.tsx         React entry point
```

## Credits

Coach K is original work by **Dayan Kijege**. It was scaffolded on top of the [Cloudflare Agents Starter](https://github.com/cloudflare/agents-starter) (MIT-licensed) — gratitude to the Cloudflare team for the foundation. The agent design, system prompt, tools, UI, PDF renderer, signals, and curated corrective-drill / sport-pillar databases are all original contributions.

Notable open-source dependencies (used under their respective licenses): Cloudflare Workers / Durable Objects / Vectorize / Workers AI, the [Cloudflare Agents SDK](https://github.com/cloudflare/agents), [Vercel AI SDK](https://github.com/vercel/ai), [Anthropic SDK for AI SDK](https://sdk.vercel.ai/providers/ai-sdk-providers/anthropic), [pdf-lib](https://github.com/Hopding/pdf-lib), [React](https://react.dev), [Tailwind CSS](https://tailwindcss.com), [Streamdown](https://github.com/streamdown/streamdown), and [Phosphor Icons](https://phosphoricons.com).

## License

MIT — see [LICENSE](./LICENSE). © 2026 Dayan Kijege.

## Contact

**Dayan Kijege** · Software developer apprentice based in Austin, Texas
[LinkedIn](https://www.linkedin.com/in/dayan-kijege) · [dayanusa7@gmail.com](mailto:dayanusa7@gmail.com)
