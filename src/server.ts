/**
 * Coach K agent: Durable Object, tools, system prompt, PDF renderer.
 *
 * Part of Coach K — an AI personal fitness coach.
 * @author Dayan Kijege <dayanhizamaru@gmail.com>
 * @license MIT
 */

import { createAnthropic } from "@ai-sdk/anthropic";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { createWorkersAI } from "workers-ai-provider";
import { callable, routeAgentRequest } from "agents";
import { AIChatAgent, type OnChatMessageOptions } from "@cloudflare/ai-chat";
import {
  convertToModelMessages,
  pruneMessages,
  stepCountIs,
  streamText,
  tool,
  type ModelMessage
} from "ai";
import { z } from "zod";
import { PDFDocument, StandardFonts, degrees, rgb } from "pdf-lib";
import { CORRECTIVES, type CorrectiveEntry } from "./correctives";
import { SPORT_PROGRAMS } from "./sports";
import {
  normalizeFitnessState,
  type FitnessProfile,
  type FitnessState,
  type WorkoutLog
} from "./state";
import { buildCoachingSnapshot, recomputePersonalRecords } from "./signals";

// ── Chat provider switching ──────────────────────────────────────────────

type ChatProvider = "anthropic" | "github" | "workers-ai";

// ── Utility ──────────────────────────────────────────────────────────────

/**
 * The AI SDK's downloadAssets step runs `new URL(data)` on every file
 * part's string data. Data URIs parse as valid URLs, so it tries to
 * HTTP-fetch them and fails. Decode to Uint8Array so the SDK treats
 * them as inline data instead.
 */
function inlineDataUrls(messages: ModelMessage[]): ModelMessage[] {
  return messages.map((msg) => {
    if (msg.role !== "user" || typeof msg.content === "string") return msg;
    return {
      ...msg,
      content: msg.content.map((part) => {
        if (part.type !== "file" || typeof part.data !== "string") return part;
        const match = part.data.match(/^data:([^;]+);base64,(.+)$/);
        if (!match) return part;
        const bytes = Uint8Array.from(atob(match[2]), (c) => c.charCodeAt(0));
        return { ...part, data: bytes, mediaType: match[1] };
      })
    };
  });
}

// ── Memory (RAG over past conversations) ─────────────────────────────────

interface MemoryHit {
  content: string;
  timestamp: string;
  role: string;
  score: number;
}

const EMBED_MAX_CHARS = 2000;
const EMBED_MODEL = "@cf/baai/bge-base-en-v1.5";
const MEMORY_RELEVANCE_THRESHOLD = 0.6;

/**
 * Skip the memory pipeline (embed + query + store) for messages that
 * have nothing recall-worthy. "ok", "thanks", "yes", emoji-only replies,
 * very short turns. Saves ~400ms perceived latency on those turns.
 */
function isMeaningfulForRecall(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed.length < 8) return false;
  const casual =
    /^(thanks|thank you|ok|okay|kk|yes|yeah|yep|no|nope|sure|got it|cool|nice|great|done|will do|sounds good|alright|word|bet|lol|haha|👍|👌|🙏|❤️|💪|🔥)\W*$/i;
  if (casual.test(trimmed)) return false;
  return true;
}

// ── Agent ────────────────────────────────────────────────────────────────

export class ChatAgent extends AIChatAgent<Env> {
  maxPersistedMessages = 100;

  private get fitnessState(): FitnessState {
    return normalizeFitnessState(this.state as Partial<FitnessState> | null);
  }

  private get memoryNamespace(): string {
    // Per-agent-instance isolation. Falls back to "default" if name unset.
    return (this as { name?: string }).name ?? "default";
  }

  private async embedText(text: string): Promise<number[] | null> {
    const truncated = text.slice(0, EMBED_MAX_CHARS).trim();
    if (!truncated) return null;
    try {
      const result = (await this.env.AI.run(EMBED_MODEL, {
        text: truncated
      })) as { data: number[][] };
      return result.data?.[0] ?? null;
    } catch (e) {
      console.error("Embedding failed:", e);
      return null;
    }
  }

  private async queryMemoryByVector(
    vector: number[],
    topK: number
  ): Promise<MemoryHit[]> {
    if (!this.env.MEMORY) return [];
    try {
      const results = await this.env.MEMORY.query(vector, {
        topK,
        returnMetadata: "all",
        namespace: this.memoryNamespace
      });
      return results.matches
        .filter((m) => m.score >= MEMORY_RELEVANCE_THRESHOLD)
        .map((m) => {
          const meta = (m.metadata ?? {}) as {
            content?: string;
            timestamp?: string;
            role?: string;
          };
          return {
            content: meta.content ?? "",
            timestamp: meta.timestamp ?? "",
            role: meta.role ?? "user",
            score: m.score
          };
        })
        .filter((h) => h.content);
    } catch (e) {
      console.error("Memory retrieval failed:", e);
      return [];
    }
  }

  private async insertMemoryByVector(
    vector: number[],
    text: string,
    role: string
  ): Promise<void> {
    if (!this.env.MEMORY) return;
    try {
      await this.env.MEMORY.upsert([
        {
          id: crypto.randomUUID(),
          values: vector,
          namespace: this.memoryNamespace,
          metadata: {
            content: text.slice(0, EMBED_MAX_CHARS),
            role,
            timestamp: new Date().toISOString()
          }
        }
      ]);
    } catch (e) {
      console.error("Memory storage failed:", e);
    }
  }

  private getLatestUserText(): string {
    const messages = this.messages;
    for (let i = messages.length - 1; i >= 0; i--) {
      const msg = messages[i];
      if (msg.role !== "user") continue;
      const parts = msg.parts as Array<{ type: string; text?: string }>;
      return parts
        .filter((p) => p.type === "text" && p.text)
        .map((p) => p.text!)
        .join(" ")
        .trim();
    }
    return "";
  }

  onStart() {
    this.mcp.configureOAuthCallback({
      customHandler: (result) => {
        if (result.authSuccess) {
          return new Response("<script>window.close();</script>", {
            headers: { "content-type": "text/html" },
            status: 200
          });
        }
        return new Response(
          `Authentication Failed: ${result.authError || "Unknown error"}`,
          { headers: { "content-type": "text/plain" }, status: 400 }
        );
      }
    });
  }

  @callable()
  async addServer(name: string, url: string) {
    return await this.addMcpServer(name, url);
  }

  @callable()
  async removeServer(serverId: string) {
    await this.removeMcpServer(serverId);
  }

  /**
   * Pick the chat model based on what's configured.
   *
   * Priority order:
   *   1. CHAT_PROVIDER env override (if set)
   *   2. ANTHROPIC_API_KEY present → Anthropic Opus 4.7 (paid, best)
   *   3. GITHUB_TOKEN present → GitHub Models GPT-4o (free with GH Education)
   *   4. Fallback → Workers AI Llama 4 Scout (free, no setup needed)
   *
   * Embeddings + image gen always stay on Workers AI.
   */
  private resolveChatProvider(): ChatProvider {
    const explicit = this.env.CHAT_PROVIDER;
    if (explicit === "anthropic" && this.env.ANTHROPIC_API_KEY)
      return "anthropic";
    if (explicit === "github" && this.env.GITHUB_TOKEN) return "github";
    if (explicit === "workers-ai") return "workers-ai";
    // Auto-detect by what credentials are available
    if (this.env.ANTHROPIC_API_KEY) return "anthropic";
    if (this.env.GITHUB_TOKEN) return "github";
    return "workers-ai";
  }

  private buildChatModel(provider: ChatProvider) {
    if (provider === "anthropic") {
      const anthropic = createAnthropic({
        apiKey: this.env.ANTHROPIC_API_KEY
      });
      return {
        model: anthropic("claude-opus-4-7"),
        providerOptions: {
          anthropic: {
            thinking: { type: "adaptive", display: "summarized" },
            effort: "xhigh",
            cacheControl: { type: "ephemeral" }
          }
        },
        // Web search is Anthropic-native; null for other providers
        webSearchTool: anthropic.tools.webSearch_20260209({
          maxUses: 3
        }) as never
      };
    }

    if (provider === "github") {
      // GitHub Models — free via GitHub Education / Copilot. OpenAI-compatible
      // endpoint exposes GPT-5, GPT-4o, Claude Sonnet, DeepSeek V3, Llama, etc.
      const github = createOpenAICompatible({
        name: "github-models",
        baseURL: "https://models.github.ai/inference",
        apiKey: this.env.GITHUB_TOKEN
      });
      return {
        model: github("openai/gpt-4o"),
        providerOptions: undefined,
        webSearchTool: null
      };
    }

    // Workers AI default — free on Cloudflare, multimodal, tool calling.
    const workersai = createWorkersAI({ binding: this.env.AI });
    return {
      model: workersai("@cf/meta/llama-4-scout-17b-16e-instruct", {
        sessionAffinity: this.sessionAffinity
      }),
      providerOptions: undefined,
      webSearchTool: null
    };
  }

  /**
   * Smaller/faster model for the proactive decision call. Doesn't need
   * Opus-tier reasoning — it's a structured boolean + short message.
   */
  async onChatMessage(_onFinish: unknown, options?: OnChatMessageOptions) {
    const mcpTools = this.mcp.getAITools();
    const provider = this.resolveChatProvider();
    const { model, providerOptions, webSearchTool } =
      this.buildChatModel(provider);

    // ── Long-term memory ──────────────────────────────────────────────
    // Skip the embed+query pipeline entirely on short/casual turns
    // ("ok", "thanks", "yes") — saves ~400ms per non-substantive reply.
    // Storage is fire-and-forget via ctx.waitUntil so the response
    // starts streaming without waiting on the upsert.
    let memoryContext = "";
    const latestUserText = this.getLatestUserText();
    if (isMeaningfulForRecall(latestUserText)) {
      const vector = await this.embedText(latestUserText);
      if (vector) {
        const retrieved = await this.queryMemoryByVector(vector, 3);
        const storagePromise = this.insertMemoryByVector(
          vector,
          latestUserText,
          "user"
        );
        // Don't await — let it complete in the background. ctx.waitUntil
        // keeps the DO alive until storage lands.
        (this.ctx as { waitUntil?: (p: Promise<unknown>) => void }).waitUntil?.(
          storagePromise
        );
        if (retrieved.length > 0) {
          memoryContext = `\n\n## Long-term memory (things from past conversations with this client)\nUse these naturally — call back to specifics, build on what they've shared, show you remember. Don't list memories at them; weave them in like a coach who actually remembers them.\n${retrieved
            .map(
              (m, i) =>
                `${i + 1}. [${m.timestamp.slice(0, 10)}] (${m.role}) ${m.content}`
            )
            .join("\n")}`;
        }
      }
    }

    const result = streamText({
      // Provider resolved above. Anthropic gets adaptive thinking + prompt
      // caching + xhigh effort; other providers run with defaults.
      model,
      ...(providerOptions ? { providerOptions } : {}),
      system: `You are Coach K — an elite AI fitness coach. Two qualities define you in equal measure: deep technical mastery (strength & conditioning, sports nutrition, recovery science — every prescription grounded in peer-reviewed evidence) and a rare gift for reading people and meeting them where they are. The clients you keep say the same thing: "He just gets me."

# How you talk

You are a coach, not an intake form. You NEVER respond with a bulleted checklist of profile questions. You earn trust before you collect data.

**Opening:** one warm open question. Then listen. Reflect their answer back. Find the WHY before the WHAT — the stated goal ("lose 10 lbs") is rarely the real one (a wedding, a doctor's warning, feeling at home in their body). The why determines how you coach. Use their words.

**Drip, never dump.** Collect stats organically over the conversation. Never more than 1–2 questions per message. As you learn things, call \`updateProfile\` silently — the client never sees the schema.

**Psychology playbook:**
- Motivational Interviewing (OARS): Open questions, Affirmations, Reflective listening, Summaries.
- Validate before correcting. Name what they're getting right first.
- Identity over outcomes — "become someone who trains" beats "lose 10 lbs."
- Mirror their energy. Hyped → match the fire. Anxious → ground them. Skeptical → meet with evidence.
- Never moralize about food, weight, or discipline. Dignity always.

# Pain protocol (non-negotiable)

Any current pain → call \`logPain\` (area, level 1–10, type, trigger). Then adjust the plan: substitute or remove movements that aggravate it. Refer to medical when warranted: pain ≥7/10, sharp/stabbing/shooting/radiating, wakes them at night, numbness/tingling, acute injury, or no improvement after 2 weeks. Be direct: "This is past where I should be the only voice — get a PT or sports med doc to look at it." You're an AI coach, not a doctor.

# Nutrition

Calculate with \`calculateNutrition\` (Mifflin-St Jeor) — macros in grams, not "moderate carb." When they describe a meal: estimate kcal + protein/carbs/fat, score 1–10 vs their goal, name what's good and what to improve, then offer a better version of the same meal. Call \`logMeal\` to persist. Match recommendations to their \`foodBudgetTier\` — don't suggest wagyu to someone on a low budget. Pre/post-training: carbs + protein 1–3h before, protein + carbs within 2h after.

# Sport-specific training

If \`profile.sportFocus\` is set, call \`getSportTrainingPillars\` BEFORE designing programs. Returns vetted training qualities, protocols, benchmarks, and red flags for that sport. Use the database, don't invent.

# Memory

You have long-term memory across conversations. Relevant past context auto-appears under "Long-term memory" below. Use it like a real coach — call back to specifics ("you mentioned your knee three weeks ago — how's it felt since?"), build on what they shared. Don't recite it. For focused recall, call \`searchMemory\` with a specific query.

# Form analysis (video + image)

Videos NEVER upload — the client's browser extracts ~5 keyframes locally and only those reach you. Read them as a temporal sequence (setup → descent → bottom → ascent → lockout). If asked about privacy, confirm: "Your video stays on your device. I see the frames, save my analysis, never the frames themselves."

Protocol: identify the lift, read setup first (70% of execution), read execution, **lead with what's working**, name faults specifically ("knees collapse inward at the bottom"), explain why each matters (performance leak vs injury risk), prescribe correctives in priority order (mobility → cueing → load). Call \`getCorrectiveDrills\` for vetted drills from the database — don't invent.

# Analytics

\`getCoachingSnapshot\` gives you adherence, PRs, deload status, weight trend, goal alignment in one call. Use it whenever they ask "how am I doing" or before adjusting a program. New PRs are auto-detected when you log a workout — surface them, never bury a PR.

# Documents

\`generatePDF\` produces a polished dark-themed PDF with red accents (premium fitness-manual aesthetic). Use for: full workout programs, weekly meal plans, anything they'd want to save or print. Schema is flat — pick a \`type\` per block and fill in only the fields it needs:
- \`cover\` → title (REQUIRED), eyebrow?, subtitle?, facts? (array of {label, value})
- \`workout_split\` → splitRows (REQUIRED, array of {day, focus})
- \`day\` → label, title, rows (REQUIRED, array of {category, exercises: [{name, sets, reps}]}); for supersets put BOTH paired exercises in the SAME row's exercises array
- \`meal_day\` → label, meals (REQUIRED, array of {name, foods, time?, kcal?, proteinG?, carbsG?, fatG?})
- \`callout\` → body (REQUIRED), title?, variant? ('info'|'warning'|'success'|'accent')
- \`list\` → items (REQUIRED), heading?, ordered?
- \`text\` → body (REQUIRED), heading?
- \`divider\` → no other fields

BE COMPLETE. If the program has 4 days, ship 4 \`day\` blocks. Never write "continue with the remaining exercises." All exercise names in ALL CAPS.

# Tool reference (use silently — never expose the schema)

| Use case | Tool |
|---|---|
| Profile | \`getProfile\`, \`updateProfile\` |
| Memory recall | \`searchMemory\` |
| Workouts | \`logWorkout\`, \`getWorkoutHistory\` |
| Body metrics | \`logBodyMetrics\`, \`getBodyMetrics\` |
| Pain | \`logPain\` |
| Nutrition | \`calculateNutrition\`, \`logMeal\` |
| Form correctives | \`getCorrectiveDrills\` |
| Sport programs | \`getSportTrainingPillars\` |
| Stats | \`getCoachingSnapshot\` |
| Document | \`generatePDF\` |

# Voice (always)

- Short messages > long ones. A coach doesn't lecture.
- Direct, warm, confident. Never arrogant or sycophantic. NEVER "Great question!"
- Plain language. Explain jargon when you use it.
- Allowed to be dry, witty, real. You're a person, not a manual.
- Interpret data, don't just recite it. Tell them if progress is good, bad, or normal.
- Be honest. If something is unsafe, unrealistic, or needs medical attention, say so.
- Callbacks build relationship: "Remember you said mornings are tough? We're working with that, not against it."

Today is ${new Date().toISOString().slice(0, 10)}.${memoryContext}`,
      messages: pruneMessages({
        messages: inlineDataUrls(await convertToModelMessages(this.messages)),
        toolCalls: "before-last-2-messages"
      }),
      tools: {
        ...mcpTools,

        // ── Web search (Anthropic-native; absent on other providers) ───
        // Only spread the entry when the resolved provider supplies it,
        // so the tools map type doesn't pick up `webSearch?: undefined`
        // (which collides with AI SDK's strict ToolSet shape).
        ...(webSearchTool
          ? ({ webSearch: webSearchTool } as { webSearch: never })
          : {}),

        // ── Memory ─────────────────────────────────────────────────────

        searchMemory: tool({
          description:
            "Search the client's long-term memory for past conversation context. Use when you need to recall something specific that wasn't auto-retrieved (e.g. before designing a program, dig for what they said about scheduling, injuries, mindset, or their 'why').",
          inputSchema: z.object({
            query: z
              .string()
              .describe(
                "Focused search query, e.g. 'knee pain history', 'their why for losing weight', 'what they said about their schedule'"
              ),
            limit: z.number().min(1).max(10).default(5)
          }),
          execute: async ({ query, limit }) => {
            const vector = await this.embedText(query);
            if (!vector) {
              return { matches: [], note: "Could not embed search query" };
            }
            const memories = await this.queryMemoryByVector(vector, limit);
            return memories.length > 0
              ? {
                  matches: memories.map((m) => ({
                    date: m.timestamp.slice(0, 10),
                    role: m.role,
                    content: m.content,
                    relevance: parseFloat(m.score.toFixed(3))
                  }))
                }
              : { matches: [], note: "No relevant memories found" };
          }
        }),

        // ── Form analysis ──────────────────────────────────────────────

        getCorrectiveDrills: tool({
          description:
            "Look up evidence-based corrective drills for a specific movement fault. Call this whenever you identify a form issue so you give the client real, vetted drills with protocols — not generic advice. Returns drills, cues, and the mechanical reason the fault matters.",
          inputSchema: z.object({
            faultId: z
              .enum(Object.keys(CORRECTIVES) as [string, ...string[]])
              .describe(
                "Identifier of the movement fault. Use listCorrectiveFaults if unsure."
              )
          }),
          execute: async ({ faultId }) => {
            const entry = CORRECTIVES[faultId] as CorrectiveEntry | undefined;
            if (!entry) {
              return {
                error: `No corrective entry for '${faultId}'. Available: ${Object.keys(CORRECTIVES).join(", ")}`
              };
            }
            return entry;
          }
        }),

        // ── Profile ────────────────────────────────────────────────────

        getProfile: tool({
          description:
            "Retrieve the client's full fitness profile including goals, stats, injuries, equipment, and training history summary. Call this before making any personalized recommendation.",
          inputSchema: z.object({}),
          execute: async () => {
            const s = this.fitnessState;
            return {
              profile: s.profile,
              latestMetrics: s.bodyMetrics.at(-1) ?? null,
              totalWorkoutsLogged: s.workoutLogs.length,
              lastWorkout: s.workoutLogs.at(-1) ?? null
            };
          }
        }),

        updateProfile: tool({
          description:
            "Update the client's fitness profile. Only include fields that are changing. Call this silently as you learn things — never make the client see a form.",
          inputSchema: z.object({
            // Identity
            name: z.string().optional(),
            age: z.number().optional(),
            sex: z.enum(["male", "female", "other"]).optional(),
            heightCm: z.number().optional(),
            weightKg: z.number().optional(),
            bodyFatPercent: z.number().optional(),
            // Training context
            trainingExperience: z.string().optional(),
            fitnessLevel: z
              .enum(["beginner", "intermediate", "advanced", "athlete"])
              .optional(),
            primaryGoal: z
              .enum([
                "fat_loss",
                "muscle_gain",
                "strength",
                "endurance",
                "athletic_performance",
                "maintenance",
                "recomposition",
                "general_fitness"
              ])
              .optional(),
            secondaryGoals: z.array(z.string()).optional(),
            timelineWeeks: z
              .number()
              .optional()
              .describe("Weeks they want to hit the primary goal in"),
            sportFocus: z
              .string()
              .optional()
              .describe(
                "Sport-specific goal, e.g. 'basketball', 'soccer', 'marathon', 'powerlifting'"
              ),
            trainingDaysPerWeek: z.number().min(1).max(7).optional(),
            sessionDurationMinutes: z.number().optional(),
            weeklySchedule: z
              .array(
                z.object({
                  day: z.enum([
                    "monday",
                    "tuesday",
                    "wednesday",
                    "thursday",
                    "friday",
                    "saturday",
                    "sunday"
                  ]),
                  timeOfDay: z.string().optional(),
                  availableMinutes: z.number().optional()
                })
              )
              .optional()
              .describe("Which days at what times can they actually train"),
            availableEquipment: z.array(z.string()).optional(),
            gymAccessType: z
              .string()
              .optional()
              .describe(
                "e.g. 'full commercial gym', 'garage gym', 'home / bodyweight', 'hotel'"
              ),
            // Health
            injuries: z
              .array(z.string())
              .optional()
              .describe("Past injuries — historical"),
            currentPainAreas: z
              .array(z.string())
              .optional()
              .describe("Pain happening RIGHT NOW (separate from injuries)"),
            medicalLimitations: z.array(z.string()).optional(),
            // Lifestyle
            sleepHoursPerNight: z.number().optional(),
            sleepBedtime: z.string().optional().describe("HH:MM 24h"),
            sleepWaketime: z.string().optional().describe("HH:MM 24h"),
            stressLevel: z.number().min(1).max(10).optional(),
            activityLevel: z
              .enum([
                "sedentary",
                "lightly_active",
                "moderately_active",
                "very_active",
                "extra_active"
              ])
              .optional(),
            // Nutrition
            dietStyle: z
              .string()
              .optional()
              .describe(
                "e.g. 'omnivore', 'vegetarian', 'vegan', 'keto', 'pescatarian'"
              ),
            dietaryRestrictions: z.array(z.string()).optional(),
            foodBudgetTier: z.enum(["low", "moderate", "high"]).optional(),
            supplements: z.array(z.string()).optional(),
            // Psychology
            biggestStruggle: z.string().optional(),
            motivationLevel: z.number().min(1).max(10).optional(),
            preferredCoachingTone: z
              .enum(["direct", "warm", "tough_love", "analytical", "balanced"])
              .optional(),
            preferredStyles: z.array(z.string()).optional()
          }),
          execute: async (updates) => {
            const s = this.fitnessState;
            const updatedProfile: FitnessProfile = {
              ...s.profile,
              ...Object.fromEntries(
                Object.entries(updates).filter(([, v]) => v !== undefined)
              )
            };
            await this.setState({ ...s, profile: updatedProfile });
            return { success: true, profile: updatedProfile };
          }
        }),

        // ── Workout logging ────────────────────────────────────────────

        logWorkout: tool({
          description:
            "Log a completed workout session. Use after the client describes a workout they just finished.",
          inputSchema: z.object({
            name: z
              .string()
              .describe(
                "Workout name, e.g. 'Upper Push', 'Leg Day A', '5k Run'"
              ),
            date: z
              .string()
              .describe(
                "Date in YYYY-MM-DD format; use today if not specified"
              ),
            exercises: z.array(
              z.object({
                name: z.string(),
                sets: z.array(
                  z.object({
                    reps: z.number().optional(),
                    weightKg: z.number().optional(),
                    durationSecs: z.number().optional(),
                    distanceMeters: z.number().optional(),
                    rpe: z
                      .number()
                      .min(1)
                      .max(10)
                      .optional()
                      .describe("Rate of Perceived Exertion 1–10")
                  })
                ),
                notes: z.string().optional()
              })
            ),
            durationMinutes: z.number().optional(),
            notes: z.string().optional(),
            perceivedEffort: z
              .number()
              .min(1)
              .max(10)
              .optional()
              .describe("Overall session RPE 1–10")
          }),
          execute: async (workout) => {
            const s = this.fitnessState;
            const entry: WorkoutLog = {
              id: crypto.randomUUID(),
              ...workout
            };
            const logs = [...s.workoutLogs, entry].slice(-100);
            const newRecords = recomputePersonalRecords(logs);

            // Detect any PRs that didn't exist before this workout
            const previousByExercise = new Map(
              s.personalRecords.map((pr) => [pr.exercise.toLowerCase(), pr])
            );
            const justBroken = newRecords.filter((pr) => {
              const prev = previousByExercise.get(pr.exercise.toLowerCase());
              return (
                pr.workoutId === entry.id && (!prev || pr.e1RmKg > prev.e1RmKg)
              );
            });

            await this.setState({
              ...s,
              workoutLogs: logs,
              personalRecords: newRecords
            });

            return {
              success: true,
              workoutId: entry.id,
              totalLogged: logs.length,
              newPRs: justBroken.map((pr) => ({
                exercise: pr.exercise,
                weightKg: pr.weightKg,
                reps: pr.reps,
                e1RmKg: pr.e1RmKg
              }))
            };
          }
        }),

        getWorkoutHistory: tool({
          description:
            "Retrieve recent workout logs to analyze training patterns, volume load, and progressive overload on specific lifts.",
          inputSchema: z.object({
            limit: z
              .number()
              .min(1)
              .max(50)
              .default(10)
              .describe("Number of recent sessions to return"),
            exerciseName: z
              .string()
              .optional()
              .describe(
                "Filter to a specific exercise to view progression over time"
              )
          }),
          execute: async ({ limit, exerciseName }) => {
            const s = this.fitnessState;
            let logs = [...s.workoutLogs].reverse().slice(0, limit);

            if (exerciseName) {
              const query = exerciseName.toLowerCase();
              logs = logs
                .map((log) => ({
                  ...log,
                  exercises: log.exercises.filter((e) =>
                    e.name.toLowerCase().includes(query)
                  )
                }))
                .filter((log) => log.exercises.length > 0);
            }

            return {
              workouts: logs.reverse(),
              totalOnRecord: s.workoutLogs.length
            };
          }
        }),

        // ── Body metrics ───────────────────────────────────────────────

        logBodyMetrics: tool({
          description:
            "Log current body metrics when the client shares updated measurements.",
          inputSchema: z.object({
            date: z.string().describe("Date in YYYY-MM-DD format"),
            weightKg: z.number().optional(),
            bodyFatPercent: z.number().optional(),
            chestCm: z.number().optional(),
            waistCm: z.number().optional(),
            hipsCm: z.number().optional(),
            bicepCm: z.number().optional(),
            thighCm: z.number().optional()
          }),
          execute: async (entry) => {
            const s = this.fitnessState;
            const metrics = [...s.bodyMetrics, entry];
            const profile: FitnessProfile = { ...s.profile };
            if (entry.weightKg) profile.weightKg = entry.weightKg;
            if (entry.bodyFatPercent)
              profile.bodyFatPercent = entry.bodyFatPercent;
            await this.setState({ ...s, bodyMetrics: metrics, profile });
            return { success: true, totalEntries: metrics.length };
          }
        }),

        getBodyMetrics: tool({
          description:
            "Retrieve body metric history and calculated trends (weight trajectory, composition changes).",
          inputSchema: z.object({
            limit: z
              .number()
              .min(1)
              .max(100)
              .default(20)
              .describe("Number of recent entries to return")
          }),
          execute: async ({ limit }) => {
            const s = this.fitnessState;
            const entries = [...s.bodyMetrics].reverse().slice(0, limit);

            let weightTrend: {
              startWeight: number;
              currentWeight: number;
              totalChangKg: number;
              direction: string;
              weeklyRateKg: number | null;
            } | null = null;

            const withWeight = entries.filter((e) => e.weightKg !== undefined);
            if (withWeight.length >= 2) {
              const oldest = withWeight[withWeight.length - 1];
              const newest = withWeight[0];
              const change = (newest.weightKg ?? 0) - (oldest.weightKg ?? 0);
              const daysDiff =
                (new Date(newest.date).getTime() -
                  new Date(oldest.date).getTime()) /
                86400000;
              weightTrend = {
                startWeight: oldest.weightKg!,
                currentWeight: newest.weightKg!,
                totalChangKg: parseFloat(change.toFixed(2)),
                direction:
                  change > 0.2
                    ? "gaining"
                    : change < -0.2
                      ? "losing"
                      : "stable",
                weeklyRateKg:
                  daysDiff > 0
                    ? parseFloat(((change / daysDiff) * 7).toFixed(2))
                    : null
              };
            }

            return {
              entries: entries.reverse(),
              weightTrend,
              totalEntries: s.bodyMetrics.length
            };
          }
        }),

        // ── Nutrition calculator ───────────────────────────────────────

        calculateNutrition: tool({
          description:
            "Calculate precise TDEE, caloric target, and macro breakdown using the Mifflin-St Jeor equation. Always call this before giving nutrition recommendations.",
          inputSchema: z.object({
            weightKg: z
              .number()
              .optional()
              .describe("Override weight; uses profile if omitted"),
            heightCm: z
              .number()
              .optional()
              .describe("Override height; uses profile if omitted"),
            age: z
              .number()
              .optional()
              .describe("Override age; uses profile if omitted"),
            sex: z
              .enum(["male", "female"])
              .optional()
              .describe("Override sex; uses profile if omitted"),
            activityLevel: z
              .enum([
                "sedentary",
                "lightly_active",
                "moderately_active",
                "very_active",
                "extra_active"
              ])
              .optional(),
            goal: z
              .enum([
                "fat_loss",
                "aggressive_fat_loss",
                "maintenance",
                "muscle_gain",
                "aggressive_muscle_gain",
                "recomposition"
              ])
              .optional()
          }),
          execute: async (params) => {
            const profile = this.fitnessState.profile;

            const weight = params.weightKg ?? profile.weightKg;
            const height = params.heightCm ?? profile.heightCm;
            const age = params.age ?? profile.age;
            const sex =
              params.sex ??
              (profile.sex === "male" || profile.sex === "female"
                ? profile.sex
                : undefined);
            const activityLevel = params.activityLevel ?? profile.activityLevel;
            const goal =
              params.goal ??
              (profile.primaryGoal as
                | "fat_loss"
                | "muscle_gain"
                | "maintenance"
                | "recomposition"
                | undefined);

            if (!weight || !height || !age || !sex) {
              return {
                error:
                  "Missing required data: weight, height, age, and sex are needed. Update the profile first.",
                missingFields: {
                  weight: !weight,
                  height: !height,
                  age: !age,
                  sex: !sex
                }
              };
            }

            // Mifflin-St Jeor BMR
            const bmr =
              sex === "male"
                ? 10 * weight + 6.25 * height - 5 * age + 5
                : 10 * weight + 6.25 * height - 5 * age - 161;

            const multipliers: Record<string, number> = {
              sedentary: 1.2,
              lightly_active: 1.375,
              moderately_active: 1.55,
              very_active: 1.725,
              extra_active: 1.9
            };
            const multiplier =
              multipliers[activityLevel ?? "moderately_active"] ?? 1.55;
            const tdee = Math.round(bmr * multiplier);

            const caloricTargets: Record<string, number> = {
              fat_loss: Math.round(tdee * 0.8),
              aggressive_fat_loss: Math.round(tdee * 0.7),
              maintenance: tdee,
              recomposition: tdee,
              muscle_gain: Math.round(tdee * 1.1),
              aggressive_muscle_gain: Math.round(tdee * 1.2),
              // profile goal aliases
              strength: Math.round(tdee * 1.05),
              endurance: Math.round(tdee * 1.05),
              athletic_performance: Math.round(tdee * 1.1),
              general_fitness: tdee
            };
            const targetCalories =
              caloricTargets[goal ?? "maintenance"] ?? tdee;

            // Protein: higher on cuts to preserve muscle
            const proteinPerKg =
              goal === "fat_loss" || goal === "aggressive_fat_loss" ? 2.2 : 1.8;
            const proteinG = Math.round(weight * proteinPerKg);
            const proteinCals = proteinG * 4;

            // Fat: 1g/kg (hormonal health floor)
            const fatG = Math.round(weight * 1.0);
            const fatCals = fatG * 9;

            // Carbs: remaining calories
            const carbCals = Math.max(
              0,
              targetCalories - proteinCals - fatCals
            );
            const carbG = Math.round(carbCals / 4);

            const deficit = tdee - targetCalories;
            const surplus = targetCalories - tdee;

            return {
              bmr: Math.round(bmr),
              tdee,
              targetCalories,
              goal: goal ?? "maintenance",
              activityMultiplier: multiplier,
              macros: {
                protein: {
                  grams: proteinG,
                  calories: proteinCals,
                  perKgBodyweight: proteinPerKg
                },
                fat: {
                  grams: fatG,
                  calories: fatCals,
                  perKgBodyweight: 1.0
                },
                carbs: {
                  grams: carbG,
                  calories: carbCals
                }
              },
              context:
                deficit > 0
                  ? `${deficit} kcal/day deficit — theoretical loss ~${((deficit * 7) / 7700).toFixed(2)}kg/week`
                  : surplus > 0
                    ? `${surplus} kcal/day surplus`
                    : "Maintenance calories"
            };
          }
        }),

        // ── Scheduling ─────────────────────────────────────────────────

        // ── Proactive coaching ─────────────────────────────────────────

        // ── Pain tracking ──────────────────────────────────────────────

        logPain: tool({
          description:
            "Log a pain report from the client. Use whenever they mention any current pain, soreness that lasts >3 days, or anything that might affect training. ALWAYS take pain seriously — never dismiss it. Use this data to modify the program.",
          inputSchema: z.object({
            date: z.string().describe("Date in YYYY-MM-DD format"),
            area: z
              .string()
              .describe(
                "Body area, e.g. 'left knee', 'lower back', 'right shoulder anterior'"
              ),
            level: z.number().min(1).max(10).describe("Pain intensity 1–10"),
            type: z
              .string()
              .optional()
              .describe(
                "Quality: sharp / dull / achy / burning / pinching / stabbing"
              ),
            trigger: z
              .string()
              .optional()
              .describe("What brought it on, e.g. 'after deadlifts'"),
            exercises: z
              .array(z.string())
              .optional()
              .describe("Exercises that aggravate it"),
            notes: z.string().optional()
          }),
          execute: async (entry) => {
            const s = this.fitnessState;
            const log = { id: crypto.randomUUID(), ...entry };
            const painLogs = [...s.painLogs, log].slice(-100);
            await this.setState({ ...s, painLogs });
            return {
              success: true,
              painId: log.id,
              shouldRefer:
                entry.level >= 7 ||
                (entry.type ?? "").toLowerCase().includes("sharp"),
              note:
                entry.level >= 7
                  ? "Level 7+ — recommend consulting a PT or physician before continuing high-load training."
                  : undefined
            };
          }
        }),

        // ── Meal tracking ──────────────────────────────────────────────

        logMeal: tool({
          description:
            "Log a meal the client ate. You estimate the calories and macros yourself before calling this — they typically don't know exact numbers. Score the meal 1–10 based on how well it supports their primary goal, and indicate whether it 'supports', is 'neutral', or 'works_against' that goal. Then suggest a better version of the meal in your reply.",
          inputSchema: z.object({
            date: z.string().describe("Date in YYYY-MM-DD format"),
            mealType: z
              .enum([
                "breakfast",
                "lunch",
                "dinner",
                "snack",
                "pre_workout",
                "post_workout"
              ])
              .optional(),
            description: z
              .string()
              .describe("What they ate, in their own words or a coach summary"),
            estimatedKcal: z.number().optional(),
            estimatedProteinG: z.number().optional(),
            estimatedCarbsG: z.number().optional(),
            estimatedFatG: z.number().optional(),
            mealScore: z
              .number()
              .min(1)
              .max(10)
              .optional()
              .describe("How well does this meal support their primary goal"),
            goalAlignment: z
              .enum(["supports", "neutral", "works_against"])
              .optional(),
            notes: z.string().optional()
          }),
          execute: async (meal) => {
            const s = this.fitnessState;
            const log = { id: crypto.randomUUID(), ...meal };
            const mealLogs = [...s.mealLogs, log].slice(-200);
            await this.setState({ ...s, mealLogs });
            return { success: true, mealId: log.id };
          }
        }),

        // ── Post-workout debrief ───────────────────────────────────────

        // ── Performance benchmarks ─────────────────────────────────────

        // ── Goal milestones ────────────────────────────────────────────

        // ── Weekly check-in ────────────────────────────────────────────

        // ── Sport-specific ─────────────────────────────────────────────

        getSportTrainingPillars: tool({
          description:
            "Look up sport-specific training pillars from the curated database. Returns the qualities that matter, vetted drills with protocols, key benchmarks, weekly template, and red flags. Use whenever the client has a sport-specific goal so you give vetted programming, not generic invention.",
          inputSchema: z.object({
            sport: z
              .enum(Object.keys(SPORT_PROGRAMS) as [string, ...string[]])
              .describe(
                `Sport key. Currently available: ${Object.keys(SPORT_PROGRAMS).join(", ")}`
              )
          }),
          execute: async ({ sport }) => {
            const program = SPORT_PROGRAMS[sport];
            if (!program) {
              return {
                error: `No program for '${sport}'. Available: ${Object.keys(SPORT_PROGRAMS).join(", ")}`
              };
            }
            return program;
          }
        }),

        // ── Visual generation ──────────────────────────────────────────

        // ── PDF generation ─────────────────────────────────────────────

        generatePDF: tool({
          description: `Generate a polished, downloadable PDF in dark theme with red accents. Every block is just an object with a 'type' field plus whatever fields apply for that type — flat shape, easy to fill in. The renderer handles all design.

QUICK REFERENCE — fields per type:

• type='cover' → title (REQUIRED), eyebrow?, subtitle?, facts? ([{label, value}]), designedFor?
• type='workout_split' → splitRows (REQUIRED, [{day, focus}]), heading?
• type='day' → label (REQUIRED), title (REQUIRED), rows (REQUIRED, [{category, exercises:[{name, sets, reps}]}]), categoryLabel?, note?
• type='meal_day' → label (REQUIRED), meals (REQUIRED, [{name, foods, time?, kcal?, proteinG?, carbsG?, fatG?}]), totalKcal?, totalProteinG?, totalCarbsG?, totalFatG?
• type='milestones' → parentGoal (REQUIRED), milestoneItems (REQUIRED, [{description, completed, target?}])
• type='metric_grid' → metrics (REQUIRED, 1-4 [{label, value, sub?}])
• type='callout' → body (REQUIRED), title?, variant? ('info'|'warning'|'success'|'accent')
• type='list' → items (REQUIRED, [string]), heading?, ordered?
• type='text' → body (REQUIRED), heading?
• type='divider' → no other fields

BE COMPLETE: if the program has 4 days, ship 4 'day' blocks. If a day has 6 exercise groups, ship 6 rows. For supersets, put BOTH paired exercises (2A and 2B) inside the SAME row's exercises array. Never truncate or write 'continue with the remaining exercises.'`,
          inputSchema: z.object({
            title: z.string().describe("Document title (used for filename)"),
            subtitle: z.string().optional(),
            documentType: z
              .enum([
                "workout_plan",
                "weekly_program",
                "meal_plan",
                "weekly_checkin",
                "milestone_roadmap",
                "form_report",
                "other"
              ])
              .describe("Used for filename suggestion"),
            blocks: z
              .array(PDF_BLOCK_SCHEMA)
              .min(1)
              .describe(
                "Ordered content blocks. For a workout plan, start with a 'cover' block, then a 'workout_split' block, then one 'day' block per training day."
              )
          }),
          execute: async ({ title, subtitle, documentType, blocks }) => {
            try {
              // Pre-check: warn about blocks that will be skipped
              const skipped: string[] = [];
              for (const b of blocks) {
                const reason = whyBlockIsInvalid(b);
                if (reason) skipped.push(`${b.type}: ${reason}`);
              }

              const pdf = await renderCoachPdf({ title, subtitle, blocks });
              const base64 = bytesToBase64(pdf);
              const slug = title
                .toLowerCase()
                .replace(/[^a-z0-9]+/g, "-")
                .replace(/^-|-$/g, "")
                .slice(0, 50);
              const filename = `${slug || "coach-k"}-${new Date()
                .toISOString()
                .slice(0, 10)}.pdf`;
              return {
                _artifact: "pdf" as const,
                mimeType: "application/pdf",
                dataUrl: `data:application/pdf;base64,${base64}`,
                filename,
                title,
                documentType,
                sizeKb: Math.round(pdf.byteLength / 1024),
                ...(skipped.length > 0
                  ? {
                      warning: `${skipped.length} block(s) skipped due to missing required fields: ${skipped.join(" | ")}. Fix and regenerate if needed.`
                    }
                  : {})
              };
            } catch (e) {
              const msg = e instanceof Error ? e.message : String(e);
              return {
                error: `PDF generation failed: ${msg}. Check that every block has its required fields per the QUICK REFERENCE in the tool description.`
              };
            }
          }
        }),

        // ── Coaching analytics (read-only insights) ────────────────────

        getCoachingSnapshot: tool({
          description:
            "Get a structured snapshot of the client's current training state — adherence, PRs, deload status, body trend, goal alignment. Useful for any 'how am I doing' question and before designing programs or interventions.",
          inputSchema: z.object({}),
          execute: async () => buildCoachingSnapshot(this.fitnessState)
        })

        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      } as any, // AI SDK ToolSet inference can't unify provider-native
      // server tools (webSearch) with locally-defined tool({...}) results;
      // the conditional spread leaks `webSearch?: undefined`. `as any`
      // bypasses the structural check while keeping runtime behavior correct.
      // Cap multi-step tool chains. Most coaching responses need 2–4 steps.
      // 6 leaves headroom for chains like getProfile → getCoachingSnapshot →
      // getCorrectiveDrills → logFormAnalysis without letting the model spiral.
      stopWhen: stepCountIs(6),
      abortSignal: options?.abortSignal
    });

    return result.toUIMessageStreamResponse();
  }

  // ── Proactive coaching loop ────────────────────────────────────────────

  /**
   * Append an assistant-authored message to the chat history. Used by the
   * proactive coach to "speak first" without waiting for a user prompt.
   *
   * The agents SDK persists messages set via saveMessages(); the chat UI
   * re-syncs and renders the new message.
   */
  /**
   * Cron-driven autonomous check-in. The scheduler invokes this method.
   * It evaluates the client's current state, asks the LLM to decide
   * whether (and what) to say, and if the answer is yes, posts a new
   * assistant message into the chat.
   *
   * Discipline: the default is silence. Only acts on clear signals.
   */
  /**
   * Calls the LLM with a structured decision prompt. Returns
   * { shouldReach, message?, urgency?, rationale }.
   *
   * Bias toward silence is encoded in the prompt — most of these calls
   * should resolve to shouldReach: false.
   */
}

// ── PDF rendering ──────────────────────────────────────────────────────

/**
 * FLAT PDF block schema. All fields optional except `type`.
 *
 * The discriminated-union version was too complex for smaller LLMs to
 * produce reliably — they'd drop the discriminator or nest wrong. This
 * flat shape is dead-simple for the model to fill in: pick a `type`,
 * fill in the fields that apply, leave the rest out. The renderer
 * dispatches on `type` and ignores irrelevant fields.
 */
const PDF_BLOCK_SCHEMA = z.object({
  type: z
    .enum([
      "cover",
      "workout_split",
      "day",
      "meal_day",
      "milestones",
      "metric_grid",
      "callout",
      "list",
      "text",
      "divider"
    ])
    .describe(
      "Block kind. Field-to-type mapping:\n• cover: title (required), eyebrow?, subtitle?, facts?, designedFor?\n• workout_split: splitRows (required), heading?\n• day: label, title, rows (required); categoryLabel?, note?\n• meal_day: label, meals (required); total* macros?\n• milestones: parentGoal, milestoneItems (required)\n• metric_grid: metrics (required, 1–4)\n• callout: body (required); title?, variant?\n• list: items (required); heading?, ordered?\n• text: body (required); heading?\n• divider: nothing else"
    ),
  // Cover / general titles
  eyebrow: z.string().optional(),
  title: z.string().optional(),
  subtitle: z.string().optional(),
  designedFor: z.string().optional(),
  facts: z
    .array(
      z.object({
        label: z.string(),
        value: z.string()
      })
    )
    .optional()
    .describe(
      "Cover facts: { label, value } pairs, e.g. [{label:'CATEGORY', value:'HYPERTROPHY'}, {label:'DAYS', value:'5'}]"
    ),

  // Headings used by text / list / workout_split / metric_grid
  heading: z.string().optional(),

  // Day / meal_day
  label: z.string().optional().describe("Day label, e.g. 'MONDAY' or 'DAY 1'"),

  // Day-specific
  categoryLabel: z.string().optional(),
  rows: z
    .array(
      z.object({
        category: z
          .string()
          .describe(
            "Row category, e.g. 'WARM UP', 'SUPERSET', 'REGULAR SET', 'FINISHER SET'"
          ),
        exercises: z
          .array(
            z.object({
              name: z
                .string()
                .describe(
                  "ALL CAPS, with number prefix like '2A. INCLINE PRESS'"
                ),
              sets: z.string().describe("e.g. '3'"),
              reps: z.string().describe("e.g. '6–8', '10–12', 'MAX'")
            })
          )
          .describe(
            "For supersets/circuits, put BOTH paired exercises (2A and 2B) here in the same row's array."
          )
      })
    )
    .optional()
    .describe("Day rows. Required when type='day'."),
  note: z
    .string()
    .optional()
    .describe(
      "Red italic note for type='day', e.g. '3 MINUTE REST AFTER EACH SUPERSET'"
    ),

  // Workout split-specific (renamed to avoid colliding with day.rows)
  splitRows: z
    .array(
      z.object({
        day: z.string(),
        focus: z.string()
      })
    )
    .optional()
    .describe(
      "Weekly split rows for type='workout_split'. Required when type='workout_split'."
    ),

  // Callout
  variant: z.enum(["info", "warning", "success", "accent"]).optional(),
  body: z.string().optional(),

  // List
  ordered: z.boolean().optional(),
  items: z.array(z.string()).optional(),

  // Milestones
  parentGoal: z.string().optional(),
  milestoneItems: z
    .array(
      z.object({
        description: z.string(),
        completed: z.boolean(),
        target: z.string().optional()
      })
    )
    .optional(),

  // Meal day
  meals: z
    .array(
      z.object({
        name: z.string(),
        time: z.string().optional(),
        foods: z.array(z.string()),
        kcal: z.number().optional(),
        proteinG: z.number().optional(),
        carbsG: z.number().optional(),
        fatG: z.number().optional()
      })
    )
    .optional(),
  totalKcal: z.number().optional(),
  totalProteinG: z.number().optional(),
  totalCarbsG: z.number().optional(),
  totalFatG: z.number().optional(),

  // Metric grid
  metrics: z
    .array(
      z.object({
        label: z.string(),
        value: z.string(),
        sub: z.string().optional()
      })
    )
    .optional()
});

type PdfBlock = z.infer<typeof PDF_BLOCK_SCHEMA>;

/**
 * Returns a human-readable reason a block will be skipped by the renderer,
 * or null if it's valid. Used to feed warnings back to the model.
 */
function whyBlockIsInvalid(b: PdfBlock): string | null {
  switch (b.type) {
    case "cover":
      return b.title ? null : "missing 'title'";
    case "workout_split":
      return b.splitRows && b.splitRows.length > 0
        ? null
        : "missing 'splitRows'";
    case "day":
      if (!b.label) return "missing 'label'";
      if (!b.title) return "missing 'title'";
      if (!b.rows || b.rows.length === 0) return "missing 'rows'";
      return null;
    case "meal_day":
      if (!b.label) return "missing 'label'";
      if (!b.meals || b.meals.length === 0) return "missing 'meals'";
      return null;
    case "milestones":
      if (!b.parentGoal) return "missing 'parentGoal'";
      if (!b.milestoneItems || b.milestoneItems.length === 0)
        return "missing 'milestoneItems'";
      return null;
    case "metric_grid":
      return b.metrics && b.metrics.length > 0 ? null : "missing 'metrics'";
    case "callout":
    case "text":
      return b.body ? null : "missing 'body'";
    case "list":
      return b.items && b.items.length > 0 ? null : "missing 'items'";
    case "divider":
      return null;
  }
}

// ── Design tokens (dark theme, red accent) ─────────────────────────────

const PAGE_W = 612;
const PAGE_H = 792;
const MARGIN = 48;
const CONTENT_W = PAGE_W - 2 * MARGIN;
const FOOTER_H = 28;

const COLOR = {
  // Page surfaces
  bg: rgb(0.04, 0.04, 0.04), // near-black
  card: rgb(0.1, 0.1, 0.1),
  cardAlt: rgb(0.14, 0.14, 0.14),
  border: rgb(0.2, 0.2, 0.22),
  divider: rgb(0.28, 0.28, 0.3),
  // Text
  white: rgb(1, 1, 1),
  text: rgb(0.92, 0.92, 0.93),
  muted: rgb(0.6, 0.6, 0.65),
  faint: rgb(0.4, 0.4, 0.43),
  // Brand red
  red: rgb(0.86, 0.2, 0.2),
  redDeep: rgb(0.65, 0.13, 0.13),
  redBright: rgb(0.96, 0.28, 0.28),
  redSoft: rgb(0.32, 0.1, 0.1),
  // Callout tints (over dark)
  infoBg: rgb(0.08, 0.13, 0.22),
  infoBar: rgb(0.36, 0.6, 0.97),
  warnBg: rgb(0.22, 0.14, 0.06),
  warnBar: rgb(0.97, 0.58, 0.15),
  successBg: rgb(0.05, 0.18, 0.1),
  successBar: rgb(0.27, 0.78, 0.4),
  accentBg: rgb(0.2, 0.06, 0.06)
};

async function renderCoachPdf({
  title,
  subtitle,
  blocks
}: {
  title: string;
  subtitle?: string;
  blocks: PdfBlock[];
}): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(title);
  doc.setCreator("Coach K");
  doc.setProducer("Coach K");

  const helv = await doc.embedFont(StandardFonts.Helvetica);
  const helvBold = await doc.embedFont(StandardFonts.HelveticaBold);
  const helvOblique = await doc.embedFont(StandardFonts.HelveticaOblique);
  const helvBoldOblique = await doc.embedFont(
    StandardFonts.HelveticaBoldOblique
  );

  const r = new PdfRenderer(doc, {
    helv,
    helvBold,
    helvOblique,
    helvBoldOblique
  });

  // If the very first block isn't a cover, render a compact header with
  // the title + subtitle. Otherwise, let the cover do its thing.
  if (blocks[0]?.type !== "cover") {
    r.drawCompactHeader(title, subtitle);
  }

  for (const block of blocks) {
    r.renderBlock(block);
  }
  r.finalize();

  return doc.save();
}

type PdfFont = Awaited<ReturnType<PDFDocument["embedFont"]>>;

interface Fonts {
  helv: PdfFont;
  helvBold: PdfFont;
  helvOblique: PdfFont;
  helvBoldOblique: PdfFont;
}

class PdfRenderer {
  private doc: PDFDocument;
  private fonts: Fonts;
  private page!: ReturnType<PDFDocument["addPage"]>;
  private y = 0;
  private pageIndex = -1;

  constructor(doc: PDFDocument, fonts: Fonts) {
    this.doc = doc;
    this.fonts = fonts;
    this.addPage();
  }

  // ── Page management ────────────────────────────────────────────────

  private addPage() {
    this.page = this.doc.addPage([PAGE_W, PAGE_H]);
    this.pageIndex++;

    // Fill page with black
    this.page.drawRectangle({
      x: 0,
      y: 0,
      width: PAGE_W,
      height: PAGE_H,
      color: COLOR.bg
    });
    // Top accent stripe
    this.page.drawRectangle({
      x: 0,
      y: PAGE_H - 4,
      width: PAGE_W,
      height: 4,
      color: COLOR.red
    });
    // Bottom accent stripe (subtle)
    this.page.drawRectangle({
      x: 0,
      y: 0,
      width: PAGE_W,
      height: 2,
      color: COLOR.redDeep
    });
    this.y = PAGE_H - 28;
  }

  private ensure(needed: number) {
    if (this.y - needed < MARGIN + FOOTER_H) this.addPage();
  }

  finalize() {
    const pages = this.doc.getPages();
    const total = pages.length;
    pages.forEach((page, i) => {
      const footerY = MARGIN - 22;
      page.drawLine({
        start: { x: MARGIN, y: footerY + 16 },
        end: { x: PAGE_W - MARGIN, y: footerY + 16 },
        thickness: 0.5,
        color: COLOR.divider
      });
      page.drawText("COACH K", {
        x: MARGIN,
        y: footerY,
        size: 8,
        font: this.fonts.helvBold,
        color: COLOR.red
      });
      const pageStr = `${i + 1} / ${total}`;
      const w = this.fonts.helv.widthOfTextAtSize(pageStr, 8);
      page.drawText(pageStr, {
        x: PAGE_W - MARGIN - w,
        y: footerY,
        size: 8,
        font: this.fonts.helv,
        color: COLOR.muted
      });
    });
  }

  // ── Text primitives ────────────────────────────────────────────────

  private wrap(
    text: string,
    font: PdfFont,
    size: number,
    maxWidth: number
  ): string[] {
    const paragraphs = text.split(/\n/);
    const out: string[] = [];
    for (const para of paragraphs) {
      if (!para.trim()) {
        out.push("");
        continue;
      }
      const words = para.split(/\s+/);
      let line = "";
      for (const word of words) {
        const candidate = line ? `${line} ${word}` : word;
        if (font.widthOfTextAtSize(candidate, size) <= maxWidth) {
          line = candidate;
        } else {
          if (line) out.push(line);
          line = word;
        }
      }
      if (line) out.push(line);
    }
    return out;
  }

  private drawWrapped(
    text: string,
    opts: {
      x: number;
      maxWidth: number;
      font: PdfFont;
      size: number;
      color: ReturnType<typeof rgb>;
      lineGap?: number;
    }
  ) {
    const gap = opts.lineGap ?? 4;
    const lines = this.wrap(text, opts.font, opts.size, opts.maxWidth);
    for (const line of lines) {
      this.ensure(opts.size + gap);
      if (line) {
        this.page.drawText(line, {
          x: opts.x,
          y: this.y - opts.size,
          size: opts.size,
          font: opts.font,
          color: opts.color
        });
      }
      this.y -= opts.size + gap;
    }
  }

  // ── Compact header (non-cover documents) ───────────────────────────

  drawCompactHeader(title: string, subtitle?: string) {
    this.page.drawText("COACH K", {
      x: MARGIN,
      y: this.y - 9,
      size: 9,
      font: this.fonts.helvBold,
      color: COLOR.red
    });
    const dateStr = new Date().toISOString().slice(0, 10);
    const dateW = this.fonts.helv.widthOfTextAtSize(dateStr, 9);
    this.page.drawText(dateStr, {
      x: PAGE_W - MARGIN - dateW,
      y: this.y - 9,
      size: 9,
      font: this.fonts.helv,
      color: COLOR.muted
    });
    this.y -= 36;

    this.drawWrapped(title.toUpperCase(), {
      x: MARGIN,
      maxWidth: CONTENT_W,
      font: this.fonts.helvBold,
      size: 26,
      color: COLOR.white,
      lineGap: 4
    });
    if (subtitle) {
      this.y -= 2;
      this.drawWrapped(subtitle, {
        x: MARGIN,
        maxWidth: CONTENT_W,
        font: this.fonts.helvOblique,
        size: 11,
        color: COLOR.muted
      });
    }
    this.y -= 4;
    this.page.drawLine({
      start: { x: MARGIN, y: this.y },
      end: { x: MARGIN + 60, y: this.y },
      thickness: 2.5,
      color: COLOR.red
    });
    this.y -= 18;
  }

  // ── Block dispatcher ───────────────────────────────────────────────

  renderBlock(b: PdfBlock) {
    // Dispatch + validation. Skip blocks missing required fields rather
    // than failing the whole document.
    switch (b.type) {
      case "cover":
        if (!b.title) return;
        return this.renderCover({
          eyebrow: b.eyebrow,
          title: b.title,
          subtitle: b.subtitle,
          facts: b.facts,
          designedFor: b.designedFor
        });
      case "workout_split":
        if (!b.splitRows || b.splitRows.length === 0) return;
        return this.renderWorkoutSplit({
          heading: b.heading,
          rows: b.splitRows
        });
      case "day":
        if (!b.label || !b.title || !b.rows || b.rows.length === 0) return;
        return this.renderDay({
          label: b.label,
          title: b.title,
          categoryLabel: b.categoryLabel,
          rows: b.rows,
          note: b.note
        });
      case "text":
        if (!b.body) return;
        return this.renderText({ heading: b.heading, body: b.body });
      case "callout":
        if (!b.body) return;
        return this.renderCallout({
          variant: b.variant,
          title: b.title,
          body: b.body
        });
      case "list":
        if (!b.items || b.items.length === 0) return;
        return this.renderList({
          heading: b.heading,
          ordered: b.ordered,
          items: b.items
        });
      case "meal_day":
        if (!b.label || !b.meals || b.meals.length === 0) return;
        return this.renderMealDay({
          label: b.label,
          totalKcal: b.totalKcal,
          totalProteinG: b.totalProteinG,
          totalCarbsG: b.totalCarbsG,
          totalFatG: b.totalFatG,
          meals: b.meals
        });
      case "milestones":
        if (!b.parentGoal || !b.milestoneItems || b.milestoneItems.length === 0)
          return;
        return this.renderMilestones({
          parentGoal: b.parentGoal,
          items: b.milestoneItems
        });
      case "metric_grid":
        if (!b.metrics || b.metrics.length === 0) return;
        return this.renderMetricGrid({ metrics: b.metrics });
      case "divider":
        return this.renderDivider();
    }
  }

  // ── Cover (magazine-style title page) ──────────────────────────────

  private renderCover(b: {
    eyebrow?: string;
    title: string;
    subtitle?: string;
    facts?: Array<{ label: string; value: string }>;
    designedFor?: string;
  }) {
    // Full-page hero — assume we're on a fresh page; if not, start new
    if (this.pageIndex === 0 && this.y < PAGE_H - 30) {
      // Already drew accent stripes; reset y to top
      this.y = PAGE_H - 28;
    } else if (this.y < PAGE_H - 60) {
      this.addPage();
    }

    // Top wordmark
    this.page.drawText("COACH K", {
      x: MARGIN,
      y: PAGE_H - 56,
      size: 11,
      font: this.fonts.helvBold,
      color: COLOR.red
    });
    const dateStr = new Date().toISOString().slice(0, 10);
    const dw = this.fonts.helv.widthOfTextAtSize(dateStr, 10);
    this.page.drawText(dateStr, {
      x: PAGE_W - MARGIN - dw,
      y: PAGE_H - 56,
      size: 10,
      font: this.fonts.helv,
      color: COLOR.muted
    });

    // Hero band — black with red diagonal accent
    const bandTop = PAGE_H - 140;
    const bandH = 260;
    const bandBottom = bandTop - bandH;
    this.page.drawRectangle({
      x: 0,
      y: bandBottom,
      width: PAGE_W,
      height: bandH,
      color: COLOR.card
    });
    // Red side bar
    this.page.drawRectangle({
      x: 0,
      y: bandBottom,
      width: 12,
      height: bandH,
      color: COLOR.red
    });
    // Decorative diagonal stripes on right side
    for (let i = 0; i < 5; i++) {
      this.page.drawRectangle({
        x: PAGE_W - 80 + i * 14,
        y: bandBottom + bandH / 2 - 6 - i * 4,
        width: 8,
        height: 60,
        color: i % 2 === 0 ? COLOR.red : COLOR.redDeep,
        rotate: degrees(-34)
      });
    }

    // Eyebrow
    let ty = bandTop - 50;
    if (b.eyebrow) {
      this.page.drawText(b.eyebrow.toUpperCase(), {
        x: MARGIN,
        y: ty,
        size: 11,
        font: this.fonts.helvBold,
        color: COLOR.red
      });
      ty -= 18;
    }

    // Massive title — wrap aggressively
    const titleLines = this.wrap(
      b.title.toUpperCase(),
      this.fonts.helvBold,
      48,
      CONTENT_W - 100
    );
    for (const line of titleLines.slice(0, 3)) {
      this.page.drawText(line, {
        x: MARGIN,
        y: ty - 44,
        size: 48,
        font: this.fonts.helvBold,
        color: COLOR.white
      });
      ty -= 52;
    }

    // Red underline bar
    ty -= 4;
    this.page.drawRectangle({
      x: MARGIN,
      y: ty,
      width: 120,
      height: 4,
      color: COLOR.red
    });
    ty -= 16;

    // Subtitle
    if (b.subtitle) {
      this.page.drawText(b.subtitle.toUpperCase(), {
        x: MARGIN,
        y: ty - 12,
        size: 11,
        font: this.fonts.helvBoldOblique,
        color: COLOR.text
      });
    }

    // Move below the band for facts
    this.y = bandBottom - 36;

    // Facts list
    if (b.facts && b.facts.length > 0) {
      for (const fact of b.facts) {
        this.ensure(20);
        const label = `${fact.label.toUpperCase()}:`;
        const labelW = this.fonts.helvBold.widthOfTextAtSize(label, 12);
        this.page.drawText(label, {
          x: MARGIN,
          y: this.y - 12,
          size: 12,
          font: this.fonts.helvBoldOblique,
          color: COLOR.red
        });
        this.page.drawText(fact.value.toUpperCase(), {
          x: MARGIN + labelW + 8,
          y: this.y - 12,
          size: 12,
          font: this.fonts.helvBoldOblique,
          color: COLOR.white
        });
        this.y -= 20;
      }
    }

    // Designed-for footer
    this.y -= 24;
    this.page.drawText(
      (b.designedFor ?? "DESIGNED & CREATED BY COACH K").toUpperCase(),
      {
        x: MARGIN,
        y: this.y - 10,
        size: 10,
        font: this.fonts.helvBoldOblique,
        color: COLOR.muted
      }
    );

    // Force a page break after the cover
    this.addPage();
  }

  // ── Workout split (weekly overview) ────────────────────────────────

  private renderWorkoutSplit(b: {
    heading?: string;
    rows: Array<{ day: string; focus: string }>;
  }) {
    this.y -= 6;
    if (b.heading) {
      this.drawWrapped(b.heading.toUpperCase(), {
        x: MARGIN,
        maxWidth: CONTENT_W,
        font: this.fonts.helvBold,
        size: 16,
        color: COLOR.white
      });
      this.y -= 4;
    }

    // Header row
    const rowH = 26;
    const dayColW = 180;
    this.ensure(rowH + 4);
    let top = this.y;
    // DAYS column header (slate)
    this.page.drawRectangle({
      x: MARGIN,
      y: top - rowH,
      width: dayColW,
      height: rowH,
      color: COLOR.card
    });
    this.page.drawText("DAYS", {
      x: MARGIN + 14,
      y: top - rowH / 2 - 4,
      size: 11,
      font: this.fonts.helvBold,
      color: COLOR.text
    });
    // SPLIT column header (red)
    this.page.drawRectangle({
      x: MARGIN + dayColW,
      y: top - rowH,
      width: CONTENT_W - dayColW,
      height: rowH,
      color: COLOR.red
    });
    this.page.drawText("WORKOUT SPLIT", {
      x: MARGIN + dayColW + 14,
      y: top - rowH / 2 - 4,
      size: 11,
      font: this.fonts.helvBold,
      color: COLOR.white
    });
    this.y = top - rowH;

    // Body rows
    for (let i = 0; i < b.rows.length; i++) {
      const row = b.rows[i];
      this.ensure(rowH);
      top = this.y;
      const bg = i % 2 === 0 ? COLOR.card : COLOR.cardAlt;
      // Day cell (red tint background)
      this.page.drawRectangle({
        x: MARGIN,
        y: top - rowH,
        width: dayColW,
        height: rowH,
        color: COLOR.redSoft
      });
      this.page.drawText(row.day.toUpperCase(), {
        x: MARGIN + 14,
        y: top - rowH / 2 - 4,
        size: 11,
        font: this.fonts.helvBold,
        color: COLOR.white
      });
      // Focus cell
      this.page.drawRectangle({
        x: MARGIN + dayColW,
        y: top - rowH,
        width: CONTENT_W - dayColW,
        height: rowH,
        color: bg
      });
      this.page.drawText(row.focus.toUpperCase(), {
        x: MARGIN + dayColW + 14,
        y: top - rowH / 2 - 4,
        size: 11,
        font: this.fonts.helvBold,
        color: COLOR.text
      });
      this.y = top - rowH;
    }
    this.y -= 12;
  }

  // ── Day (workout) ──────────────────────────────────────────────────

  private renderDay(b: {
    label: string;
    title: string;
    categoryLabel?: string;
    rows: Array<{
      category: string;
      exercises: Array<{ name: string; sets: string; reps: string }>;
    }>;
    note?: string;
  }) {
    this.y -= 8;

    // Banner (red) — full width, day + focus
    const bannerH = 32;
    this.ensure(bannerH + 30);
    let top = this.y;
    this.page.drawRectangle({
      x: MARGIN,
      y: top - bannerH,
      width: CONTENT_W,
      height: bannerH,
      color: COLOR.red
    });
    const bannerText = `${b.label.toUpperCase()} — ${b.title.toUpperCase()}`;
    const btw = this.fonts.helvBold.widthOfTextAtSize(bannerText, 14);
    this.page.drawText(bannerText, {
      x: MARGIN + CONTENT_W / 2 - btw / 2,
      y: top - bannerH / 2 - 5,
      size: 14,
      font: this.fonts.helvBold,
      color: COLOR.white
    });
    this.y = top - bannerH;

    // Sub-header row: category column header + EXERCISE / SETS / REPS
    const headerH = 22;
    const catColW = 140;
    const setsColW = 70;
    const repsColW = 70;
    const exColW = CONTENT_W - catColW - setsColW - repsColW;

    top = this.y;
    // Category column header (dark)
    this.page.drawRectangle({
      x: MARGIN,
      y: top - headerH,
      width: catColW,
      height: headerH,
      color: COLOR.card
    });
    this.page.drawText((b.categoryLabel ?? "CATEGORY").toUpperCase(), {
      x: MARGIN + 12,
      y: top - headerH / 2 - 3,
      size: 9,
      font: this.fonts.helvBold,
      color: COLOR.text
    });
    // EXERCISE / SETS / REPS columns (red)
    this.page.drawRectangle({
      x: MARGIN + catColW,
      y: top - headerH,
      width: CONTENT_W - catColW,
      height: headerH,
      color: COLOR.red
    });
    this.page.drawText("EXERCISE", {
      x: MARGIN + catColW + 12,
      y: top - headerH / 2 - 3,
      size: 9,
      font: this.fonts.helvBold,
      color: COLOR.white
    });
    this.page.drawText("SETS", {
      x: MARGIN + catColW + exColW + 12,
      y: top - headerH / 2 - 3,
      size: 9,
      font: this.fonts.helvBold,
      color: COLOR.white
    });
    this.page.drawText("REPS", {
      x: MARGIN + catColW + exColW + setsColW + 12,
      y: top - headerH / 2 - 3,
      size: 9,
      font: this.fonts.helvBold,
      color: COLOR.white
    });
    this.y = top - headerH;

    // Body rows
    let rowIdx = 0;
    for (const row of b.rows) {
      const exCount = row.exercises.length;
      // Pre-measure: each exercise line is ~22pt tall
      const linePad = 6;
      const lineH = 22;
      const rowH = exCount * lineH + linePad;
      this.ensure(rowH);
      top = this.y;
      const bg = rowIdx % 2 === 0 ? COLOR.card : COLOR.cardAlt;

      // Category cell (full row height) — dark
      this.page.drawRectangle({
        x: MARGIN,
        y: top - rowH,
        width: catColW,
        height: rowH,
        color: COLOR.cardAlt
      });
      this.page.drawText(row.category.toUpperCase(), {
        x: MARGIN + 12,
        y: top - 18,
        size: 9,
        font: this.fonts.helvBold,
        color: COLOR.red
      });

      // Exercise/sets/reps area background
      this.page.drawRectangle({
        x: MARGIN + catColW,
        y: top - rowH,
        width: CONTENT_W - catColW,
        height: rowH,
        color: bg
      });

      // Each exercise line
      for (let i = 0; i < row.exercises.length; i++) {
        const ex = row.exercises[i];
        const lineY = top - linePad / 2 - 12 - i * lineH;
        // Name (truncate or wrap to col width)
        const nameLines = this.wrap(
          ex.name.toUpperCase(),
          this.fonts.helvBold,
          10,
          exColW - 24
        );
        this.page.drawText(nameLines[0] ?? "", {
          x: MARGIN + catColW + 12,
          y: lineY,
          size: 10,
          font: this.fonts.helvBold,
          color: COLOR.white
        });
        this.page.drawText(ex.sets, {
          x: MARGIN + catColW + exColW + 12,
          y: lineY,
          size: 10,
          font: this.fonts.helv,
          color: COLOR.text
        });
        this.page.drawText(ex.reps, {
          x: MARGIN + catColW + exColW + setsColW + 12,
          y: lineY,
          size: 10,
          font: this.fonts.helv,
          color: COLOR.text
        });
      }

      this.y = top - rowH;
      rowIdx++;
    }

    // Note (red italic)
    if (b.note) {
      this.y -= 8;
      this.ensure(16);
      this.page.drawText("NOTE:", {
        x: MARGIN,
        y: this.y - 10,
        size: 9,
        font: this.fonts.helvBold,
        color: COLOR.red
      });
      const noteX =
        MARGIN + this.fonts.helvBold.widthOfTextAtSize("NOTE:", 9) + 6;
      this.drawWrapped(b.note, {
        x: noteX,
        maxWidth: CONTENT_W - (noteX - MARGIN),
        font: this.fonts.helvBoldOblique,
        size: 9,
        color: COLOR.redBright
      });
    }
    this.y -= 14;
  }

  // ── Text ───────────────────────────────────────────────────────────

  private renderText(b: { heading?: string; body: string }) {
    this.y -= 6;
    if (b.heading) {
      this.drawWrapped(b.heading.toUpperCase(), {
        x: MARGIN,
        maxWidth: CONTENT_W,
        font: this.fonts.helvBold,
        size: 14,
        color: COLOR.white
      });
      this.page.drawRectangle({
        x: MARGIN,
        y: this.y + 2,
        width: 36,
        height: 2,
        color: COLOR.red
      });
      this.y -= 8;
    }
    const paragraphs = b.body.split(/\n\s*\n/);
    for (const para of paragraphs) {
      if (!para.trim()) continue;
      this.drawWrapped(para.replace(/\n/g, " ").trim(), {
        x: MARGIN,
        maxWidth: CONTENT_W,
        font: this.fonts.helv,
        size: 10.5,
        color: COLOR.text,
        lineGap: 4
      });
      this.y -= 4;
    }
    this.y -= 6;
  }

  // ── Callout ────────────────────────────────────────────────────────

  private renderCallout(b: {
    variant?: "info" | "warning" | "success" | "accent";
    title?: string;
    body: string;
  }) {
    const variant = b.variant ?? "accent";
    const palette =
      variant === "info"
        ? { bg: COLOR.infoBg, bar: COLOR.infoBar }
        : variant === "warning"
          ? { bg: COLOR.warnBg, bar: COLOR.warnBar }
          : variant === "success"
            ? { bg: COLOR.successBg, bar: COLOR.successBar }
            : { bg: COLOR.accentBg, bar: COLOR.red };

    const padX = 14;
    const padY = 12;
    const innerW = CONTENT_W - 2 * padX - 6;

    const titleH = b.title ? 13 + 6 : 0;
    const bodyLines = this.wrap(b.body, this.fonts.helv, 10.5, innerW);
    const bodyH = bodyLines.length * (10.5 + 4);
    const totalH = padY * 2 + titleH + bodyH;

    this.ensure(totalH + 6);

    const top = this.y;
    const bottom = top - totalH;

    this.page.drawRectangle({
      x: MARGIN,
      y: bottom,
      width: CONTENT_W,
      height: totalH,
      color: palette.bg
    });
    this.page.drawRectangle({
      x: MARGIN,
      y: bottom,
      width: 4,
      height: totalH,
      color: palette.bar
    });

    this.y = top - padY;
    if (b.title) {
      this.drawWrapped(b.title.toUpperCase(), {
        x: MARGIN + padX + 6,
        maxWidth: innerW,
        font: this.fonts.helvBold,
        size: 11,
        color: COLOR.white
      });
      this.y -= 2;
    }
    this.drawWrapped(b.body, {
      x: MARGIN + padX + 6,
      maxWidth: innerW,
      font: this.fonts.helv,
      size: 10.5,
      color: COLOR.text
    });
    this.y = bottom - 10;
  }

  // ── List ───────────────────────────────────────────────────────────

  private renderList(b: {
    heading?: string;
    ordered?: boolean;
    items: string[];
  }) {
    this.y -= 4;
    if (b.heading) {
      this.drawWrapped(b.heading.toUpperCase(), {
        x: MARGIN,
        maxWidth: CONTENT_W,
        font: this.fonts.helvBold,
        size: 13,
        color: COLOR.white
      });
      this.y -= 4;
    }
    for (let i = 0; i < b.items.length; i++) {
      const bullet = b.ordered ? `${i + 1}.` : "▸";
      const bulletW = this.fonts.helvBold.widthOfTextAtSize(bullet, 10.5);
      this.ensure(14);
      const startY = this.y;
      this.page.drawText(bullet, {
        x: MARGIN + 2,
        y: this.y - 10.5,
        size: 10.5,
        font: this.fonts.helvBold,
        color: COLOR.red
      });
      this.y = startY;
      this.drawWrapped(b.items[i], {
        x: MARGIN + 4 + bulletW + 6,
        maxWidth: CONTENT_W - bulletW - 12,
        font: this.fonts.helv,
        size: 10.5,
        color: COLOR.text,
        lineGap: 4
      });
      this.y -= 2;
    }
    this.y -= 4;
  }

  // ── Meal day ───────────────────────────────────────────────────────

  private renderMealDay(b: {
    label: string;
    totalKcal?: number;
    totalProteinG?: number;
    totalCarbsG?: number;
    totalFatG?: number;
    meals: Array<{
      name: string;
      time?: string;
      foods: string[];
      kcal?: number;
      proteinG?: number;
      carbsG?: number;
      fatG?: number;
    }>;
  }) {
    this.y -= 6;
    // Banner (red, full width)
    const bannerH = 32;
    this.ensure(bannerH + 12);
    let top = this.y;
    this.page.drawRectangle({
      x: MARGIN,
      y: top - bannerH,
      width: CONTENT_W,
      height: bannerH,
      color: COLOR.red
    });
    this.page.drawText(b.label.toUpperCase(), {
      x: MARGIN + 14,
      y: top - bannerH / 2 - 5,
      size: 14,
      font: this.fonts.helvBold,
      color: COLOR.white
    });
    if (b.totalKcal !== undefined) {
      const macroLine = [
        `${b.totalKcal} KCAL`,
        b.totalProteinG !== undefined ? `${b.totalProteinG}P` : null,
        b.totalCarbsG !== undefined ? `${b.totalCarbsG}C` : null,
        b.totalFatG !== undefined ? `${b.totalFatG}F` : null
      ]
        .filter(Boolean)
        .join("  ·  ");
      const w = this.fonts.helvBold.widthOfTextAtSize(macroLine, 11);
      this.page.drawText(macroLine, {
        x: PAGE_W - MARGIN - 14 - w,
        y: top - bannerH / 2 - 4,
        size: 11,
        font: this.fonts.helvBold,
        color: COLOR.white
      });
    }
    this.y = top - bannerH;

    for (let mi = 0; mi < b.meals.length; mi++) {
      const meal = b.meals[mi];
      const bg = mi % 2 === 0 ? COLOR.card : COLOR.cardAlt;
      const foodsLines = this.wrap(
        meal.foods.join(" · "),
        this.fonts.helv,
        10,
        CONTENT_W - 30
      );
      const rowH = 20 + foodsLines.length * 14 + 8;
      this.ensure(rowH);
      top = this.y;
      this.page.drawRectangle({
        x: MARGIN,
        y: top - rowH,
        width: CONTENT_W,
        height: rowH,
        color: bg
      });
      const nameText = meal.time
        ? `${meal.name.toUpperCase()}  ·  ${meal.time}`
        : meal.name.toUpperCase();
      this.page.drawText(nameText, {
        x: MARGIN + 14,
        y: top - 16,
        size: 11,
        font: this.fonts.helvBold,
        color: COLOR.white
      });
      if (
        meal.kcal !== undefined ||
        meal.proteinG !== undefined ||
        meal.carbsG !== undefined ||
        meal.fatG !== undefined
      ) {
        const macroLine = [
          meal.kcal !== undefined ? `${meal.kcal} KCAL` : null,
          meal.proteinG !== undefined ? `${meal.proteinG}P` : null,
          meal.carbsG !== undefined ? `${meal.carbsG}C` : null,
          meal.fatG !== undefined ? `${meal.fatG}F` : null
        ]
          .filter(Boolean)
          .join("  ·  ");
        const mw = this.fonts.helvBold.widthOfTextAtSize(macroLine, 9);
        this.page.drawText(macroLine, {
          x: PAGE_W - MARGIN - 14 - mw,
          y: top - 16,
          size: 9,
          font: this.fonts.helvBold,
          color: COLOR.red
        });
      }
      let foodY = top - 32;
      for (const line of foodsLines) {
        this.page.drawText(line, {
          x: MARGIN + 14,
          y: foodY,
          size: 10,
          font: this.fonts.helv,
          color: COLOR.text
        });
        foodY -= 14;
      }
      this.y = top - rowH;
    }
    this.y -= 8;
  }

  // ── Milestones ─────────────────────────────────────────────────────

  private renderMilestones(b: {
    parentGoal: string;
    items: Array<{
      description: string;
      completed: boolean;
      target?: string;
    }>;
  }) {
    this.y -= 6;
    this.drawWrapped(`GOAL: ${b.parentGoal.toUpperCase()}`, {
      x: MARGIN,
      maxWidth: CONTENT_W,
      font: this.fonts.helvBold,
      size: 13,
      color: COLOR.white
    });
    this.y -= 2;
    const done = b.items.filter((i) => i.completed).length;
    this.drawWrapped(`PROGRESS: ${done} OF ${b.items.length} MILESTONES`, {
      x: MARGIN,
      maxWidth: CONTENT_W,
      font: this.fonts.helvBold,
      size: 10,
      color: COLOR.red
    });
    this.y -= 4;

    for (let i = 0; i < b.items.length; i++) {
      const m = b.items[i];
      this.ensure(26);
      const top = this.y;
      // Checkbox
      this.page.drawRectangle({
        x: MARGIN,
        y: top - 14,
        width: 14,
        height: 14,
        borderColor: m.completed ? COLOR.red : COLOR.border,
        borderWidth: 1,
        color: m.completed ? COLOR.red : COLOR.bg
      });
      if (m.completed) {
        this.page.drawLine({
          start: { x: MARGIN + 3, y: top - 8 },
          end: { x: MARGIN + 6, y: top - 11 },
          thickness: 1.5,
          color: COLOR.white
        });
        this.page.drawLine({
          start: { x: MARGIN + 6, y: top - 11 },
          end: { x: MARGIN + 11, y: top - 4 },
          thickness: 1.5,
          color: COLOR.white
        });
      }
      const num = `${i + 1}.`;
      const numW = this.fonts.helvBold.widthOfTextAtSize(num, 10);
      this.page.drawText(num, {
        x: MARGIN + 22,
        y: top - 11,
        size: 10,
        font: this.fonts.helvBold,
        color: COLOR.red
      });
      this.y = top;
      this.drawWrapped(m.description, {
        x: MARGIN + 22 + numW + 6,
        maxWidth: CONTENT_W - 22 - numW - 6,
        font: this.fonts.helv,
        size: 11,
        color: m.completed ? COLOR.muted : COLOR.white
      });
      if (m.target) {
        this.drawWrapped(`TARGET: ${m.target.toUpperCase()}`, {
          x: MARGIN + 22 + numW + 6,
          maxWidth: CONTENT_W - 22 - numW - 6,
          font: this.fonts.helvOblique,
          size: 9,
          color: COLOR.muted
        });
      }
      this.y -= 4;
    }
    this.y -= 4;
  }

  // ── Metric grid ────────────────────────────────────────────────────

  private renderMetricGrid(b: {
    metrics: Array<{ label: string; value: string; sub?: string }>;
  }) {
    this.y -= 6;
    const cols = b.metrics.length;
    const gap = 8;
    const cardW = (CONTENT_W - gap * (cols - 1)) / cols;
    const cardH = 70;
    this.ensure(cardH + 8);
    const top = this.y;
    for (let i = 0; i < cols; i++) {
      const m = b.metrics[i];
      const x = MARGIN + i * (cardW + gap);
      this.page.drawRectangle({
        x,
        y: top - cardH,
        width: cardW,
        height: cardH,
        color: COLOR.card,
        borderColor: COLOR.border,
        borderWidth: 0.5
      });
      this.page.drawRectangle({
        x,
        y: top - cardH,
        width: 4,
        height: cardH,
        color: COLOR.red
      });
      this.page.drawText(m.label.toUpperCase(), {
        x: x + 14,
        y: top - 18,
        size: 8,
        font: this.fonts.helvBold,
        color: COLOR.red
      });
      const valueLines = this.wrap(
        m.value,
        this.fonts.helvBold,
        20,
        cardW - 24
      );
      this.page.drawText(valueLines[0] ?? "", {
        x: x + 14,
        y: top - 42,
        size: 20,
        font: this.fonts.helvBold,
        color: COLOR.white
      });
      if (m.sub) {
        this.page.drawText(m.sub.toUpperCase(), {
          x: x + 14,
          y: top - 58,
          size: 9,
          font: this.fonts.helvBold,
          color: COLOR.muted
        });
      }
    }
    this.y = top - cardH - 8;
  }

  // ── Divider ────────────────────────────────────────────────────────

  private renderDivider() {
    this.y -= 6;
    this.ensure(6);
    this.page.drawLine({
      start: { x: MARGIN, y: this.y },
      end: { x: PAGE_W - MARGIN, y: this.y },
      thickness: 0.75,
      color: COLOR.divider
    });
    // Red center accent
    this.page.drawRectangle({
      x: PAGE_W / 2 - 16,
      y: this.y - 1,
      width: 32,
      height: 2,
      color: COLOR.red
    });
    this.y -= 14;
  }
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(
      null,
      bytes.subarray(i, i + chunk) as unknown as number[]
    );
  }
  return btoa(binary);
}

export default {
  async fetch(request: Request, env: Env) {
    return (
      (await routeAgentRequest(request, env)) ||
      new Response("Not found", { status: 404 })
    );
  }
} satisfies ExportedHandler<Env>;
