import { useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { Bot, Check, Copy, Download, ExternalLink, Home, Keyboard, Mic, Settings, Square, X } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import logo from "@/assets/mr-cisco-logo.png";

interface VoiceAssistantViewProps {
  standalone?: boolean;
}

/** Shared Gemini Live voice assistant view used by both /voice and standalone /live sub-app. */
export function VoiceAssistantView({ standalone = false }: VoiceAssistantViewProps) {
  const navigate = useNavigate();
  const [language, setLanguage] = useState<"English" | "Swahili">("English");
  const [status, setStatus] = useState<"idle" | "connecting" | "listening" | "speaking" | "error">("idle");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [installPrompt, setInstallPrompt] = useState<any>(null);
  const [showInstallHelp, setShowInstallHelp] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const wsRef = useRef<WebSocket | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const ctxRef = useRef<AudioContext | null>(null);
  const nextPlayTimeRef = useRef(0);

  useEffect(() => {
    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e);
    };
    window.addEventListener("beforeinstallprompt", onBeforeInstall);
    return () => {
      window.removeEventListener("beforeinstallprompt", onBeforeInstall);
      stopVoice();
    };
  }, []);

  async function handleInstall() {
    if (installPrompt) {
      await installPrompt.prompt();
      await installPrompt.userChoice;
      setInstallPrompt(null);
      setShowInstallHelp(false);
      return;
    }
    setShowInstallHelp((v) => !v);
  }

  function copyLiveUrl() {
    const url = `${window.location.origin}/live`;
    navigator.clipboard?.writeText(url).then(() => {
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2000);
    }).catch(() => {});
  }

  function stopVoice() {
    wsRef.current?.close(1000, "Stopped");
    wsRef.current = null;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    ctxRef.current?.close().catch(() => {});
    ctxRef.current = null;
    setStatus("idle");
  }

  async function startVoice() {
    setErrorMsg(null);
    setStatus("connecting");
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const jwt = sessionData.session?.access_token;
      if (!jwt) {
        setErrorMsg("Please sign in first.");
        setStatus("error");
        return;
      }

      const tokenRes = await fetch("https://executive-agent-hub-production-7f2299bc.up.railway.app/api/voice-token", {
        method: "POST",
        headers: { Authorization: `Bearer ${jwt}` },
      });
      const tokenJson = await tokenRes.json().catch(() => ({}));
      if (!tokenRes.ok || !tokenJson?.token) {
        throw new Error("Connection error. Please check your internet and try again.");
      }

      const wsUrl = `wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1alpha.GenerativeService.BidiGenerateContentConstrained?access_token=${encodeURIComponent(
        tokenJson.token
      )}`;
      const ws = new WebSocket(wsUrl);
      ws.binaryType = "arraybuffer";
      wsRef.current = ws;

      ws.onopen = () => {
        ws.send(
          JSON.stringify({
            setup: {
              model: tokenJson.model || "models/gemini-2.5-flash-native-audio-preview-12-2025",
              generationConfig: {
                responseModalities: ["AUDIO"],
                speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: "Puck" } } },
              },
              systemInstruction: {
                parts: [
                  {
                    text: `You are Mr. Cisco, Francisco's JARVIS-like executive AI assistant. Respond naturally and concisely in ${language} (English or Swahili). Always refer to Francisco in the third person. Use tools when asked to reply on WhatsApp or check emails, calendar, or tasks.`,
                  },
                ],
              },
              tools: [
                {
                  functionDeclarations: [
                    {
                      name: "send_whatsapp_message",
                      description: "Send a WhatsApp reply to a contact using Francisco's linked WhatsApp Business session.",
                      parameters: {
                        type: "OBJECT",
                        properties: {
                          recipient: { type: "STRING", description: "Contact name or phone number" },
                          message: { type: "STRING", description: "Exact WhatsApp message to send" },
                        },
                        required: ["recipient", "message"],
                      },
                    },
                    { name: "list_unread_emails", description: "Check Francisco's unread Gmail emails.", parameters: { type: "OBJECT", properties: {} } },
                    { name: "list_today_events", description: "List today's Google Calendar events.", parameters: { type: "OBJECT", properties: {} } },
                    { name: "list_tasks", description: "List Francisco's pending tasks.", parameters: { type: "OBJECT", properties: {} } },
                  ],
                },
              ],
            },
          })
        );
      };

      ws.onmessage = async (event) => {
        const raw = event.data instanceof ArrayBuffer ? new TextDecoder().decode(event.data) : String(event.data);
        const msg = JSON.parse(raw);

        if (msg.setupComplete) {
          setStatus("listening");
          await startMic(ws);
          return;
        }

        if (msg.toolCall?.functionCalls) {
          const functionResponses = [];
          for (const call of msg.toolCall.functionCalls) {
            const result = await executeWebLiveTool(call.name, call.args || {}, sessionData.session?.user?.id);
            functionResponses.push({ id: call.id, name: call.name, response: { result } });
          }
          ws.send(JSON.stringify({ toolResponse: { functionResponses } }));
          return;
        }

        const sc = msg.serverContent;
        if (sc?.interrupted) {
          nextPlayTimeRef.current = 0;
          setStatus("listening");
          return;
        }

        const parts = sc?.modelTurn?.parts || [];
        for (const p of parts) {
          const inline = p.inlineData;
          if (inline?.mimeType?.startsWith("audio/pcm") && inline?.data) {
            setStatus("speaking");
            playPcm24k(inline.data);
          }
        }
        if (sc?.turnComplete) setStatus("listening");
      };

      ws.onerror = () => {
        setErrorMsg("Live voice connection failed.");
        setStatus("error");
      };
      ws.onclose = () => {
        setStatus((prev) => (prev === "error" ? "error" : "idle"));
      };
    } catch (e: any) {
      setErrorMsg(e.message || "Unable to start voice");
      setStatus("error");
    }
  }

  async function executeWebLiveTool(name: string, args: any, userId?: string) {
    try {
      if (name === "send_whatsapp_message" && userId) {
        const recipient = String(args?.recipient || "").trim();
        const message = String(args?.message || "").trim();
        const { data: convos } = await supabase
          .from("conversations")
          .select("id, title")
          .eq("user_id", userId)
          .ilike("title", `%${recipient}%`)
          .limit(5);
        const match = (convos || []).find((c: any) => String(c.title || "").startsWith("WhatsApp:")) || convos?.[0];
        if (!match) return JSON.stringify({ error: "whatsapp_conversation_not_found", recipient });
        const r = await fetch("https://executive-agent-hub-production-7f2299bc.up.railway.app/api/send-message", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ userId, conversationId: match.id, message }),
        });
        return JSON.stringify(await r.json());
      }
      if (name === "list_unread_emails") {
        const { data } = await supabase.functions.invoke("gmail-api", { body: { action: "list_unread" } });
        return JSON.stringify(data || { emails: [] });
      }
      if (name === "list_today_events") {
        const { data } = await supabase.functions.invoke("calendar-api", { body: { action: "list_today" } });
        return JSON.stringify(data || { events: [] });
      }
      if (name === "list_tasks" && userId) {
        const { data } = await supabase.from("tasks").select("title, priority, status").eq("user_id", userId).neq("status", "completed").limit(10);
        return JSON.stringify(data || []);
      }
    } catch (e: any) {
      return JSON.stringify({ error: e?.message || "tool_error" });
    }
    return JSON.stringify({ error: "unknown_tool" });
  }

  async function startMic(ws: WebSocket) {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, sampleRate: 16000 },
    });
    streamRef.current = stream;
    const ctx = new AudioContext({ sampleRate: 16000 });
    ctxRef.current = ctx;
    const source = ctx.createMediaStreamSource(stream);
    const processor = ctx.createScriptProcessor(2048, 1, 1);

    processor.onaudioprocess = (ev) => {
      if (ws.readyState !== WebSocket.OPEN) return;
      const input = ev.inputBuffer.getChannelData(0);
      const pcm = new Int16Array(input.length);
      for (let i = 0; i < input.length; i++) {
        const s = Math.max(-1, Math.min(1, input[i]));
        pcm[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
      }
      const bytes = new Uint8Array(pcm.buffer);
      let bin = "";
      for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
      ws.send(
        JSON.stringify({
          realtimeInput: {
            mediaChunks: [{ mimeType: "audio/pcm;rate=16000", data: btoa(bin) }],
          },
        })
      );
    };

    source.connect(processor);
    processor.connect(ctx.destination);
  }

  function playPcm24k(base64: string) {
    const ctx = ctxRef.current || new AudioContext();
    ctxRef.current = ctx;
    const bin = atob(base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const pcm16 = new Int16Array(bytes.buffer);
    const floats = new Float32Array(pcm16.length);
    for (let i = 0; i < pcm16.length; i++) floats[i] = pcm16[i] / 32768;

    const buffer = ctx.createBuffer(1, floats.length, 24000);
    buffer.copyToChannel(floats, 0);
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(ctx.destination);
    const now = ctx.currentTime;
    const startAt = Math.max(now, nextPlayTimeRef.current);
    src.start(startAt);
    nextPlayTimeRef.current = startAt + buffer.duration;
  }

  const isActive = status === "connecting" || status === "listening" || status === "speaking";

  return (
    <div
      className={
        standalone
          ? "min-h-screen flex flex-col justify-between px-6 py-6 bg-gradient-to-b from-[#06050B] via-[#0B0914] to-[#0E0920] text-white"
          : "min-h-[calc(100vh-4rem)] flex flex-col justify-between px-6 py-6 bg-gradient-to-b from-[#06050B] via-[#0B0914] to-[#0E0920] text-white rounded-2xl border border-[#282342]"
      }
    >
      {/* Header matching Android Voice UI */}
      <div className="flex items-center justify-between">
        <button
          onClick={() => navigate({ to: "/" })}
          title="Open Full Dashboard"
          className="p-2 rounded-xl text-[#A78BFA] hover:bg-white/5"
        >
          <Home className="w-5 h-5" />
        </button>
        <div className="flex items-center gap-2.5">
          <img src={logo} alt="Mr. Cisco" className="w-8 h-8 rounded-full" />
          <div>
            <div className="text-lg font-bold">
              Mr. <span className="text-[#A78BFA]">Cisco</span>
            </div>
            <div className="text-[11px] text-slate-400">
              {standalone ? "Live Agent • Connected" : "AI Voice Assistant"}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          {!standalone ? (
            <button
              onClick={() => navigate({ to: "/live" })}
              title="Open Standalone Live Sub-App"
              className="px-2.5 py-1.5 rounded-xl bg-[#8B5CF6]/20 border border-[#8B5CF6]/50 text-[#A78BFA] hover:bg-[#8B5CF6]/30 text-xs font-medium flex items-center gap-1.5"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              Sub-App
            </button>
          ) : (
            <button
              onClick={handleInstall}
              title="Install Live Agent Sub-App"
              className="px-2.5 py-1.5 rounded-xl bg-[#8B5CF6]/20 border border-[#8B5CF6]/50 text-[#A78BFA] hover:bg-[#8B5CF6]/30 text-xs font-medium flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" />
              Install App
            </button>
          )}
          <button
            onClick={() => navigate({ to: "/settings" })}
            title="Settings"
            className="p-2 rounded-xl text-[#A78BFA] hover:bg-white/5"
          >
            <Settings className="w-5 h-5" />
          </button>
        </div>
      </div>

      {showInstallHelp && (
        <div className="mx-auto mt-3 w-full max-w-md rounded-xl border border-[#8B5CF6]/40 bg-[#141222] p-3.5 text-xs text-slate-300">
          <div className="flex items-center justify-between font-semibold text-white mb-1.5">
            <span>Install Cisco Live on your device</span>
            <button onClick={() => setShowInstallHelp(false)} className="text-slate-400 hover:text-white">
              <X className="w-4 h-4" />
            </button>
          </div>
          <p className="mb-1"><strong>Laptop (Chrome / Edge):</strong> Click the install icon in the address bar, or open menu <strong>⋮ / ⋯</strong> → <strong>Install page as app</strong>.</p>
          <p className="mb-2.5"><strong>Phone (Android Chrome):</strong> Tap <strong>⋮</strong> → <strong>Add to Home screen</strong> → <strong>Install</strong>.</p>
          <button
            onClick={copyLiveUrl}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#8B5CF6]/20 border border-[#8B5CF6]/50 px-2.5 py-1 text-[11px] font-medium text-[#A78BFA] hover:bg-[#8B5CF6]/30"
          >
            {copiedLink ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            {copiedLink ? "Copied /live link" : "Copy /live link"}
          </button>
        </div>
      )}

      {/* Center Glowing Orb & Waveforms */}
      <div className="flex flex-col items-center my-8">
        <div className="flex items-center gap-6">
          <div className="hidden sm:flex items-center gap-1.5 h-16">
            {[24, 42, 60, 48, 30, 18].map((h, i) => (
              <div
                key={i}
                style={{ height: `${isActive ? h : h * 0.5}px` }}
                className="w-1 rounded-full bg-gradient-to-b from-[#A78BFA] via-[#8B5CF6] to-[#3B82F6] transition-all duration-300"
              />
            ))}
          </div>

          <button
            onClick={() => (isActive ? stopVoice() : startVoice())}
            className={`w-44 h-44 rounded-full flex items-center justify-center bg-gradient-to-b from-[#1A1338] to-[#0A0716] border-2 transition-all ${
              status === "speaking"
                ? "border-emerald-400 shadow-[0_0_50px_rgba(16,185,129,0.45)] scale-105"
                : isActive
                ? "border-[#8B5CF6] shadow-[0_0_50px_rgba(139,92,246,0.55)] scale-105"
                : "border-[#8B5CF6]/70 shadow-[0_0_32px_rgba(139,92,246,0.3)]"
            }`}
          >
            <Mic className="w-14 h-14 text-white" />
          </button>

          <div className="hidden sm:flex items-center gap-1.5 h-16">
            {[18, 30, 48, 60, 42, 24].map((h, i) => (
              <div
                key={i}
                style={{ height: `${isActive ? h : h * 0.5}px` }}
                className="w-1 rounded-full bg-gradient-to-b from-[#A78BFA] via-[#8B5CF6] to-[#3B82F6] transition-all duration-300"
              />
            ))}
          </div>
        </div>

        <h2 className="text-2xl font-bold mt-6">
          {status === "listening"
            ? "Listening..."
            : status === "speaking"
            ? "Speaking..."
            : status === "connecting"
            ? "Connecting..."
            : status === "error"
            ? "Connection Issue"
            : "Tap to Speak"}
        </h2>
        <p className={`text-sm mt-1 ${errorMsg ? "text-rose-400" : "text-slate-400"}`}>
          {errorMsg || (isActive ? "Speak naturally — I'm listening" : "Start a real-time conversation")}
        </p>

        <div className="flex gap-2 mt-5">
          {(["English", "Swahili"] as const).map((lang) => (
            <button
              key={lang}
              disabled={isActive}
              onClick={() => setLanguage(lang)}
              className={`px-4 py-1.5 rounded-full text-xs font-medium border transition ${
                language === lang
                  ? "bg-[#8B5CF6] border-[#8B5CF6] text-white"
                  : "bg-[#141222] border-[#282342] text-slate-300"
              }`}
            >
              {lang}
            </button>
          ))}
        </div>
      </div>

      {/* Bottom Controls */}
      <div className="flex flex-col items-center gap-4">
        <div className="flex items-center justify-center gap-10">
          <button
            onClick={() => navigate({ to: "/assistant" })}
            title="Text Assistant"
            className="w-12 h-12 rounded-full bg-[#141222] border border-[#282342] flex items-center justify-center hover:border-[#8B5CF6]"
          >
            <Keyboard className="w-5 h-5" />
          </button>
          <button
            onClick={() => (isActive ? stopVoice() : startVoice())}
            className="w-16 h-16 rounded-full bg-[#140E2A] border-2 border-[#8B5CF6] shadow-[0_0_24px_rgba(139,92,246,0.5)] flex items-center justify-center"
          >
            {isActive ? <Square className="w-6 h-6" /> : <Mic className="w-7 h-7" />}
          </button>
          <button
            onClick={() => navigate({ to: "/assistant" })}
            title="AI Chat"
            className="w-12 h-12 rounded-full bg-[#141222] border border-[#282342] flex items-center justify-center text-[#A78BFA] hover:border-[#8B5CF6]"
          >
            <Bot className="w-5 h-5" />
          </button>
        </div>
        <div className="text-xs text-slate-500">Mr. Cisco • Always Here for You</div>
      </div>
    </div>
  );
}
