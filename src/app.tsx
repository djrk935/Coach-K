/**
 * Coach K UI: chat, hero, sidebar, attachments, brand theme.
 *
 * Part of Coach K — an AI personal fitness coach.
 * @author Dayan Kijege <dayanhizamaru@gmail.com>
 * @license MIT
 */

import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState
} from "react";
import { useAgent } from "agents/react";
import { useAgentChat } from "@cloudflare/ai-chat/react";
import { getToolName, isToolUIPart, type UIMessage } from "ai";
import type { ChatAgent } from "./server";
import { Toasty, useKumoToastManager } from "@cloudflare/kumo/components/toast";
import { Streamdown } from "streamdown";
import { code } from "@streamdown/code";
import {
  PaperPlaneRightIcon,
  StopIcon,
  TrashIcon,
  XIcon,
  PaperclipIcon,
  BarbellIcon,
  FlameIcon,
  TrendUpIcon,
  ChartLineUpIcon,
  ClipboardIcon,
  ListIcon,
  SparkleIcon,
  HeartbeatIcon
} from "@phosphor-icons/react";

// ── Attachment helpers ────────────────────────────────────────────────

interface Attachment {
  id: string;
  file: File;
  preview: string;
  mediaType: string;
}

function createAttachment(file: File): Attachment {
  return {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    file,
    preview: URL.createObjectURL(file),
    mediaType: file.type || "application/octet-stream"
  };
}

function fileToDataUri(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

// ── Video → frames (privacy-first form analysis) ──────────────────────
//
// Videos never leave the device. The browser extracts ~5 keyframes and
// only those stills are sent to the agent; the original file stays local.

const VIDEO_FRAME_COUNT = 5;
const VIDEO_FRAME_MAX_WIDTH = 1024;
const VIDEO_FRAME_QUALITY = 0.85;

async function extractVideoFrames(file: File): Promise<File[]> {
  const url = URL.createObjectURL(file);
  try {
    const video = document.createElement("video");
    video.preload = "auto";
    video.muted = true;
    video.playsInline = true;
    video.src = url;

    await new Promise<void>((resolve, reject) => {
      video.onloadedmetadata = () => resolve();
      video.onerror = () => reject(new Error("Could not read video metadata"));
    });

    const duration = video.duration;
    if (!isFinite(duration) || duration <= 0) {
      throw new Error("Could not determine video duration");
    }

    const srcW = video.videoWidth;
    const srcH = video.videoHeight;
    const scale = Math.min(1, VIDEO_FRAME_MAX_WIDTH / srcW);
    const w = Math.round(srcW * scale);
    const h = Math.round(srcH * scale);

    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas 2D context unavailable");

    const frames: File[] = [];
    const baseName = file.name.replace(/\.[^.]+$/, "") || "video";

    for (let i = 0; i < VIDEO_FRAME_COUNT; i++) {
      const t = (duration * (i + 0.5)) / VIDEO_FRAME_COUNT;
      await seekTo(video, t);
      ctx.drawImage(video, 0, 0, w, h);
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((b) => resolve(b), "image/jpeg", VIDEO_FRAME_QUALITY)
      );
      if (!blob) throw new Error(`Frame ${i + 1} failed to encode`);
      frames.push(
        new File(
          [blob],
          `${baseName}-frame-${i + 1}-of-${VIDEO_FRAME_COUNT}.jpg`,
          { type: "image/jpeg" }
        )
      );
    }
    return frames;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function seekTo(video: HTMLVideoElement, t: number): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const onSeeked = () => {
      cleanup();
      resolve();
    };
    const onError = () => {
      cleanup();
      reject(new Error("Seek failed"));
    };
    const cleanup = () => {
      video.removeEventListener("seeked", onSeeked);
      video.removeEventListener("error", onError);
    };
    video.addEventListener("seeked", onSeeked);
    video.addEventListener("error", onError);
    video.currentTime = Math.max(0, Math.min(t, video.duration - 0.001));
  });
}

// ── App root ──────────────────────────────────────────────────────────

export default function App() {
  // Force dark mode at the document level so any third-party widgets
  // pick up the right tokens.
  useEffect(() => {
    document.documentElement.setAttribute("data-mode", "dark");
    document.documentElement.style.colorScheme = "dark";
  }, []);

  return (
    <Toasty>
      <Suspense fallback={<BrandSplash />}>
        <Chat />
      </Suspense>
    </Toasty>
  );
}

function BrandSplash() {
  return (
    <div className="h-full w-full flex items-center justify-center bg-[var(--ck-bg)]">
      <Wordmark size="lg" subdued />
    </div>
  );
}

// ── Branding ──────────────────────────────────────────────────────────

function Wordmark({
  size = "md",
  subdued = false
}: {
  size?: "sm" | "md" | "lg";
  subdued?: boolean;
}) {
  const dims =
    size === "lg"
      ? "text-3xl tracking-[0.4em]"
      : size === "md"
        ? "text-base tracking-[0.32em]"
        : "text-xs tracking-[0.32em]";
  return (
    <div className="flex items-center gap-2 select-none">
      <div
        className={`w-2 h-2 rounded-full bg-[var(--ck-red)] ${subdued ? "opacity-60" : ""}`}
      />
      <span
        className={`${dims} font-bold text-white ${subdued ? "opacity-70" : ""}`}
      >
        COACH·K
      </span>
    </div>
  );
}

// ── Stats helpers (derive from agent state) ───────────────────────────

interface CoachStats {
  workoutsThisWeek: number;
  workoutsThisMonth: number;
  currentStreakDays: number;
  totalWorkouts: number;
  recentPrCount: number;
  weeklyTrainingTarget: number;
  primaryGoal: string | null;
}

function deriveStats(state: unknown): CoachStats {
  const fallback: CoachStats = {
    workoutsThisWeek: 0,
    workoutsThisMonth: 0,
    currentStreakDays: 0,
    totalWorkouts: 0,
    recentPrCount: 0,
    weeklyTrainingTarget: 0,
    primaryGoal: null
  };
  if (!state || typeof state !== "object") return fallback;
  const s = state as {
    workoutLogs?: { date: string }[];
    personalRecords?: { date: string }[];
    profile?: {
      trainingDaysPerWeek?: number;
      primaryGoal?: string;
    };
  };

  const today = new Date();
  const msPerDay = 86_400_000;
  const sortedDates = (s.workoutLogs ?? [])
    .map((w) => w.date)
    .sort()
    .reverse();

  const workoutsInLast = (days: number) =>
    sortedDates.filter(
      (d) => (today.getTime() - new Date(d).getTime()) / msPerDay <= days
    ).length;

  // Streak: consecutive days from today backwards where a workout exists
  let streak = 0;
  if (sortedDates.length > 0) {
    const datesSet = new Set(sortedDates);
    for (let i = 0; i < 365; i++) {
      const d = new Date(today.getTime() - i * msPerDay)
        .toISOString()
        .slice(0, 10);
      if (datesSet.has(d)) {
        streak++;
      } else if (i > 0) {
        // Allow a 1-day rest gap without breaking streak — kinder UX
        if (streak === 0) break;
        if (i === streak) continue;
        break;
      } else {
        break;
      }
    }
  }

  return {
    workoutsThisWeek: workoutsInLast(7),
    workoutsThisMonth: workoutsInLast(30),
    currentStreakDays: streak,
    totalWorkouts: sortedDates.length,
    recentPrCount: (s.personalRecords ?? []).filter(
      (pr) => (today.getTime() - new Date(pr.date).getTime()) / msPerDay <= 30
    ).length,
    weeklyTrainingTarget: s.profile?.trainingDaysPerWeek ?? 0,
    primaryGoal: s.profile?.primaryGoal ?? null
  };
}

// ── Chat shell ────────────────────────────────────────────────────────

function Chat() {
  const [connected, setConnected] = useState(false);
  const [input, setInput] = useState("");
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [isExtractingVideo, setIsExtractingVideo] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const toasts = useKumoToastManager();

  const agent = useAgent<ChatAgent>({
    agent: "ChatAgent",
    onOpen: useCallback(() => setConnected(true), []),
    onClose: useCallback(() => setConnected(false), []),
    onMessage: useCallback(
      (msg: MessageEvent<string>) => {
        try {
          const data = JSON.parse(msg.data) as {
            type: string;
            description?: string;
          };
          if (data.type === "scheduled-task") {
            toasts.add({
              title: "Coach K reminder",
              description: data.description ?? "",
              timeout: 0
            });
          } else if (data.type === "proactive-message") {
            toasts.add({
              title: "Coach K reached out",
              description: "New message in chat.",
              timeout: 0
            });
          }
        } catch {
          /* not JSON — ignore */
        }
      },
      [toasts]
    )
  });

  const {
    messages,
    sendMessage,
    status,
    stop,
    setMessages,
    addToolApprovalResponse
  } = useAgentChat({
    agent,
    experimental_throttle: 50
  });

  const isStreaming = status === "submitted" || status === "streaming";

  // Auto-scroll to bottom on new content
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length, status]);

  // Pull agent state for stats sidebar. Cast through unknown — the actual
  // FitnessState shape is internal to the agent.
  const agentState = (agent as unknown as { state?: unknown }).state;
  const stats = useMemo(() => deriveStats(agentState), [agentState]);

  // ── Attachments ─────────────────────────────────────────────────────

  const addFiles = useCallback(
    async (files: FileList | File[]) => {
      const arr = Array.from(files);
      const images = arr.filter((f) => f.type.startsWith("image/"));
      const videos = arr.filter((f) => f.type.startsWith("video/"));
      if (images.length > 0) {
        setAttachments((prev) => [...prev, ...images.map(createAttachment)]);
      }
      if (videos.length > 0) {
        setIsExtractingVideo(true);
        try {
          for (const video of videos) {
            try {
              const frames = await extractVideoFrames(video);
              setAttachments((prev) => [
                ...prev,
                ...frames.map(createAttachment)
              ]);
            } catch (e) {
              toasts.add({
                title: "Couldn't process video",
                description:
                  e instanceof Error
                    ? e.message
                    : "Try a shorter or different-format clip.",
                timeout: 6000
              });
            }
          }
        } finally {
          setIsExtractingVideo(false);
        }
      }
    },
    [toasts]
  );

  const removeAttachment = useCallback((id: string) => {
    setAttachments((prev) => {
      const att = prev.find((a) => a.id === id);
      if (att) URL.revokeObjectURL(att.preview);
      return prev.filter((a) => a.id !== id);
    });
  }, []);

  // ── Drag-drop ───────────────────────────────────────────────────────

  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.dataTransfer.types.includes("Files")) setIsDragging(true);
  }, []);
  const handleDragLeave = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.currentTarget === e.target) setIsDragging(false);
  }, []);
  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      setIsDragging(false);
      if (e.dataTransfer.files.length > 0) addFiles(e.dataTransfer.files);
    },
    [addFiles]
  );

  // ── Send ────────────────────────────────────────────────────────────

  const handleSend = useCallback(async () => {
    const text = input.trim();
    if ((!text && attachments.length === 0) || isStreaming) return;

    const files = await Promise.all(
      attachments.map(async (a) => ({
        type: "file" as const,
        url: await fileToDataUri(a.file),
        filename: a.file.name,
        mediaType: a.mediaType
      }))
    );
    const parts: UIMessage["parts"] = [];
    if (text) parts.push({ type: "text" as const, text });
    parts.push(...files);

    setInput("");
    setAttachments((prev) => {
      prev.forEach((a) => URL.revokeObjectURL(a.preview));
      return [];
    });
    sendMessage({ role: "user", parts });
  }, [input, attachments, isStreaming, sendMessage]);

  const handleClear = useCallback(() => {
    setMessages([]);
    setAttachments((prev) => {
      prev.forEach((a) => URL.revokeObjectURL(a.preview));
      return [];
    });
  }, [setMessages]);

  // Keyboard: Enter to send, Shift+Enter for newline
  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
      if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
        e.preventDefault();
        handleSend();
      }
    },
    [handleSend]
  );

  // Paste images
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      const files: File[] = [];
      for (const item of items) {
        if (item.kind === "file") {
          const file = item.getAsFile();
          if (file && file.type.startsWith("image/")) files.push(file);
        }
      }
      if (files.length > 0) {
        e.preventDefault();
        addFiles(files);
      }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [addFiles]);

  const isEmpty = messages.length === 0;

  return (
    <div
      className="h-full w-full flex flex-col bg-[var(--ck-bg)] text-white"
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <Header
        connected={connected}
        onClear={handleClear}
        onMenuClick={() => setSidebarOpen((v) => !v)}
        hasMessages={!isEmpty}
      />

      <div className="flex-1 flex min-h-0">
        <main className="flex-1 flex flex-col min-h-0 relative">
          {isDragging && <DragOverlay />}

          {isEmpty ? (
            <Hero onPromptClick={(p) => setInput(p)} stats={stats} />
          ) : (
            <MessageList
              messages={messages}
              isStreaming={isStreaming}
              addToolApprovalResponse={addToolApprovalResponse}
              endRef={messagesEndRef}
            />
          )}

          <Composer
            input={input}
            setInput={setInput}
            attachments={attachments}
            removeAttachment={removeAttachment}
            isExtractingVideo={isExtractingVideo}
            isStreaming={isStreaming}
            onSend={handleSend}
            onStop={stop}
            onAttach={() => fileInputRef.current?.click()}
            onKeyDown={handleKeyDown}
            textareaRef={textareaRef}
          />

          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept="image/*,video/*"
            className="hidden"
            onChange={(e) => {
              if (e.target.files) addFiles(e.target.files);
              e.target.value = "";
            }}
          />
        </main>

        <Sidebar
          open={sidebarOpen}
          onClose={() => setSidebarOpen(false)}
          stats={stats}
          connected={connected}
        />
      </div>
    </div>
  );
}

// ── Header ────────────────────────────────────────────────────────────

function Header({
  connected,
  onClear,
  onMenuClick,
  hasMessages
}: {
  connected: boolean;
  onClear: () => void;
  onMenuClick: () => void;
  hasMessages: boolean;
}) {
  return (
    <header className="flex items-center justify-between px-4 sm:px-6 h-14 border-b border-[var(--ck-border)] bg-[var(--ck-bg)]">
      <div className="flex items-center gap-3">
        <Wordmark size="md" />
        <span className="hidden sm:inline text-[10px] tracking-[0.3em] text-[var(--ck-text-faint)]">
          AI PERFORMANCE COACH
        </span>
      </div>
      <div className="flex items-center gap-3">
        <div className="flex items-center gap-2 px-2.5 py-1 rounded-full bg-[var(--ck-surface)] border border-[var(--ck-border)]">
          <span
            className={`w-1.5 h-1.5 rounded-full ${
              connected
                ? "bg-emerald-500 shadow-[0_0_8px] shadow-emerald-500/60"
                : "bg-[var(--ck-text-faint)]"
            }`}
          />
          <span className="text-[10px] tracking-widest text-[var(--ck-text-muted)] uppercase">
            {connected ? "Live" : "Offline"}
          </span>
        </div>
        {hasMessages && (
          <button
            onClick={onClear}
            className="text-[var(--ck-text-faint)] hover:text-white transition-colors p-2 rounded-md hover:bg-[var(--ck-surface)]"
            title="Clear conversation"
          >
            <TrashIcon size={16} />
          </button>
        )}
        <button
          onClick={onMenuClick}
          className="md:hidden text-[var(--ck-text-faint)] hover:text-white transition-colors p-2 rounded-md hover:bg-[var(--ck-surface)]"
          aria-label="Open stats panel"
        >
          <ListIcon size={18} />
        </button>
      </div>
    </header>
  );
}

// ── Drag overlay ──────────────────────────────────────────────────────

function DragOverlay() {
  return (
    <div className="absolute inset-0 z-40 flex items-center justify-center bg-[var(--ck-bg)]/85 backdrop-blur-sm border-2 border-dashed border-[var(--ck-red)] pointer-events-none">
      <div className="text-center">
        <div className="text-xs tracking-[0.32em] text-[var(--ck-red)] mb-2 font-bold">
          DROP TO ANALYZE
        </div>
        <div className="text-sm text-[var(--ck-text-muted)]">
          Photos and videos process locally first
        </div>
      </div>
    </div>
  );
}

// ── Hero (empty state) ────────────────────────────────────────────────

const STARTER_PROMPTS = [
  {
    label: "Build my program",
    prompt:
      "I'm ready to start training seriously. Walk me through what you need to know to build me a program."
  },
  {
    label: "Check my form",
    prompt:
      "I'll send you a video of my squat. Tell me what's working and what to fix."
  },
  {
    label: "Score this meal",
    prompt:
      "I'm about to eat. I'll describe what's on my plate — score it against my goals and tell me how to make it better."
  },
  {
    label: "How am I doing?",
    prompt: "Pull my data and give me an honest read on my progress this week."
  }
];

function Hero({
  onPromptClick,
  stats
}: {
  onPromptClick: (prompt: string) => void;
  stats: CoachStats;
}) {
  const isReturning = stats.totalWorkouts > 0;
  return (
    <div className="flex-1 overflow-y-auto ck-scroll">
      <div className="max-w-3xl mx-auto px-6 py-12 sm:py-20">
        <div className="flex items-center gap-2 mb-6">
          <span className="text-[10px] tracking-[0.32em] text-[var(--ck-red)] font-bold">
            {isReturning ? "WELCOME BACK" : "GET STARTED"}
          </span>
          <span className="h-px flex-1 bg-gradient-to-r from-[var(--ck-red)] to-transparent" />
        </div>

        <h1 className="text-4xl sm:text-6xl font-bold tracking-tight leading-[1.05] mb-4">
          {isReturning ? (
            <>
              Ready when
              <br />
              <span className="text-[var(--ck-red)]">you are.</span>
            </>
          ) : (
            <>
              Train like you've
              <br />
              <span className="text-[var(--ck-red)]">got a real coach.</span>
            </>
          )}
        </h1>

        <p className="text-base sm:text-lg text-[var(--ck-text-muted)] max-w-xl mb-10 leading-relaxed">
          {isReturning
            ? "Your stats are on the right. Tell me how today's going, or pick a starter below."
            : "Coach K is an evidence-based AI trainer. Personalized programs, form coaching from your videos, macros, recovery — without the spam. Start anywhere."}
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-12">
          {STARTER_PROMPTS.map((p) => (
            <button
              key={p.label}
              onClick={() => onPromptClick(p.prompt)}
              className="group text-left p-4 rounded-xl bg-[var(--ck-surface)] hover:bg-[var(--ck-surface-2)] border border-[var(--ck-border)] hover:border-[var(--ck-red)]/40 transition-all"
            >
              <div className="flex items-center gap-2 mb-1.5">
                <SparkleIcon
                  size={14}
                  weight="fill"
                  className="text-[var(--ck-red)]"
                />
                <span className="text-xs tracking-wider uppercase font-bold text-white">
                  {p.label}
                </span>
              </div>
              <div className="text-sm text-[var(--ck-text-muted)] group-hover:text-white/90 transition-colors leading-snug">
                {p.prompt}
              </div>
            </button>
          ))}
        </div>

        <div className="grid grid-cols-3 gap-3 max-w-md">
          <FeatureChip icon={<BarbellIcon size={14} />} label="Form analysis" />
          <FeatureChip icon={<HeartbeatIcon size={14} />} label="Recovery" />
          <FeatureChip icon={<ChartLineUpIcon size={14} />} label="Progress" />
        </div>
      </div>
    </div>
  );
}

function FeatureChip({
  icon,
  label
}: {
  icon: React.ReactNode;
  label: string;
}) {
  return (
    <div className="flex items-center gap-1.5 text-[10px] tracking-wider uppercase text-[var(--ck-text-faint)]">
      <span className="text-[var(--ck-red)]">{icon}</span>
      <span>{label}</span>
    </div>
  );
}

// ── Message list ──────────────────────────────────────────────────────

function MessageList({
  messages,
  isStreaming,
  addToolApprovalResponse,
  endRef
}: {
  messages: UIMessage[];
  isStreaming: boolean;
  addToolApprovalResponse: (response: {
    id: string;
    approved: boolean;
  }) => void;
  endRef: React.RefObject<HTMLDivElement | null>;
}) {
  return (
    <div className="flex-1 overflow-y-auto ck-scroll">
      <div className="max-w-3xl mx-auto px-4 sm:px-6 py-6 space-y-6">
        {messages.map((message) => (
          <MessageRow
            key={message.id}
            message={message}
            addToolApprovalResponse={addToolApprovalResponse}
          />
        ))}
        {isStreaming &&
          messages.length > 0 &&
          messages[messages.length - 1].role === "user" && <Thinking />}
        <div ref={endRef} />
      </div>
    </div>
  );
}

function MessageRow({
  message,
  addToolApprovalResponse
}: {
  message: UIMessage;
  addToolApprovalResponse: (response: {
    id: string;
    approved: boolean;
  }) => void;
}) {
  if (message.role === "user") return <UserBubble message={message} />;

  // Assistant or system: render parts in order. Skip empty messages.
  const parts = message.parts ?? [];
  const hasContent = parts.some((p) => {
    if (p.type === "text" && (p as { text?: string }).text?.trim()) return true;
    if (isToolUIPart(p)) return true;
    return false;
  });
  if (!hasContent) return null;

  return (
    <div className="ck-fade-up flex gap-3 items-start">
      <CoachAvatar />
      <div className="flex-1 min-w-0 space-y-2">
        <div className="flex items-center gap-2 mb-1">
          <span className="text-xs tracking-[0.2em] font-bold uppercase text-[var(--ck-red)]">
            Coach K
          </span>
        </div>
        {parts.map((part, i) => {
          if (part.type === "text") {
            const text = (part as { text?: string }).text;
            if (!text?.trim()) return null;
            return (
              <div
                key={i}
                className="ck-prose text-[15px] leading-relaxed text-[var(--ck-text)]"
              >
                <Streamdown
                  plugins={{ code }}
                  parseIncompleteMarkdown
                  className="ck-prose"
                >
                  {text}
                </Streamdown>
              </div>
            );
          }
          if (isToolUIPart(part)) {
            return (
              <ToolResult
                key={i}
                part={part}
                addToolApprovalResponse={addToolApprovalResponse}
              />
            );
          }
          return null;
        })}
      </div>
    </div>
  );
}

function UserBubble({ message }: { message: UIMessage }) {
  const text = message.parts
    ?.filter((p) => p.type === "text")
    .map((p) => (p as { text: string }).text)
    .join("\n");
  const fileParts = (message.parts?.filter((p) => p.type === "file") ??
    []) as Array<{
    type: "file";
    url: string;
    mediaType?: string;
  }>;
  const imageFiles = fileParts.filter((p) =>
    (p.mediaType ?? "").startsWith("image/")
  );

  return (
    <div className="ck-fade-up flex justify-end">
      <div className="max-w-[88%] sm:max-w-[78%] space-y-2">
        {imageFiles.length > 0 && (
          <div className="flex flex-wrap gap-2 justify-end">
            {imageFiles.map((f, i) => (
              <img
                key={i}
                src={f.url}
                alt=""
                className="max-h-48 max-w-[200px] rounded-xl ring-1 ring-[var(--ck-border)] object-cover"
              />
            ))}
          </div>
        )}
        {text && (
          <div className="bg-[var(--ck-red)] text-white px-4 py-2.5 rounded-2xl rounded-br-md text-[15px] leading-relaxed shadow-lg shadow-[var(--ck-red-glow)]">
            {text}
          </div>
        )}
      </div>
    </div>
  );
}

function CoachAvatar() {
  return (
    <div className="shrink-0 w-9 h-9 rounded-full bg-gradient-to-br from-[var(--ck-red)] to-[var(--ck-red-deep)] flex items-center justify-center shadow-lg shadow-[var(--ck-red-glow)]">
      <BarbellIcon size={18} weight="bold" className="text-white" />
    </div>
  );
}

function Thinking() {
  return (
    <div className="ck-fade-up flex gap-3 items-start">
      <CoachAvatar />
      <div className="flex items-center gap-1.5 h-9 px-3 rounded-full bg-[var(--ck-surface)] border border-[var(--ck-border)]">
        <span className="ck-dot w-1.5 h-1.5 rounded-full bg-[var(--ck-red)]" />
        <span className="ck-dot w-1.5 h-1.5 rounded-full bg-[var(--ck-red)]" />
        <span className="ck-dot w-1.5 h-1.5 rounded-full bg-[var(--ck-red)]" />
      </div>
    </div>
  );
}

// ── Tool result rendering ─────────────────────────────────────────────

function ToolResult({
  part,
  addToolApprovalResponse
}: {
  part: UIMessage["parts"][number];
  addToolApprovalResponse: (response: {
    id: string;
    approved: boolean;
  }) => void;
}) {
  if (!isToolUIPart(part)) return null;
  const toolName = getToolName(part);

  if (part.state === "output-available") {
    const output = part.output as Record<string, unknown> | null;
    const artifactKind =
      output && typeof output === "object"
        ? (output._artifact as string | undefined)
        : undefined;

    if (artifactKind === "image" && typeof output?.dataUrl === "string") {
      const dataUrl = output.dataUrl as string;
      const prompt = (output.prompt as string | undefined) ?? "";
      return (
        <div className="rounded-xl overflow-hidden border border-[var(--ck-border)] bg-[var(--ck-surface)]">
          <img src={dataUrl} alt={prompt} className="w-full block" />
          {prompt && (
            <div className="px-3 py-2 text-xs text-[var(--ck-text-faint)] border-t border-[var(--ck-border)]">
              {prompt}
            </div>
          )}
        </div>
      );
    }

    if (artifactKind === "pdf" && typeof output?.dataUrl === "string") {
      const dataUrl = output.dataUrl as string;
      const filename = (output.filename as string | undefined) ?? "coach-k.pdf";
      const title = (output.title as string | undefined) ?? filename;
      const sizeKb = output.sizeKb as number | undefined;
      return (
        <div className="rounded-xl border border-[var(--ck-border)] bg-[var(--ck-surface)] p-4 flex items-center gap-4">
          <div className="shrink-0 w-12 h-12 rounded-lg bg-[var(--ck-red)]/15 ring-1 ring-[var(--ck-red)]/30 flex items-center justify-center">
            <ClipboardIcon
              size={20}
              weight="fill"
              className="text-[var(--ck-red)]"
            />
          </div>
          <div className="flex-1 min-w-0">
            <div className="text-sm font-bold text-white truncate">{title}</div>
            <div className="text-xs text-[var(--ck-text-faint)] truncate">
              {filename}
              {sizeKb ? ` · ${sizeKb} KB` : ""}
            </div>
          </div>
          <a
            href={dataUrl}
            download={filename}
            className="shrink-0 text-[11px] tracking-wider font-bold uppercase px-3 py-2 rounded-md bg-[var(--ck-red)] hover:bg-[var(--ck-red-deep)] text-white transition-colors"
          >
            Download
          </a>
        </div>
      );
    }

    // Generic completed tool — render as a subtle pill, not raw JSON
    return <ToolPill name={toolName} status="done" />;
  }

  if (part.state === "input-streaming" || part.state === "input-available") {
    return <ToolPill name={toolName} status="running" />;
  }

  if ("approval" in part && part.state === "approval-requested") {
    const approvalId = (part.approval as { id?: string })?.id;
    const inputObj = (part as { input?: unknown }).input;
    return (
      <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4">
        <div className="text-xs tracking-wider font-bold uppercase text-amber-400 mb-2">
          Approval needed · {toolName}
        </div>
        <pre className="text-xs text-[var(--ck-text-muted)] mb-3 overflow-x-auto">
          {JSON.stringify(inputObj, null, 2)}
        </pre>
        <div className="flex gap-2">
          <button
            onClick={() =>
              approvalId &&
              addToolApprovalResponse({ id: approvalId, approved: true })
            }
            className="text-[11px] tracking-wider font-bold uppercase px-3 py-1.5 rounded-md bg-[var(--ck-red)] hover:bg-[var(--ck-red-deep)] text-white transition-colors"
          >
            Approve
          </button>
          <button
            onClick={() =>
              approvalId &&
              addToolApprovalResponse({ id: approvalId, approved: false })
            }
            className="text-[11px] tracking-wider font-bold uppercase px-3 py-1.5 rounded-md bg-[var(--ck-surface-2)] hover:bg-[var(--ck-surface-3)] text-white transition-colors"
          >
            Deny
          </button>
        </div>
      </div>
    );
  }

  if (part.state === "output-denied") {
    return <ToolPill name={toolName} status="denied" />;
  }

  return null;
}

function ToolPill({
  name,
  status
}: {
  name: string;
  status: "running" | "done" | "denied";
}) {
  const label = humanizeToolName(name);
  const color =
    status === "done"
      ? "text-emerald-400 border-emerald-500/30 bg-emerald-500/5"
      : status === "denied"
        ? "text-red-400 border-red-500/30 bg-red-500/5"
        : "text-[var(--ck-text-muted)] border-[var(--ck-border)] bg-[var(--ck-surface)]";
  return (
    <div
      className={`inline-flex items-center gap-2 px-2.5 py-1 rounded-full border ${color} text-[11px] tracking-wider`}
    >
      {status === "running" && (
        <span className="w-1.5 h-1.5 rounded-full bg-current ck-dot" />
      )}
      <span className="uppercase font-bold">{label}</span>
    </div>
  );
}

function humanizeToolName(name: string): string {
  return name
    .replace(/_/g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/\bget\b/i, "")
    .replace(/\blog\b/i, "")
    .trim();
}

// ── Composer (input) ──────────────────────────────────────────────────

function Composer({
  input,
  setInput,
  attachments,
  removeAttachment,
  isExtractingVideo,
  isStreaming,
  onSend,
  onStop,
  onAttach,
  onKeyDown,
  textareaRef
}: {
  input: string;
  setInput: (v: string) => void;
  attachments: Attachment[];
  removeAttachment: (id: string) => void;
  isExtractingVideo: boolean;
  isStreaming: boolean;
  onSend: () => void;
  onStop: () => void;
  onAttach: () => void;
  onKeyDown: (e: React.KeyboardEvent<HTMLTextAreaElement>) => void;
  textareaRef: React.RefObject<HTMLTextAreaElement | null>;
}) {
  const canSend =
    !isStreaming && (input.trim().length > 0 || attachments.length > 0);

  return (
    <div className="shrink-0 px-4 sm:px-6 pb-4 pt-2 bg-gradient-to-t from-[var(--ck-bg)] via-[var(--ck-bg)] to-transparent">
      <div className="max-w-3xl mx-auto">
        {isExtractingVideo && (
          <div className="mb-2 px-3 py-2 rounded-lg bg-[var(--ck-red-soft)] border border-[var(--ck-red)]/30 text-xs text-[var(--ck-text)] flex items-center gap-2">
            <span className="ck-dot w-1.5 h-1.5 rounded-full bg-[var(--ck-red)]" />
            Extracting frames from video locally — your video never leaves this
            device.
          </div>
        )}

        {attachments.length > 0 && (
          <div className="mb-2 flex flex-wrap gap-2">
            {attachments.map((a) => (
              <div
                key={a.id}
                className="relative w-16 h-16 rounded-lg overflow-hidden ring-1 ring-[var(--ck-border)] bg-[var(--ck-surface)] group"
              >
                <img
                  src={a.preview}
                  alt=""
                  className="w-full h-full object-cover"
                />
                <button
                  onClick={() => removeAttachment(a.id)}
                  className="absolute top-0.5 right-0.5 w-5 h-5 rounded-full bg-black/70 hover:bg-black text-white flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity"
                  aria-label="Remove"
                >
                  <XIcon size={11} weight="bold" />
                </button>
              </div>
            ))}
          </div>
        )}

        <div className="relative flex items-end gap-2 bg-[var(--ck-surface)] border border-[var(--ck-border)] focus-within:border-[var(--ck-red)]/40 rounded-2xl p-2 transition-colors">
          <button
            onClick={onAttach}
            className="shrink-0 w-9 h-9 rounded-lg text-[var(--ck-text-muted)] hover:text-white hover:bg-[var(--ck-surface-2)] flex items-center justify-center transition-colors"
            aria-label="Attach image or video"
            title="Attach image or video"
          >
            <PaperclipIcon size={18} />
          </button>
          <textarea
            ref={textareaRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder="Message Coach K..."
            rows={1}
            className="flex-1 bg-transparent outline-none resize-none py-2 px-1 text-[15px] text-white placeholder:text-[var(--ck-text-faint)] max-h-40"
            style={{
              minHeight: "36px",
              height: "auto"
            }}
            onInput={(e) => {
              const t = e.currentTarget;
              t.style.height = "auto";
              t.style.height = `${Math.min(t.scrollHeight, 160)}px`;
            }}
          />
          {isStreaming ? (
            <button
              onClick={onStop}
              className="shrink-0 w-9 h-9 rounded-lg bg-[var(--ck-surface-3)] hover:bg-[var(--ck-border)] flex items-center justify-center transition-colors"
              aria-label="Stop"
              title="Stop generating"
            >
              <StopIcon size={16} weight="fill" className="text-white" />
            </button>
          ) : (
            <button
              onClick={onSend}
              disabled={!canSend}
              className={`shrink-0 w-9 h-9 rounded-lg flex items-center justify-center transition-all ${
                canSend
                  ? "bg-[var(--ck-red)] hover:bg-[var(--ck-red-deep)] text-white shadow-md shadow-[var(--ck-red-glow)]"
                  : "bg-[var(--ck-surface-3)] text-[var(--ck-text-faint)] cursor-not-allowed"
              }`}
              aria-label="Send"
            >
              <PaperPlaneRightIcon size={16} weight="fill" />
            </button>
          )}
        </div>
        <div className="mt-1.5 px-2 text-[10px] text-[var(--ck-text-faint)] tracking-wide">
          Enter to send · Shift+Enter for newline · Drop images and videos to
          attach
        </div>
      </div>
    </div>
  );
}

// ── Sidebar (stats) ───────────────────────────────────────────────────

function Sidebar({
  open,
  onClose,
  stats,
  connected
}: {
  open: boolean;
  onClose: () => void;
  stats: CoachStats;
  connected: boolean;
}) {
  return (
    <>
      {/* Mobile drawer backdrop */}
      {open && (
        <button
          type="button"
          aria-label="Close stats panel"
          className="md:hidden fixed inset-0 z-40 bg-black/60 backdrop-blur-sm cursor-default"
          onClick={onClose}
        />
      )}
      <aside
        className={`
          fixed md:static right-0 top-0 bottom-0 z-40
          w-[300px] md:w-[280px] shrink-0
          border-l border-[var(--ck-border)] bg-[var(--ck-bg)]
          flex flex-col
          transition-transform duration-200 ease-out
          ${open ? "translate-x-0" : "translate-x-full md:translate-x-0"}
        `}
      >
        <div className="md:hidden flex items-center justify-between h-14 px-4 border-b border-[var(--ck-border)]">
          <span className="text-xs tracking-[0.32em] font-bold text-white">
            DASHBOARD
          </span>
          <button
            onClick={onClose}
            className="text-[var(--ck-text-faint)] hover:text-white p-2"
            aria-label="Close"
          >
            <XIcon size={18} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto ck-scroll p-4 space-y-4">
          <SidebarSection title="This week">
            <StatGrid>
              <Stat
                icon={<BarbellIcon size={14} weight="fill" />}
                value={stats.workoutsThisWeek}
                label="Sessions"
                sub={
                  stats.weeklyTrainingTarget
                    ? `of ${stats.weeklyTrainingTarget} target`
                    : undefined
                }
              />
              <Stat
                icon={<FlameIcon size={14} weight="fill" />}
                value={stats.currentStreakDays}
                label={
                  stats.currentStreakDays === 1 ? "Day streak" : "Day streak"
                }
              />
            </StatGrid>
          </SidebarSection>

          <SidebarSection title="Overall">
            <StatGrid>
              <Stat
                icon={<ChartLineUpIcon size={14} weight="bold" />}
                value={stats.totalWorkouts}
                label="Total sessions"
              />
              <Stat
                icon={<TrendUpIcon size={14} weight="bold" />}
                value={stats.recentPrCount}
                label="PRs · 30d"
                accent={stats.recentPrCount > 0}
              />
            </StatGrid>
          </SidebarSection>

          {stats.primaryGoal && (
            <SidebarSection title="Focus">
              <div className="text-sm text-white capitalize">
                {stats.primaryGoal.replace(/_/g, " ")}
              </div>
            </SidebarSection>
          )}

          <SidebarSection title="How to use">
            <ul className="text-xs text-[var(--ck-text-muted)] space-y-2 leading-relaxed">
              <li>Drop a video — frames stay on your device.</li>
              <li>Describe a meal — get macros + a score.</li>
              <li>Mention pain — the program adapts.</li>
              <li>Ask for a program PDF — get a real one.</li>
            </ul>
          </SidebarSection>
        </div>

        <div className="border-t border-[var(--ck-border)] px-4 py-3 flex items-center gap-2">
          <span
            className={`w-1.5 h-1.5 rounded-full ${
              connected ? "bg-emerald-500" : "bg-[var(--ck-text-faint)]"
            }`}
          />
          <span className="text-[10px] tracking-widest uppercase text-[var(--ck-text-muted)]">
            {connected ? "Coach K · Live" : "Reconnecting"}
          </span>
        </div>
      </aside>
    </>
  );
}

function SidebarSection({
  title,
  children
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <div className="text-[10px] tracking-[0.28em] font-bold text-[var(--ck-text-faint)] uppercase mb-2">
        {title}
      </div>
      {children}
    </div>
  );
}

function StatGrid({ children }: { children: React.ReactNode }) {
  return <div className="grid grid-cols-2 gap-2">{children}</div>;
}

function Stat({
  icon,
  value,
  label,
  sub,
  accent
}: {
  icon: React.ReactNode;
  value: number | string;
  label: string;
  sub?: string;
  accent?: boolean;
}) {
  return (
    <div className="rounded-lg bg-[var(--ck-surface)] border border-[var(--ck-border)] p-3">
      <div
        className={`flex items-center gap-1.5 mb-1.5 ${
          accent ? "text-[var(--ck-red)]" : "text-[var(--ck-text-faint)]"
        }`}
      >
        {icon}
        <span className="text-[9px] tracking-widest uppercase font-bold">
          {label}
        </span>
      </div>
      <div className="text-xl font-bold text-white leading-none">{value}</div>
      {sub && (
        <div className="text-[10px] text-[var(--ck-text-faint)] mt-1">
          {sub}
        </div>
      )}
    </div>
  );
}
