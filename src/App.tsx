import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  Command,
  Copy,
  Download,
  FolderGit2,
  Keyboard,
  Layers,
  Mic,
  MicOff,
  Monitor,
  Play,
  Send,
  Sparkles,
  Square,
  Terminal,
  Volume2,
  VolumeX,
} from "lucide-react";
import { OrionAvatar } from "./components/OrionAvatar";
import {
  VOICE_PACKS,
  type AutomationStep,
  type AvatarActivity,
  type AvatarMood,
  type ChatTurn,
  type OrionTab,
  type RepoStats,
  type VoicePackId,
} from "./types";

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: SpeechRecognitionResultLike;
  };
}

interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((e: SpeechRecognitionEventLike) => void) | null;
  onerror: ((e: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

type SpeechCtor = new () => SpeechRecognitionLike;

function getSpeechRecognitionCtor(): SpeechCtor | null {
  const w = window as unknown as {
    SpeechRecognition?: SpeechCtor;
    webkitSpeechRecognition?: SpeechCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

function formatKeyCombo(e: KeyboardEvent): string {
  const parts: string[] = [];
  if (e.ctrlKey) parts.push("Ctrl");
  if (e.altKey) parts.push("Alt");
  if (e.shiftKey) parts.push("Shift");
  if (e.metaKey) parts.push("Super");
  const key = e.key === " " ? "Space" : e.key;
  if (!["Control", "Alt", "Shift", "Meta"].includes(key)) {
    parts.push(key.length === 1 ? key.toUpperCase() : key);
  }
  return parts.join("+");
}

function matchesWakePhrase(transcript: string, customName: string): { matched: boolean; rest: string } {
  const clean = transcript.trim();
  const base = customName.trim().toLowerCase() || "orion";
  const variants = base === "orion" ? ["orion", "orian", "oreon", "o'ryan"] : [base];
  const lower = clean.toLowerCase();
  for (const name of variants) {
    const pattern = new RegExp(`(?:^|[.!?]\\s+|\\b(?:um|okay|so)\\s+)(?:hey|hi|hay|heya|hiya)[,\\s]+${name}[,\\s.!?]*(.*)$`, "i");
    const m = lower.match(pattern);
    if (m) {
      const idx = clean.length - (m[1]?.length ?? 0);
      return { matched: true, rest: clean.slice(idx).trim() };
    }
  }
  return { matched: false, rest: "" };
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

const SAMPLE_MULTI_STEP_PROMPTS = [
  "Open Firefox, go to Zorin OS themes, and click the top dark theme download button",
  "Launch LibreOffice Writer, type a quick project standup note, and save it to Desktop",
  "Focus VS Code, open the terminal panel, and run git status",
];

const ZORIN_FIXES = [
  {
    title: "Zorin OS 18 t64 & Ubuntu 22.04 CI Baseline",
    detail: "Resolves libasound2t64 / libfuse2t64 vs libasound2 / libfuse2 automatically on Zorin OS 17 & 18, uses build.sh with target-triple output lookup (no broken npx tauri build), and compiles on ubuntu-22.04 for glibc 2.35+ compatibility.",
  },
  {
    title: "Native Linux GUI & OCR Control (hands-linux)",
    detail: "Full Rust hands-linux sidecar supporting numeric window IDs, bounds, done step trails, OCR find-text/ocr-find/ui caching, fill, choose, keyboard chords, and multi-step chains across X11 and Wayland.",
  },
  {
    title: "Copilot Key & Cold-Start --panel Trigger",
    detail: "Registers hardware F23 and Super+Shift+F23 Copilot global hotkeys in Rust alongside Zorin gsettings bindings, and handles --panel / --talk flags on both cold launch and single-instance wake.",
  },
  {
    title: "Hey ORION Wake Word & Velvet Voice Pack",
    detail: "Rebranded wake matching to Hey ORION (wake.rs + wakename.mjs), switched default persona/look to ORION live avatar, and wired Gemini 3.8 Flash TTS Aoede seductive female vocal style.",
  },
];

export default function App() {
  const [activeTab, setActiveTab] = useState<OrionTab>("companion");
  const [mood, setMood] = useState<AvatarMood>("attentive");
  const [activity, setActivity] = useState<AvatarActivity>("idle");
  const [audioLevel, setAudioLevel] = useState(0);

  const [voicePack, setVoicePack] = useState<VoicePackId>("velvet");
  const [customStylePrompt, setCustomStylePrompt] = useState(VOICE_PACKS[0].defaultStyle);
  const [customTalkInstructions, setCustomTalkInstructions] = useState(
    "Keep responses personal, alluring, confident, and incisive. Confirm multi-step desktop actions smoothly."
  );
  const [autoSpeak, setAutoSpeak] = useState(true);
  const [wakeWordName, setWakeWordName] = useState("ORION");
  const [wakeListenerOn, setWakeListenerOn] = useState(false);
  const [liveTranscript, setLiveTranscript] = useState("");
  const [speechError, setSpeechError] = useState<string | null>(null);
  const [awaitingCommandAfterWake, setAwaitingCommandAfterWake] = useState(false);

  const [copilotShortcut, setCopilotShortcut] = useState("F23");
  const [recordingShortcut, setRecordingShortcut] = useState(false);
  const [copilotNotice, setCopilotNotice] = useState<string | null>(null);

  const [inputText, setInputText] = useState("");
  const [chatError, setChatError] = useState<string | null>(null);
  const [turns, setTurns] = useState<ChatTurn[]>([
    {
      id: "welcome-1",
      role: "orion",
      text: "I am right here on your deck. Say \"Hey ORION\", press your Copilot key, or tell me what to handle on screen.",
      timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
      mood: "attentive",
      steps: [],
    },
  ]);

  const [activeStepIdx, setActiveStepIdx] = useState<number | null>(null);
  const [completedSteps, setCompletedSteps] = useState<Record<string, number>>({});
  const [repoStats, setRepoStats] = useState<RepoStats | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [githubUsername, setGithubUsername] = useState("");

  const audioCtxRef = useRef<AudioContext | null>(null);
  const sourceNodeRef = useRef<AudioBufferSourceNode | null>(null);
  const rafRef = useRef<number | null>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const chatEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const speechSupported = useMemo(() => Boolean(getSpeechRecognitionCtor()), []);
  const currentPack = useMemo(
    () => VOICE_PACKS.find((p) => p.id === voicePack) ?? VOICE_PACKS[0],
    [voicePack]
  );

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [turns, activity]);

  useEffect(() => {
    fetch("/api/orion/repo-stats")
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data && typeof data.fileCount === "number") {
          setRepoStats(data);
        }
      })
      .catch(() => {});
  }, []);

  const stopAudio = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    try {
      sourceNodeRef.current?.stop();
    } catch {
      // Ignore already stopped audio nodes
    }
    sourceNodeRef.current = null;
    setAudioLevel(0);
    setActivity((prev) => (prev === "speaking" ? "idle" : prev));
  }, []);

  const playChime = useCallback(() => {
    try {
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = audioCtxRef.current ?? new Ctx();
      audioCtxRef.current = ctx;
      if (ctx.state === "suspended") {
        void ctx.resume();
      }
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(523.25, ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(783.99, ctx.currentTime + 0.14);
      gain.gain.setValueAtTime(0.08, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.22);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.23);
    } catch {
      // Non-critical if audio blocked before gesture
    }
  }, []);

  const speakText = useCallback(
    async (text: string) => {
      if (!text.trim()) return;
      stopAudio();
      setActivity("speaking");
      setSpeechError(null);
      try {
        const res = await fetch("/api/orion/speak", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            text,
            voicePack,
            customStyle: customStylePrompt,
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || "Voice generation failed");
        }

        const binary = atob(data.audioBase64);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) {
          bytes[i] = binary.charCodeAt(i);
        }

        const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        const ctx = audioCtxRef.current ?? new Ctx();
        audioCtxRef.current = ctx;
        if (ctx.state === "suspended") {
          await ctx.resume();
        }

        const buffer = await ctx.decodeAudioData(bytes.buffer.slice(0));
        const source = ctx.createBufferSource();
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 64;
        source.buffer = buffer;
        source.connect(analyser);
        analyser.connect(ctx.destination);
        sourceNodeRef.current = source;

        const freqData = new Uint8Array(analyser.frequencyBinCount);
        const tickMeter = () => {
          analyser.getByteFrequencyData(freqData);
          let sum = 0;
          for (let i = 0; i < freqData.length; i++) sum += freqData[i];
          const avg = sum / (freqData.length * 255);
          setAudioLevel(Math.min(1, avg * 1.9));
          rafRef.current = requestAnimationFrame(tickMeter);
        };
        rafRef.current = requestAnimationFrame(tickMeter);

        source.onended = () => {
          if (rafRef.current !== null) {
            cancelAnimationFrame(rafRef.current);
            rafRef.current = null;
          }
          setAudioLevel(0);
          setActivity("idle");
        };

        source.start(0);
      } catch (err) {
        setActivity("idle");
        setAudioLevel(0);
        setSpeechError(err instanceof Error ? err.message : "Unable to play voice");
      }
    },
    [customStylePrompt, stopAudio, voicePack]
  );

  const sendMessage = useCallback(
    async (rawText: string) => {
      const text = rawText.trim();
      if (!text) return;
      setChatError(null);
      setInputText("");
      setAwaitingCommandAfterWake(false);
      stopAudio();

      const userTurn: ChatTurn = {
        id: `u-${Date.now()}`,
        role: "user",
        text,
        timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
      };

      setTurns((prev) => [...prev, userTurn]);
      setActivity("thinking");
      setMood("focused");

      try {
        const res = await fetch("/api/orion/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            message: text,
            history: turns.slice(-8).map((t) => ({ role: t.role, text: t.text })),
            wakeName: wakeWordName,
            customTalkPrompt: customTalkInstructions,
            voicePack,
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || "Failed to reach ORION");
        }

        const orionTurn: ChatTurn = {
          id: `o-${Date.now()}`,
          role: "orion",
          text: data.reply,
          timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
          mood: data.mood || "attentive",
          taskTitle: data.taskTitle || "",
          steps: Array.isArray(data.steps) ? data.steps : [],
        };

        setTurns((prev) => [...prev, orionTurn]);
        setMood(orionTurn.mood ?? "attentive");

        if (autoSpeak) {
          await speakText(orionTurn.text);
        } else {
          setActivity("idle");
        }
      } catch (err) {
        setActivity("idle");
        setChatError(err instanceof Error ? err.message : "Request failed");
      }
    },
    [autoSpeak, customTalkInstructions, speakText, stopAudio, turns, voicePack, wakeWordName]
  );

  const triggerCopilotWake = useCallback(() => {
    playChime();
    setMood("attentive");
    setActivity("listening");
    setAwaitingCommandAfterWake(true);
    setCopilotNotice(`Copilot trigger (${copilotShortcut}) summoned ORION`);
    inputRef.current?.focus();
    setTimeout(() => setCopilotNotice(null), 3200);
  }, [copilotShortcut, playChime]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (recordingShortcut) {
        if (["Control", "Alt", "Shift", "Meta"].includes(e.key)) return;
        e.preventDefault();
        const combo = formatKeyCombo(e);
        setCopilotShortcut(combo);
        setRecordingShortcut(false);
        setCopilotNotice(`Copilot shortcut bound to ${combo}`);
        setTimeout(() => setCopilotNotice(null), 2600);
        return;
      }

      const combo = formatKeyCombo(e);
      const isDefaultCopilot =
        e.key === "F23" ||
        e.key === "LaunchAssistant" ||
        e.key === "XF86Assistant" ||
        (e.metaKey && e.shiftKey && e.key.toUpperCase() === "F23") ||
        combo.toLowerCase() === copilotShortcut.toLowerCase();

      if (isDefaultCopilot) {
        e.preventDefault();
        triggerCopilotWake();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [copilotShortcut, recordingShortcut, triggerCopilotWake]);

  useEffect(() => {
    if (!wakeListenerOn) {
      recognitionRef.current?.stop();
      recognitionRef.current = null;
      setLiveTranscript("");
      if (activity === "listening" && !awaitingCommandAfterWake) {
        setActivity("idle");
      }
      return;
    }

    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setSpeechError("Browser SpeechRecognition is unavailable here. Use text input or the Copilot key button.");
      setWakeListenerOn(false);
      return;
    }

    const rec = new Ctor();
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = "en-US";

    rec.onresult = (event) => {
      let latest = "";
      let isFinal = false;
      for (let i = event.resultIndex; i < event.results.length; i++) {
        latest += event.results[i][0]?.transcript ?? "";
        if (event.results[i].isFinal) isFinal = true;
      }
      const trimmed = latest.trim();
      setLiveTranscript(trimmed);

      const wake = matchesWakePhrase(trimmed, wakeWordName);
      if (wake.matched) {
        if (!awaitingCommandAfterWake) {
          playChime();
          setMood("attentive");
          setActivity("listening");
        }
        if (wake.rest && isFinal) {
          setLiveTranscript("");
          void sendMessage(wake.rest);
        } else {
          setAwaitingCommandAfterWake(true);
        }
      } else if (awaitingCommandAfterWake && isFinal && trimmed) {
        setLiveTranscript("");
        void sendMessage(trimmed);
      }
    };

    rec.onerror = (err) => {
      if (err.error === "not-allowed") {
        setSpeechError("Microphone permission denied.");
        setWakeListenerOn(false);
      }
    };

    rec.onend = () => {
      if (wakeListenerOn) {
        try {
          rec.start();
        } catch {
          // Ignore restart race
        }
      }
    };

    recognitionRef.current = rec;
    try {
      rec.start();
      setActivity("listening");
    } catch {
      // Already active
    }

    return () => {
      rec.onend = null;
      rec.stop();
    };
  }, [activity, awaitingCommandAfterWake, playChime, sendMessage, wakeListenerOn, wakeWordName]);

  const simulateDesktopRun = (turnId: string, steps: AutomationStep[]) => {
    if (!steps.length) return;
    setMood("focused");
    setActiveStepIdx(0);
    setCompletedSteps((prev) => ({ ...prev, [turnId]: 0 }));
    let idx = 0;
    const timer = window.setInterval(() => {
      idx += 1;
      if (idx >= steps.length) {
        window.clearInterval(timer);
        setCompletedSteps((prev) => ({ ...prev, [turnId]: steps.length }));
        setActiveStepIdx(null);
        setMood("delighted");
      } else {
        setActiveStepIdx(idx);
        setCompletedSteps((prev) => ({ ...prev, [turnId]: idx }));
      }
    }, 650);
  };

  const copyCommand = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1800);
    } catch {
      // Clipboard fallback skipped
    }
  };

  const latestTaskTurn = useMemo(
    () => [...turns].reverse().find((t) => t.role === "orion" && t.steps && t.steps.length > 0),
    [turns]
  );

  const resolvedGhUser = githubUsername.trim().replace(/[^a-zA-Z0-9-]/g, "") || "YOUR_USERNAME";

  const githubSyncCommands = `mkdir -p ~/orion-bot && cd ~/orion-bot && tar --strip-components=1 -xzf ~/Downloads/orion-bot.tar.gz && git init && git branch -M main && git add . && git commit -m "ORION Zorin OS release" && git push -u origin main`;

  const oneLineInstallCommand = `mkdir -p ~/.local/share/orion-repo && tar --strip-components=1 -xzf ~/Downloads/orion-bot.tar.gz -C ~/.local/share/orion-repo && cd ~/.local/share/orion-repo && chmod +x zorin-setup.sh && ./zorin-setup.sh`;

  const checkInstalledCommand = `ls -la ~/Applications/ORION.AppImage ~/.local/bin/orion ~/.local/share/applications/orion.desktop && ~/.local/bin/orion --panel`;

  const publicCurlCommand = `curl -fsSL https://raw.githubusercontent.com/${resolvedGhUser}/orion-bot/main/get.sh | bash -s -- ${resolvedGhUser}/orion-bot`;

  return (
    <div className="min-h-screen bg-[#0B0D12] text-zinc-100 flex flex-col">
      {/* 3-Zone Top Navigation Bar */}
      <header className="h-14 border-b border-white/[0.08] bg-[#0B0D12]/90 backdrop-blur-md sticky top-0 z-30">
        <div className="max-w-7xl mx-auto h-full px-4 sm:px-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 shrink-0">
            <div className="w-7 h-7 rounded-md bg-gradient-to-br from-red-600 to-rose-700 flex items-center justify-center shadow-[0_0_20px_rgba(220,38,38,0.35)]">
              <Sparkles className="w-4 h-4 text-white" />
            </div>
            <span className="font-semibold tracking-tight text-white text-base">ORION</span>
            <span className="hidden sm:inline text-xs text-zinc-500 font-normal">Zorin OS Edition</span>
          </div>

          <nav className="flex items-center gap-1 overflow-x-auto no-scrollbar" aria-label="Primary">
            {(
              [
                ["companion", "Live Companion"],
                ["voice", "Voice & Wake"],
                ["automation", "Screen Tasks"],
                ["zorin", "Zorin OS & GitHub"],
              ] as Array<[OrionTab, string]>
            ).map(([id, label]) => {
              const active = activeTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setActiveTab(id)}
                  className={`px-3 py-1.5 rounded-md text-xs sm:text-sm font-medium whitespace-nowrap shrink-0 transition-colors ${
                    active
                      ? "bg-white/[0.09] text-white"
                      : "text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.04]"
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </nav>

          <a
            href="/api/download-orion-bot"
            download="orion-bot.tar.gz"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-red-600 hover:bg-red-500 text-white text-xs sm:text-sm font-medium whitespace-nowrap shrink-0 transition-colors"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Download orion-bot</span>
          </a>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-5">
        {activeTab === "companion" && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
            {/* Live Character Stage */}
            <section className="lg:col-span-5 rounded-xl bg-[#13161F] border border-white/[0.08] p-6 flex flex-col justify-between">
              <div className="flex items-center justify-between">
                <div>
                  <h1 className="text-base font-semibold text-white">ORION Live Companion</h1>
                  <p className="text-xs text-zinc-400 mt-0.5">
                    Voice Pack: {currentPack.name} ({currentPack.tone})
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setAutoSpeak((v) => !v)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-white/10 bg-white/[0.04] hover:bg-white/[0.08] text-xs text-zinc-300 whitespace-nowrap shrink-0"
                >
                  {autoSpeak ? <Volume2 className="w-3.5 h-3.5 text-rose-400" /> : <VolumeX className="w-3.5 h-3.5 text-zinc-500" />}
                  <span>{autoSpeak ? "Voice On" : "Muted"}</span>
                </button>
              </div>

              <div className="py-6 flex-1 flex items-center justify-center">
                <OrionAvatar
                  activity={activity}
                  mood={mood}
                  audioLevel={audioLevel}
                  wakePhrase={`Hey ${wakeWordName}`}
                  copilotShortcut={copilotShortcut}
                />
              </div>

              <div className="space-y-3">
                {copilotNotice && (
                  <div className="text-xs text-rose-200 bg-rose-950/50 border border-rose-500/30 rounded-lg px-3 py-2 text-center">
                    {copilotNotice}
                  </div>
                )}
                {liveTranscript && (
                  <div className="text-xs text-zinc-300 bg-black/30 border border-white/10 rounded-lg px-3 py-2">
                    Hearing: &ldquo;{liveTranscript}&rdquo;
                  </div>
                )}
                {speechError && (
                  <div className="text-xs text-amber-300 bg-amber-950/40 border border-amber-500/30 rounded-lg px-3 py-2">
                    {speechError}
                  </div>
                )}

                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      if (!speechSupported) {
                        setSpeechError("Use Chrome/Edge for live mic wake word, or use the Copilot button & text prompt.");
                        return;
                      }
                      setWakeListenerOn((v) => !v);
                    }}
                    className={`flex items-center justify-center gap-1.5 py-2 px-2.5 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap ${
                      wakeListenerOn
                        ? "bg-red-600/20 border-red-500/50 text-red-200"
                        : "bg-white/[0.04] border-white/10 text-zinc-300 hover:bg-white/[0.08]"
                    }`}
                  >
                    {wakeListenerOn ? <Mic className="w-3.5 h-3.5 text-red-400" /> : <MicOff className="w-3.5 h-3.5" />}
                    <span>{wakeListenerOn ? "Wake Mic On" : "Hey ORION"}</span>
                  </button>

                  <button
                    type="button"
                    onClick={triggerCopilotWake}
                    className="flex items-center justify-center gap-1.5 py-2 px-2.5 rounded-lg text-xs font-medium bg-white/[0.04] border border-white/10 text-zinc-200 hover:bg-white/[0.08] transition-colors whitespace-nowrap"
                  >
                    <Keyboard className="w-3.5 h-3.5 text-rose-400" />
                    <span>Copilot ({copilotShortcut})</span>
                  </button>

                  <button
                    type="button"
                    onClick={stopAudio}
                    disabled={activity !== "speaking"}
                    className="flex items-center justify-center gap-1.5 py-2 px-2.5 rounded-lg text-xs font-medium bg-white/[0.04] border border-white/10 text-zinc-300 hover:bg-white/[0.08] disabled:opacity-40 transition-colors whitespace-nowrap"
                  >
                    <Square className="w-3.5 h-3.5" />
                    <span>Stop Voice</span>
                  </button>
                </div>
              </div>
            </section>

            {/* Conversational & Screen Task Pane */}
            <section className="lg:col-span-7 rounded-xl bg-[#13161F] border border-white/[0.08] flex flex-col min-h-[540px] max-h-[calc(100vh-7.5rem)]">
              <div className="px-5 py-3.5 border-b border-white/[0.08] flex items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm font-semibold text-white">Command & On-Screen Task Deck</h2>
                  <p className="text-xs text-zinc-400">
                    Talk naturally or issue multi-step Zorin OS screen automation commands.
                  </p>
                </div>
                <span className="text-[11px] font-mono text-zinc-400 bg-black/30 border border-white/[0.08] px-2 py-1 rounded">
                  hands-linux + Gemini
                </span>
              </div>

              <div className="flex-1 overflow-y-auto p-5 space-y-4">
                {turns.map((turn) => {
                  const isOrion = turn.role === "orion";
                  const doneCount = completedSteps[turn.id] ?? 0;
                  return (
                    <div
                      key={turn.id}
                      className={`flex flex-col ${isOrion ? "items-start" : "items-end"}`}
                    >
                      <div
                        className={`max-w-[90%] rounded-xl px-4 py-3 text-sm leading-relaxed ${
                          isOrion
                            ? "bg-[#1A1E2A] border border-white/[0.08] text-zinc-100"
                            : "bg-red-600/20 border border-red-500/30 text-zinc-100"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-4 mb-1">
                          <span className="text-[11px] font-medium uppercase tracking-wider text-zinc-400">
                            {isOrion ? "ORION" : "You"}
                          </span>
                          <div className="flex items-center gap-2">
                            {isOrion && (
                              <button
                                type="button"
                                onClick={() => void speakText(turn.text)}
                                className="text-[11px] text-rose-400 hover:text-rose-300 inline-flex items-center gap-1"
                              >
                                <Play className="w-3 h-3" />
                                <span>Speak</span>
                              </button>
                            )}
                            <span className="text-[11px] text-zinc-500 tabular-nums">{turn.timestamp}</span>
                          </div>
                        </div>
                        <p>{turn.text}</p>

                        {turn.steps && turn.steps.length > 0 && (
                          <div className="mt-3 pt-3 border-t border-white/[0.08] space-y-2">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-medium text-zinc-200 flex items-center gap-1.5">
                                <Monitor className="w-3.5 h-3.5 text-rose-400" />
                                {turn.taskTitle || "Zorin OS Action Sequence"} ({turn.steps.length} steps)
                              </span>
                              <button
                                type="button"
                                onClick={() => simulateDesktopRun(turn.id, turn.steps ?? [])}
                                className="text-xs px-2.5 py-1 rounded bg-red-600 hover:bg-red-500 text-white font-medium whitespace-nowrap"
                              >
                                {doneCount >= turn.steps.length ? "Replay Dry-Run" : "Run Dry-Run"}
                              </button>
                            </div>
                            <div className="space-y-1.5">
                              {turn.steps.map((step, i) => {
                                const isDone = i < doneCount;
                                const isRunning = activeStepIdx === i && !isDone;
                                return (
                                  <div
                                    key={i}
                                    className={`rounded-lg px-3 py-2 border text-xs transition-colors ${
                                      isDone
                                        ? "bg-emerald-950/25 border-emerald-500/30 text-emerald-100"
                                        : isRunning
                                          ? "bg-red-950/35 border-red-500/40 text-white"
                                          : "bg-black/25 border-white/[0.06] text-zinc-300"
                                    }`}
                                  >
                                    <div className="flex items-center justify-between gap-2">
                                      <span className="font-medium">
                                        {i + 1}. [{step.actionType}] {step.target}
                                      </span>
                                      <span className="text-[11px] text-zinc-400 tabular-nums">
                                        {isDone ? "Verified" : isRunning ? "Executing" : "Queued"}
                                      </span>
                                    </div>
                                    <p className="text-zinc-400 mt-0.5">{step.detail}</p>
                                    <code className="block mt-1 text-[11px] text-rose-300/90 break-all">
                                      {step.commandHint}
                                    </code>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
                <div ref={chatEndRef} />
              </div>

              <div className="p-4 border-t border-white/[0.08] space-y-2.5">
                {chatError && (
                  <div className="text-xs text-red-300 bg-red-950/40 border border-red-500/30 rounded-lg px-3 py-2">
                    {chatError}
                  </div>
                )}

                <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                  {SAMPLE_MULTI_STEP_PROMPTS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => void sendMessage(preset)}
                      className="text-xs px-2.5 py-1 rounded-md bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-zinc-300 whitespace-nowrap shrink-0 transition-colors"
                    >
                      {preset}
                    </button>
                  ))}
                </div>

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void sendMessage(inputText);
                  }}
                  className="flex items-center gap-2"
                >
                  <input
                    ref={inputRef}
                    type="text"
                    value={inputText}
                    onChange={(e) => setInputText(e.target.value)}
                    placeholder={
                      awaitingCommandAfterWake
                        ? `Listening after "${wakeWordName}" wake... type or speak command`
                        : `Command ORION (e.g. "Open Firefox, search Zorin themes, and click Download")`
                    }
                    className="flex-1 bg-black/35 border border-white/10 focus:border-red-500/60 focus:outline-none rounded-lg px-3.5 py-2.5 text-sm text-white placeholder:text-zinc-500"
                  />
                  <button
                    type="submit"
                    disabled={!inputText.trim() || activity === "thinking"}
                    className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-lg bg-red-600 hover:bg-red-500 disabled:opacity-40 text-sm font-medium text-white whitespace-nowrap shrink-0 transition-colors"
                  >
                    <Send className="w-4 h-4" />
                    <span>Send</span>
                  </button>
                </form>
              </div>
            </section>
          </div>
        )}

        {activeTab === "voice" && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <section className="lg:col-span-7 rounded-xl bg-[#13161F] border border-white/[0.08] p-6 space-y-5">
              <div>
                <h2 className="text-base font-semibold text-white">Voice Packs & Custom Talking Style</h2>
                <p className="text-xs text-zinc-400 mt-1">
                  Powered by Gemini 3.8 Flash TTS Voice Design. Default pack is ORION Velvet (Seductive Female).
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {VOICE_PACKS.map((pack) => {
                  const selected = voicePack === pack.id;
                  return (
                    <button
                      key={pack.id}
                      type="button"
                      onClick={() => {
                        setVoicePack(pack.id);
                        setCustomStylePrompt(pack.defaultStyle);
                      }}
                      className={`text-left rounded-xl p-4 border transition-colors ${
                        selected
                          ? "bg-red-600/15 border-red-500/50"
                          : "bg-black/25 border-white/[0.08] hover:border-white/20"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-semibold text-white">{pack.name}</span>
                        <span className="text-[11px] font-mono text-rose-300">{pack.voiceName}</span>
                      </div>
                      <p className="text-xs font-medium text-rose-400 mt-0.5">{pack.tone}</p>
                      <p className="text-xs text-zinc-400 mt-2 leading-relaxed">{pack.description}</p>
                    </button>
                  );
                })}
              </div>

              <div className="space-y-3 pt-2">
                <div>
                  <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                    Vocal Delivery & Seductive Voice Prompt
                  </label>
                  <textarea
                    rows={2}
                    value={customStylePrompt}
                    onChange={(e) => setCustomStylePrompt(e.target.value)}
                    className="w-full bg-black/35 border border-white/10 focus:border-red-500/60 focus:outline-none rounded-lg px-3 py-2 text-xs text-zinc-100"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                    Custom Talking & Personality Instructions
                  </label>
                  <textarea
                    rows={2}
                    value={customTalkInstructions}
                    onChange={(e) => setCustomTalkInstructions(e.target.value)}
                    className="w-full bg-black/35 border border-white/10 focus:border-red-500/60 focus:outline-none rounded-lg px-3 py-2 text-xs text-zinc-100"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <button
                    type="button"
                    onClick={() =>
                      void speakText(
                        `Good evening. I am ORION, right on your screen. Just say Hey ${wakeWordName} or tap your Copilot key whenever you want me.`
                      )
                    }
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-red-600 hover:bg-red-500 text-xs font-medium text-white transition-colors"
                  >
                    <Volume2 className="w-4 h-4" />
                    <span>Audition {currentPack.name}</span>
                  </button>
                  <button
                    type="button"
                    onClick={stopAudio}
                    disabled={activity !== "speaking"}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white/[0.05] border border-white/10 text-xs text-zinc-300 disabled:opacity-40"
                  >
                    <Square className="w-3.5 h-3.5" />
                    <span>Stop</span>
                  </button>
                </div>
                {speechError && <p className="text-xs text-amber-300">{speechError}</p>}
              </div>
            </section>

            <section className="lg:col-span-5 rounded-xl bg-[#13161F] border border-white/[0.08] p-6 space-y-5">
              <div>
                <h2 className="text-base font-semibold text-white">Hey ORION Wake Word & Copilot Key</h2>
                <p className="text-xs text-zinc-400 mt-1">
                  Hands-free Parakeet / Web Speech wake activation paired with instant dedicated Copilot button support.
                </p>
              </div>

              <div className="space-y-4">
                <div className="p-4 rounded-xl bg-black/25 border border-white/[0.08] space-y-2.5">
                  <label className="block text-xs font-medium text-zinc-300">Wake Phrase Name</label>
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-zinc-400 shrink-0">&ldquo;Hey</span>
                    <input
                      type="text"
                      value={wakeWordName}
                      onChange={(e) => setWakeWordName(e.target.value.replace(/[^a-zA-Z]/g, "").slice(0, 20) || "ORION")}
                      className="flex-1 bg-black/40 border border-white/10 rounded-md px-3 py-1.5 text-sm text-white focus:border-red-500/60 focus:outline-none"
                    />
                    <span className="text-xs text-zinc-400 shrink-0">&rdquo;</span>
                  </div>
                  <p className="text-[11px] text-zinc-500">
                    Matches <code className="text-zinc-300">voice-win/src/wake.rs</code> and{" "}
                    <code className="text-zinc-300">sidecar/wakename.mjs</code>.
                  </p>
                </div>

                <div className="p-4 rounded-xl bg-black/25 border border-white/[0.08] space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-zinc-200 flex items-center gap-1.5">
                      <Command className="w-3.5 h-3.5 text-rose-400" />
                      Dedicated PC Copilot Button
                    </span>
                    <kbd className="px-2 py-0.5 rounded bg-white/[0.06] border border-white/10 text-xs text-rose-300">
                      {copilotShortcut}
                    </kbd>
                  </div>
                  <p className="text-xs text-zinc-400 leading-relaxed">
                    On modern Windows/Linux laptops, the hardware Copilot key emits <code className="text-zinc-200">F23</code> or{" "}
                    <code className="text-zinc-200">Super+Shift+F23</code>. Both are registered globally in ORION&apos;s Rust shell and Zorin GNOME settings.
                  </p>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setRecordingShortcut((v) => !v)}
                      className={`px-3 py-1.5 rounded-md text-xs font-medium border transition-colors ${
                        recordingShortcut
                          ? "bg-red-600 border-red-500 text-white"
                          : "bg-white/[0.05] border-white/10 text-zinc-200 hover:bg-white/[0.09]"
                      }`}
                    >
                      {recordingShortcut ? "Press your Copilot key now..." : "Test / Rebind Key"}
                    </button>
                    <button
                      type="button"
                      onClick={triggerCopilotWake}
                      className="px-3 py-1.5 rounded-md text-xs font-medium bg-white/[0.05] border border-white/10 text-zinc-200 hover:bg-white/[0.09]"
                    >
                      Simulate Copilot Press
                    </button>
                  </div>
                </div>

                <div className="rounded-xl bg-black/25 border border-white/[0.08] p-4 flex items-center justify-center">
                  <OrionAvatar
                    activity={activity}
                    mood={mood}
                    audioLevel={audioLevel}
                    size="md"
                    wakePhrase={`Hey ${wakeWordName}`}
                    copilotShortcut={copilotShortcut}
                  />
                </div>
              </div>
            </section>
          </div>
        )}

        {activeTab === "automation" && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <section className="lg:col-span-5 rounded-xl bg-[#13161F] border border-white/[0.08] p-6 space-y-4">
              <div>
                <h2 className="text-base font-semibold text-white flex items-center gap-2">
                  <Layers className="w-4 h-4 text-rose-400" />
                  Zorin OS Screen Control Engine
                </h2>
                <p className="text-xs text-zinc-400 mt-1 leading-relaxed">
                  Original Jarvis shipped <code className="text-zinc-300">hands-mac</code> and <code className="text-zinc-300">hands-win</code> but omitted Linux. ORION adds <code className="text-zinc-300">hands-linux</code> so every multi-step UI command runs natively on Zorin OS.
                </p>
              </div>

              <div className="space-y-2.5 text-xs">
                {[
                  ["Window & App Focus", "wmctrl + xdotool enumerate windows, switch focus, and match frontmost app context."],
                  ["OCR Button & Text Clicks", "scrot (X11) or grim (Wayland) + tesseract TSV coordinates locate buttons by visible words via click_text."],
                  ["Form Fill & Multi-Step Act", "Up to 40 chained actions per call: click_text, click_at, fill, type, key, scroll, and wait."],
                  ["Wayland Keyboard Input", "Supports ydotool / wtype seamlessly when running Zorin OS Wayland sessions."],
                ].map(([title, desc]) => (
                  <div key={title} className="p-3.5 rounded-lg bg-black/25 border border-white/[0.07]">
                    <div className="font-medium text-zinc-200">{title}</div>
                    <p className="text-zinc-400 mt-1 leading-relaxed">{desc}</p>
                  </div>
                ))}
              </div>
            </section>

            <section className="lg:col-span-7 rounded-xl bg-[#13161F] border border-white/[0.08] p-6 space-y-4">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-semibold text-white">Multi-Step Task Inspector</h2>
                  <p className="text-xs text-zinc-400 mt-0.5">
                    Pick a composite command below or enter your own to inspect ORION&apos;s generated Linux action pipeline.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-2">
                {SAMPLE_MULTI_STEP_PROMPTS.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    onClick={() => void sendMessage(prompt)}
                    className="text-left p-3 rounded-lg bg-black/25 hover:bg-white/[0.05] border border-white/[0.08] text-xs text-zinc-200 flex items-center justify-between gap-3 transition-colors"
                  >
                    <span>{prompt}</span>
                    <span className="text-rose-400 font-medium shrink-0">Plan Steps</span>
                  </button>
                ))}
              </div>

              {latestTaskTurn && latestTaskTurn.steps ? (
                <div className="pt-2 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                      Latest Plan: {latestTaskTurn.taskTitle || latestTaskTurn.text}
                    </h3>
                    <button
                      type="button"
                      onClick={() => simulateDesktopRun(latestTaskTurn.id, latestTaskTurn.steps ?? [])}
                      className="text-xs px-3 py-1.5 rounded bg-red-600 hover:bg-red-500 text-white font-medium"
                    >
                      Simulate Sequence
                    </button>
                  </div>
                  <div className="space-y-2">
                    {latestTaskTurn.steps.map((s, idx) => {
                      const done = idx < (completedSteps[latestTaskTurn.id] ?? 0);
                      return (
                        <div
                          key={idx}
                          className={`p-3 rounded-lg border text-xs ${
                            done
                              ? "bg-emerald-950/25 border-emerald-500/30"
                              : "bg-black/30 border-white/[0.07]"
                          }`}
                        >
                          <div className="flex items-center justify-between">
                            <span className="font-semibold text-white">
                              Step {idx + 1} · {s.actionType} → {s.target}
                            </span>
                            <span className="text-[11px] text-zinc-400 tabular-nums">
                              {done ? "Complete" : "Ready"}
                            </span>
                          </div>
                          <p className="text-zinc-400 mt-1">{s.detail}</p>
                          <code className="block mt-1.5 text-[11px] text-rose-300 bg-black/40 px-2.5 py-1.5 rounded border border-white/[0.05]">
                            {s.commandHint}
                          </code>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <div className="p-8 text-center rounded-lg border border-dashed border-white/10 text-xs text-zinc-500">
                  Trigger any composite prompt above or in Live Companion to inspect its multi-step execution plan.
                </div>
              )}
            </section>
          </div>
        )}

        {activeTab === "zorin" && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <section className="lg:col-span-6 rounded-xl bg-[#13161F] border border-white/[0.08] p-6 space-y-5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-base font-semibold text-white flex items-center gap-2">
                    <FolderGit2 className="w-4 h-4 text-rose-400" />
                    Install on Zorin OS &amp; Auto-Update from GitHub
                  </h2>
                  <p className="text-xs text-zinc-400 mt-1 leading-relaxed">
                    Every push to <code className="font-mono text-zinc-200">main</code> builds a new Zorin OS release in GitHub Actions, and your Zorin OS timer automatically syncs it.
                  </p>
                </div>
                {repoStats && (
                  <div className="text-right shrink-0">
                    <div className="text-sm font-semibold text-white tabular-nums">{repoStats.fileCount} files</div>
                    <div className="text-[11px] text-zinc-400 tabular-nums">{formatBytes(repoStats.totalBytes)}</div>
                  </div>
                )}
              </div>

              <div className="p-3.5 rounded-lg bg-black/30 border border-white/[0.08] space-y-2">
                <label className="block text-xs font-medium text-zinc-300">
                  Your GitHub Username (auto-fills your 1-line command below)
                </label>
                <input
                  type="text"
                  value={githubUsername}
                  onChange={(e) => setGithubUsername(e.target.value)}
                  placeholder="YOUR_USERNAME"
                  className="w-full bg-black/45 border border-white/10 focus:border-red-500/60 focus:outline-none rounded-md px-3 py-1.5 text-xs font-mono text-white placeholder:text-zinc-600"
                />
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-zinc-300 flex items-center gap-1.5">
                    <Terminal className="w-3.5 h-3.5 text-rose-400" />
                    1. Push the Fixed Bundle to Your Repo
                  </span>
                  <button
                    type="button"
                    onClick={() => void copyCommand("gh", githubSyncCommands)}
                    className="inline-flex items-center gap-1 text-xs text-zinc-400 hover:text-white"
                  >
                    {copiedId === "gh" ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copiedId === "gh" ? "Copied" : "Copy"}</span>
                  </button>
                </div>
                <pre className="p-3 rounded-lg bg-black/45 border border-white/[0.08] text-xs text-zinc-200 overflow-x-auto leading-relaxed">
                  {githubSyncCommands}
                </pre>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-zinc-300 flex items-center gap-1.5">
                    <Terminal className="w-3.5 h-3.5 text-rose-400" />
                    2. One-Line Zorin OS Install Command
                  </span>
                  <button
                    type="button"
                    onClick={() => void copyCommand("zorin", oneLineInstallCommand)}
                    className="inline-flex items-center gap-1 text-xs text-zinc-400 hover:text-white"
                  >
                    {copiedId === "zorin" ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copiedId === "zorin" ? "Copied" : "Copy"}</span>
                  </button>
                </div>
                <pre className="p-3 rounded-lg bg-black/45 border border-white/[0.08] text-xs text-zinc-200 overflow-x-auto leading-relaxed">
                  {oneLineInstallCommand}
                </pre>
                <div className="flex items-center justify-between gap-2 pt-1">
                  <span className="text-[11px] text-zinc-400">Or from a public GitHub repo (after pushing to main):</span>
                  <button
                    type="button"
                    onClick={() => void copyCommand("curl", publicCurlCommand)}
                    className="inline-flex items-center gap-1 text-[11px] text-zinc-400 hover:text-white shrink-0"
                  >
                    {copiedId === "curl" ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                    <span>{copiedId === "curl" ? "Copied" : "Copy curl"}</span>
                  </button>
                </div>
                <pre className="p-2.5 rounded-lg bg-black/35 border border-white/[0.06] text-[11px] text-zinc-300 overflow-x-auto">
                  {publicCurlCommand}
                </pre>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-zinc-300 flex items-center gap-1.5">
                    <Terminal className="w-3.5 h-3.5 text-rose-400" />
                    3. Check If Installed &amp; Show Window Now
                  </span>
                  <button
                    type="button"
                    onClick={() => void copyCommand("sync", checkInstalledCommand)}
                    className="inline-flex items-center gap-1 text-xs text-zinc-400 hover:text-white"
                  >
                    {copiedId === "sync" ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copiedId === "sync" ? "Copied" : "Copy"}</span>
                  </button>
                </div>
                <pre className="p-3 rounded-lg bg-black/45 border border-white/[0.08] text-xs text-zinc-200 overflow-x-auto">
                  {checkInstalledCommand}
                </pre>
              </div>

              <div className="pt-1">
                <a
                  href="/api/download-orion-bot"
                  download="orion-bot.tar.gz"
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-red-600 hover:bg-red-500 text-sm font-medium text-white transition-colors"
                >
                  <Download className="w-4 h-4" />
                  <span>Download Updated orion-bot.tar.gz</span>
                </a>
              </div>
            </section>

            <section className="lg:col-span-6 rounded-xl bg-[#13161F] border border-white/[0.08] p-6 space-y-5">
              <div>
                <h2 className="text-base font-semibold text-white">Zorin OS Compatibility Fixes Included</h2>
                <p className="text-xs text-zinc-400 mt-1">
                  Every Linux/Zorin OS blocker from the upstream Jarvis repository has been resolved in <code className="font-mono text-zinc-300">orion-bot</code>.
                </p>
              </div>

              <div className="space-y-2.5">
                {ZORIN_FIXES.map((item) => (
                  <div key={item.title} className="p-3.5 rounded-lg bg-black/25 border border-white/[0.07]">
                    <div className="text-xs font-semibold text-white">{item.title}</div>
                    <p className="text-xs text-zinc-400 mt-1 leading-relaxed">{item.detail}</p>
                  </div>
                ))}
              </div>

              {repoStats && repoStats.keyFiles.length > 0 && (
                <div>
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400 mb-2">
                    Verified Key Files in Bundle
                  </h3>
                  <div className="max-h-48 overflow-y-auto rounded-lg bg-black/35 border border-white/[0.08] divide-y divide-white/[0.05]">
                    {repoStats.keyFiles.map((file) => (
                      <div key={file.path} className="px-3 py-1.5 flex items-center justify-between gap-2 text-[11px]">
                        <code className="text-zinc-300 truncate">{file.path}</code>
                        <span className="text-zinc-500 tabular-nums shrink-0">{formatBytes(file.bytes)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </section>
          </div>
        )}
      </main>
    </div>
  );
}
