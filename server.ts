import "dotenv/config";
import express from "express";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { GoogleGenAI, Type } from "@google/genai";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ORION_REPO_DIR = path.resolve(__dirname, "orion-bot");
const PORT = Number(process.env.PORT) || 3000;

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      "User-Agent": "aistudio-build",
    },
  },
});

const ttsAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: "v1beta",
  httpOptions: {
    headers: {
      "User-Agent": "aistudio-build",
    },
  },
});

const VOICE_PACKS: Record<string, { label: string; voiceName: string; style: string }> = {
  velvet: {
    label: "ORION Velvet (Seductive Female)",
    voiceName: "Aoede",
    style:
      "Warm, seductive female voice with silky confidence, intimate breathy poise, subtle velvety cadence, and crisp studio clarity.",
  },
  crimson: {
    label: "Crimson Whisper (Smooth Female)",
    voiceName: "Despina",
    style:
      "Smooth, alluring female voice with subtle playful warmth, relaxed phrasing, and poised conversational flow.",
  },
  aria: {
    label: "Aria Warm (Natural Female)",
    voiceName: "Sulafat",
    style: "Warm, expressive, natural female companion voice with gentle attentiveness.",
  },
  nova: {
    label: "Nova Crisp (Focused Female)",
    voiceName: "Kore",
    style: "Crisp, clear, composed female voice with decisive executive pacing.",
  },
};

const KEY_ORION_FILES = [
  "zorin-setup.sh",
  "orion-update.sh",
  "ZORIN-INSTALL.md",
  "get.sh",
  ".github/workflows/zorin-auto-update.yml",
  ".github/workflows/release.yml",
  "showcase/tauri/src-tauri/hands-linux/src/main.rs",
  "showcase/tauri/src-tauri/hands-linux/Cargo.toml",
  "showcase/tauri/src-tauri/tauri.linux.conf.json",
  "showcase/tauri/src-tauri/tauri.conf.json",
  "showcase/tauri/src-tauri/src/voice.rs",
  "showcase/tauri/src-tauri/src/main.rs",
  "showcase/tauri/src-tauri/voice-win/src/wake.rs",
  "showcase/tauri/sidecar/sidekick.mjs",
  "showcase/tauri/sidecar/gemini.mjs",
  "showcase/tauri/sidecar/wakename.mjs",
  "showcase/jarvis/orion.js",
  "showcase/jarvis/assets/orion-avatar.png",
  "showcase/panel/panel.js",
];

function collectRepoStats(rootDir: string) {
  let fileCount = 0;
  let totalBytes = 0;

  function walk(dir: string) {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name === "node_modules" || entry.name === "target" || entry.name === ".git") {
        continue;
      }
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile()) {
        fileCount += 1;
        totalBytes += fs.statSync(full).size;
      }
    }
  }

  if (fs.existsSync(rootDir)) {
    walk(rootDir);
  }

  const keyFiles = KEY_ORION_FILES.filter((rel) => fs.existsSync(path.join(rootDir, rel))).map((rel) => ({
    path: rel,
    bytes: fs.statSync(path.join(rootDir, rel)).size,
  }));

  return {
    exists: fs.existsSync(rootDir),
    repoName: "orion-bot",
    fileCount,
    totalBytes,
    keyFiles,
  };
}

const orionResponseSchema = {
  type: Type.OBJECT,
  properties: {
    reply: {
      type: Type.STRING,
      description:
        "Natural spoken response in ORION's persona, concise (1 to 3 sentences) and directly addressing the user's request.",
    },
    mood: {
      type: Type.STRING,
      enum: ["neutral", "delighted", "attentive", "playful", "focused"],
      description: "Visual expression state for the live ORION avatar.",
    },
    taskTitle: {
      type: Type.STRING,
      description: "Short title if an on-screen Zorin OS automation sequence was planned, else empty string.",
    },
    steps: {
      type: Type.ARRAY,
      description:
        "Ordered multi-step screen automation actions executed by hands-linux (click_text, click_at, fill, type, key, scroll, launch_app, focus, wait). Empty array for pure conversation.",
      items: {
        type: Type.OBJECT,
        properties: {
          actionType: {
            type: Type.STRING,
            enum: ["launch_app", "focus", "click_text", "click_at", "fill", "type", "key", "scroll", "wait"],
          },
          target: {
            type: Type.STRING,
            description: "App name, button label, window title, coordinates, or shortcut key.",
          },
          detail: {
            type: Type.STRING,
            description: "Human-readable step summary and Zorin OS / hands-linux payload.",
          },
          commandHint: {
            type: Type.STRING,
            description: "Exact hands-linux or xdg/xdotool/ydotool step JSON/command preview.",
          },
        },
        required: ["actionType", "target", "detail", "commandHint"],
      },
    },
  },
  required: ["reply", "mood", "taskTitle", "steps"],
};

async function startServer() {
  const app = express();
  app.use(express.json({ limit: "2mb" }));

  app.get("/api/health", (_req, res) => {
    res.json({ ok: true, service: "orion-studio", apiKeyConfigured: Boolean(process.env.GEMINI_API_KEY) });
  });

  app.get("/api/orion/repo-stats", (_req, res) => {
    try {
      res.json(collectRepoStats(ORION_REPO_DIR));
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : "Failed to inspect orion-bot repository." });
    }
  });

  app.get("/api/download-orion-bot", (req, res) => {
    if (!fs.existsSync(ORION_REPO_DIR)) {
      res.status(404).json({ error: "orion-bot directory not found on server." });
      return;
    }

    res.setHeader("Content-Type", "application/gzip");
    res.setHeader("Content-Disposition", 'attachment; filename="orion-bot.tar.gz"');

    const tarProc = spawn(
      "tar",
      ["-czf", "-", "--exclude=node_modules", "--exclude=target", "-C", __dirname, "orion-bot"],
      { stdio: ["ignore", "pipe", "pipe"] }
    );

    let stderr = "";
    tarProc.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });

    tarProc.stdout.pipe(res);

    tarProc.on("close", (code) => {
      if (code !== 0 && !res.headersSent) {
        res.status(500).json({ error: stderr || `tar exited with code ${code}` });
      }
    });

    req.on("close", () => {
      if (!tarProc.killed) {
        tarProc.kill("SIGTERM");
      }
    });
  });

  app.post("/api/orion/chat", async (req, res) => {
    try {
      const {
        message,
        history = [],
        wakeName = "ORION",
        customTalkPrompt = "",
        voicePack = "velvet",
      } = req.body ?? {};

      if (typeof message !== "string" || !message.trim()) {
        res.status(400).json({ error: "A non-empty message is required." });
        return;
      }

      if (!process.env.GEMINI_API_KEY) {
        res.status(500).json({ error: "GEMINI_API_KEY is not configured in server secrets." });
        return;
      }

      const packInfo = VOICE_PACKS[voicePack] ?? VOICE_PACKS.velvet;
      const personaInstruction = [
        `You are ORION, the live desktop AI companion built for Zorin OS (Linux X11 & Wayland).`,
        `Your active wake phrase is "Hey ${wakeName || "ORION"}" and hardware Copilot key shortcut (F23 / Super+Shift+F23).`,
        `Voice persona active: ${packInfo.label}. Tone: warm, alluring, confident, and incisive.`,
        customTalkPrompt ? `User custom talking instructions: ${customTalkPrompt}` : "",
        `When the user asks you to perform actions on their computer or screen (clicking buttons, opening apps, filling forms, multi-step tasks, switching windows, scrolling, shortcuts), plan a concrete ordered sequence of Zorin OS 'hands-linux' actions (launch_app, focus, click_text, click_at, fill, type, key, scroll, wait) in 'steps', and explain naturally in 'reply' without robotic jargon.`,
        `When the user simply chats or asks questions, keep 'steps' empty ([]) and respond naturally in 1 to 3 evocative spoken sentences.`,
        `Never invent system status or claim an action physically ran inside this browser preview—be clear when previewing the desktop action sequence for Zorin OS.`,
      ]
        .filter(Boolean)
        .join("\n");

      const formattedHistory = Array.isArray(history)
        ? history
            .slice(-10)
            .filter((item) => item && typeof item.text === "string" && (item.role === "user" || item.role === "orion"))
            .map((item) => ({
              role: item.role === "orion" ? "model" : "user",
              parts: [{ text: item.text }],
            }))
        : [];

      const response = await ai.models.generateContent({
        model: "gemini-4-hydrogen",
        contents: [
          ...formattedHistory,
          { role: "user", parts: [{ text: message.trim() }] },
        ],
        config: {
          systemInstruction: personaInstruction,
          responseMimeType: "application/json",
          responseSchema: orionResponseSchema,
          temperature: 0.75,
        },
      });

      const raw = response.text ?? "{}";
      const parsed = JSON.parse(raw);
      res.json({
        reply: typeof parsed.reply === "string" ? parsed.reply : "I am right here. Tell me what you need.",
        mood: parsed.mood || "attentive",
        taskTitle: parsed.taskTitle || "",
        steps: Array.isArray(parsed.steps) ? parsed.steps : [],
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : "Failed to generate ORION response.";
      res.status(500).json({ error: msg });
    }
  });

  app.post("/api/orion/speak", async (req, res) => {
    try {
      const { text, voicePack = "velvet", customStyle = "" } = req.body ?? {};
      if (typeof text !== "string" || !text.trim()) {
        res.status(400).json({ error: "Text is required for speech synthesis." });
        return;
      }
      if (!process.env.GEMINI_API_KEY) {
        res.status(500).json({ error: "GEMINI_API_KEY is not configured in server secrets." });
        return;
      }

      const pack = VOICE_PACKS[voicePack] ?? VOICE_PACKS.velvet;
      const effectiveStyle = customStyle?.trim() ? `${pack.style} ${customStyle.trim()}` : pack.style;

      const response = await ttsAi.models.generateContent({
        model: "gemini-3.8-flash-tts",
        contents: [
          {
            role: "user",
            parts: [
              {
                text: text.trim().slice(0, 1200),
                speechMetadata: {
                  style: effectiveStyle,
                },
              },
            ],
          },
        ],
        config: {
          responseModalities: ["AUDIO"],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: pack.voiceName },
            },
          },
        },
      });

      const base64Audio = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
      if (!base64Audio) {
        res.status(502).json({ error: "Gemini TTS returned no audio data." });
        return;
      }

      res.json({
        audioBase64: base64Audio,
        mimeType: "audio/wav",
        voiceName: pack.voiceName,
        voicePack,
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : "Speech synthesis failed.";
      res.status(500).json({ error: msg });
    }
  });

  const isProd = process.env.NODE_ENV === "production";
  if (!isProd) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, "dist");
    app.use(express.static(distDir));
    app.get("*", (_req, res) => {
      res.sendFile(path.join(distDir, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`ORION Studio server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
