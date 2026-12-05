export type OrionTab = "companion" | "voice" | "automation" | "zorin";

export type AvatarMood = "neutral" | "delighted" | "attentive" | "playful" | "focused";

export type AvatarActivity = "idle" | "listening" | "thinking" | "speaking";

export type VoicePackId = "velvet" | "crimson" | "aria" | "nova";

export interface AutomationStep {
  actionType: "launch_app" | "focus" | "click_text" | "click_at" | "fill" | "type" | "key" | "scroll" | "wait";
  target: string;
  detail: string;
  commandHint: string;
}

export interface ChatTurn {
  id: string;
  role: "user" | "orion";
  text: string;
  timestamp: string;
  mood?: AvatarMood;
  taskTitle?: string;
  steps?: AutomationStep[];
  audioPlaying?: boolean;
}

export interface RepoStats {
  exists: boolean;
  repoName: string;
  fileCount: number;
  totalBytes: number;
  keyFiles: Array<{ path: string; bytes: number }>;
}

export interface VoicePackOption {
  id: VoicePackId;
  name: string;
  voiceName: string;
  tone: string;
  description: string;
  defaultStyle: string;
}

export const VOICE_PACKS: VoicePackOption[] = [
  {
    id: "velvet",
    name: "ORION Velvet",
    voiceName: "Aoede",
    tone: "Seductive Female",
    description: "Silky, unhurried, confident female vocal profile tuned for ORION.",
    defaultStyle: "Warm, seductive female voice with silky confidence, intimate breathy poise, and crisp studio clarity.",
  },
  {
    id: "crimson",
    name: "Crimson Whisper",
    voiceName: "Despina",
    tone: "Alluring Smooth",
    description: "Smooth, teasingly warm cadence with poised conversational rhythm.",
    defaultStyle: "Smooth, alluring female voice with subtle playful warmth and poised conversational rhythm.",
  },
  {
    id: "aria",
    name: "Aria Warm",
    voiceName: "Sulafat",
    tone: "Warm Companion",
    description: "Expressive, natural everyday female voice for longer sessions.",
    defaultStyle: "Warm, expressive, natural female companion voice with gentle attentiveness.",
  },
  {
    id: "nova",
    name: "Nova Crisp",
    voiceName: "Kore",
    tone: "Focused Executive",
    description: "Clear, composed female voice built for concise multi-step work.",
    defaultStyle: "Crisp, clear, composed female voice with decisive executive pacing.",
  },
];
