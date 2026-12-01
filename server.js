// server.js - Multi-Tenant Pure Baileys WhatsApp Server with Multi-Language AI Brain
import dotenv from 'dotenv';
import {
  INTENT_TYPES,
  extractWorkingMemory,
  classifyIntent,
  needsTools,
  buildCognitivePrompt,
  executeMultiModelCall,
  executeCognitiveTurn,
  validateResponse,
  getIntelligentFallback
} from './conversation-engine.js';
import makeWASocket, {
  DisconnectReason,
  fetchLatestBaileysVersion,
  fetchLatestWaWebVersion,
  Browsers,
  delay
} from '@whiskeysockets/baileys';
import {
  useSupabaseAuthState,
  hasSupabaseAuthCreds,
  clearSupabaseAuthState
} from './supabase-auth-state.js';
import pino from 'pino';
import { createClient } from '@supabase/supabase-js';
import fs from 'fs';
import path from 'path';
import QRCode from 'qrcode';
import express from 'express';
import cors from 'cors';

dotenv.config();

process.on('uncaughtException', (err) => {
  console.error('UNCAUGHT EXCEPTION:', err);
});
process.on('unhandledRejection', (reason, promise) => {
  console.error('UNHANDLED REJECTION:', reason);
});

const IS_CLOUD = !!(process.env.RAILWAY_ENVIRONMENT || process.env.RENDER || process.env.FLY_APP_NAME || process.env.IS_CLOUD);
console.log(`🏗️ Running in ${IS_CLOUD ? 'CLOUD' : 'LOCAL'} mode with Pure Baileys WebSocket`);

const API_PORT = process.env.PORT || 3001;
const DEFAULT_AUTH_DIR = path.resolve('./.baileys_auth');
let SESSION_DIR = DEFAULT_AUTH_DIR;

if (IS_CLOUD && fs.existsSync('/data')) {
  SESSION_DIR = '/data/.baileys_auth';
  const targetCreds = path.join(SESSION_DIR, `session-${DEFAULT_USER_ID}`, 'creds.json');
  if (!fs.existsSync(targetCreds) && fs.existsSync(DEFAULT_AUTH_DIR)) {
    try {
      fs.cpSync(DEFAULT_AUTH_DIR, SESSION_DIR, { recursive: true });
      console.log('📦 Seeded persistent volume /data/.baileys_auth from repository credentials.');
    } catch (e) {
      console.warn('Could not seed /data:', e.message);
    }
  }
}

if (!fs.existsSync(SESSION_DIR)) {
  fs.mkdirSync(SESSION_DIR, { recursive: true });
}

// Supabase Setup
const SUPABASE_URL = process.env.SUPABASE_URL || 'https://mvuvelhinkrplfpnroth.supabase.co';
const VALID_JWT_SERVICE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im12dXZlbGhpbmtycGxmcG5yb3RoIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc5NTcxMjEwMiwiZXhwIjoyMTExMjg4MTAyfQ.cQptTpuIcAIti6OrDMSpERbcH31OlmsYJfZ3HG3xO3Q';
const SUPABASE_SERVICE_ROLE_KEY = (process.env.SUPABASE_SERVICE_ROLE_KEY && process.env.SUPABASE_SERVICE_ROLE_KEY.startsWith('eyJ')) ? process.env.SUPABASE_SERVICE_ROLE_KEY : VALID_JWT_SERVICE_KEY;
const DEFAULT_USER_ID = process.env.DEFAULT_USER_ID || '73573af4-8770-4571-a442-61eabfd21f15';

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

const app = express();
app.use(cors());
app.use(express.json());

// Multi-tenant sessions map: userId -> { sock, state, saveCreds }
const userSessions = new Map();

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, uptime: process.uptime(), activeSessions: userSessions.size, ts: new Date().toISOString() });
});

app.post('/api/voice-token', async (req, res) => {
  try {
    const authHeader = req.headers.authorization || '';
    const jwt = authHeader.replace(/^Bearer\s+/i, '').trim();
    if (!jwt) return res.status(401).json({ error: 'Unauthorized' });

    const { data: userData, error: userErr } = await supabase.auth.getUser(jwt);
    if (userErr || !userData?.user) return res.status(401).json({ error: 'Unauthorized' });

    let geminiKey = process.env.GEMINI_API_KEY || '';
    if (!geminiKey) {
      const { data: pref } = await supabase
        .from('preferences')
        .select('value')
        .eq('user_id', userData.user.id)
        .eq('key', 'ai_providers_config')
        .maybeSingle();
      const userKey = pref?.value?.providers?.gemini?.apiKey;
      if (typeof userKey === 'string' && userKey.trim().length > 0) {
        geminiKey = userKey.trim();
      }
    }

    if (!geminiKey) {
      return res.status(400).json({ error: 'GEMINI_API_KEY not configured on server' });
    }

    const expireTime = new Date(Date.now() + 30 * 60 * 1000).toISOString();
    const newSessionExpireTime = new Date(Date.now() + 2 * 60 * 1000).toISOString();
    const tokenResp = await fetch(
      `https://generativelanguage.googleapis.com/v1alpha/auth_tokens?key=${encodeURIComponent(geminiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ uses: 1, expireTime, newSessionExpireTime })
      }
    );
    const tokenJson = await tokenResp.json();
    if (!tokenResp.ok || !tokenJson?.name) {
      return res.status(502).json({ error: tokenJson?.error?.message || 'Failed to mint ephemeral token' });
    }

    res.json({
      token: tokenJson.name,
      model: 'models/gemini-2.5-flash-native-audio-preview-12-2025',
      expiresAt: expireTime
    });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Voice token error' });
  }
});

app.get('/api/whatsapp-status', async (req, res) => {
  const userId = req.query.userId || DEFAULT_USER_ID;
  let session = userSessions.get(userId);
  if (!session && req.query.init === '1') {
    session = await initBaileysClient(userId).catch(() => null);
  }
  if (!session) {
    return res.json({ linked: false, authenticating: false, pendingQr: null, pairingCode: null });
  }
  res.json({
    linked: session.state.ready,
    authenticating: session.state.authenticating || false,
    pendingQr: session.state.pendingQr,
    pairingCode: session.state.pairingCode,
    phone: session.state.phone
  });
});

app.post('/api/request-pairing-code', async (req, res) => {
  const { userId, phoneNumber } = req.body;
  const uid = userId || DEFAULT_USER_ID;
  if (!phoneNumber) {
    return res.status(400).json({ ok: false, error: 'Phone number is required' });
  }
  let cleanPhone = phoneNumber.replace(/\D/g, '');
  if (cleanPhone.startsWith('0') && cleanPhone.length >= 9 && cleanPhone.length <= 10) {
    cleanPhone = '254' + cleanPhone.slice(1);
  }
  console.log(`📱 Requesting Baileys pairing code for user ${uid}, phone: ${cleanPhone}`);

  try {
    const existing = userSessions.get(uid);
    if (existing?.sock) {
      try { existing.sock.end(undefined); } catch {}
      userSessions.delete(uid);
    }
    const userAuthDir = path.join(SESSION_DIR, `session-${uid}`);
    if (fs.existsSync(userAuthDir)) {
      fs.rmSync(userAuthDir, { recursive: true, force: true });
    }
    await clearSupabaseAuthState(supabase, uid);

    const session = await initBaileysClient(uid);
    await delay(3000);
    const code = await session.sock.requestPairingCode(cleanPhone);
    session.state.pairingCode = code;
    console.log(`✅ Baileys pairing code generated for ${cleanPhone}: ${code}`);

    res.json({ ok: true, pairingCode: code });
  } catch (err) {
    console.error('Pairing code generation error:', err);
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.post('/api/reset-session', async (req, res) => {
  const { userId } = req.body;
  const uid = userId || DEFAULT_USER_ID;
  const existing = userSessions.get(uid);
  if (existing?.sock) {
    try { existing.sock.end(undefined); } catch {}
    userSessions.delete(uid);
  }
  const userAuthDir = path.join(SESSION_DIR, `session-${uid}`);
  if (fs.existsSync(userAuthDir)) {
    fs.rmSync(userAuthDir, { recursive: true, force: true });
  }
  await clearSupabaseAuthState(supabase, uid);
  res.json({ ok: true, message: 'Session reset successfully' });
});

app.post('/api/send-message', async (req, res) => {
  const { userId, conversationId, message } = req.body;
  const uid = userId || DEFAULT_USER_ID;
  if (!conversationId || !message) {
    return res.status(400).json({ ok: false, error: 'conversationId and message are required' });
  }
  const session = userSessions.get(uid);
  if (!session || !session.state.ready) {
    return res.status(400).json({ ok: false, error: 'WhatsApp is not connected for your account.' });
  }
  try {
    const { data: convo } = await supabase.from('conversations').select('*').eq('id', conversationId).maybeSingle();
    if (!convo) return res.status(404).json({ ok: false, error: 'Conversation not found' });

    const phoneMatch = convo.title?.match(/\+(\d+)/) || convo.title?.match(/WhatsApp:\s*(\d+)/);
    const targetPhone = phoneMatch ? phoneMatch[1] : null;
    if (!targetPhone) return res.status(400).json({ ok: false, error: 'Could not extract WhatsApp phone from conversation title' });

    const jid = `${targetPhone}@s.whatsapp.net`;
    await session.sock.sendMessage(jid, { text: message });
    await supabase.from('chat_messages').insert({
      user_id: uid,
      conversation_id: conversationId,
      role: 'assistant',
      content: message,
      channel: 'whatsapp',
      metadata: { whatsapp_phone: targetPhone, whatsapp_jid: jid }
    });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

async function initBaileysClient(userId) {
  if (userSessions.has(userId)) return userSessions.get(userId);

  const { state: authState, saveCreds } = await useSupabaseAuthState(supabase, userId);
  let version;
  try {
    const waWeb = await fetchLatestWaWebVersion({});
    version = waWeb.version;
  } catch {
    const fallback = await fetchLatestBaileysVersion();
    version = fallback.version;
  }

  const state = { ready: false, authenticating: false, phone: null, name: null, pendingQr: null, pairingCode: null };

  const sock = makeWASocket({
    version,
    auth: authState,
    logger: pino({ level: 'silent' }),
    printQRInTerminal: false,
    browser: Browsers.ubuntu('Chrome')
  });

  const sessionObj = { sock, state, saveCreds };
  userSessions.set(userId, sessionObj);

  sock.ev.on('creds.update', saveCreds);

  sock.ev.on('connection.update', async (update) => {
    const { connection, lastDisconnect, qr } = update;
    if (qr) {
      try { state.pendingQr = await QRCode.toDataURL(qr); } catch {}
    }
    if (connection === 'open') {
      const myJid = sock.user?.id || '';
      const myPhone = myJid.split(':')[0] || myJid.split('@')[0];
      console.log(`✅ Baileys WhatsApp READY for user ${userId} | Phone: ${myPhone}`);
      state.ready = true;
      state.authenticating = false;
      state.phone = myPhone;
      state.pendingQr = null;
      state.pairingCode = null;

      try {
        const { data: profile } = await supabase.from('profiles').select('display_name').eq('id', userId).maybeSingle();
        const name = profile?.display_name || 'Business Owner';
        const { data: existing } = await supabase.from('whatsapp_connections').select('*').eq('user_id', userId).eq('status', 'active').maybeSingle();
        if (!existing) {
          await supabase.from('whatsapp_connections').insert({
            user_id: userId,
            whatsapp_phone: myPhone,
            whatsapp_name: name,
            status: 'active'
          });
        }
      } catch (e) {
        console.error('Error syncing connection:', e);
      }
    } else if (connection === 'close') {
      const statusCode = lastDisconnect?.error?.output?.statusCode;
      const shouldReconnect = statusCode !== DisconnectReason.loggedOut;
      const isRestartRequired = statusCode === DisconnectReason.restartRequired || statusCode === 515;
      console.log(`⚠️ Baileys connection closed. Status: ${statusCode}. Reconnecting: ${shouldReconnect}`);
      state.ready = false;
      state.authenticating = isRestartRequired;
      state.pendingQr = null;
      userSessions.delete(userId);
      if (shouldReconnect) {
        setTimeout(() => initBaileysClient(userId), isRestartRequired ? 500 : 5000);
      } else {
        await clearSupabaseAuthState(supabase, userId);
      }
    }
  });

  const processedMsgIds = new Set();
  const pendingReplyBuffers = new Map();
  const FAST_DEBOUNCE_MS = Number(process.env.WA_FAST_DEBOUNCE_MS || 800);
  const FRAGMENT_DEBOUNCE_MS = Number(process.env.WA_FRAGMENT_DEBOUNCE_MS || 1500);

  // 60s in-memory TTL cache per user for low-latency repeated lookups
  const userContextCache = new Map();
  const CACHE_TTL_MS = 60_000;

  async function getCachedUserContext() {
    const cached = userContextCache.get(userId);
    if (cached && Date.now() - cached.ts < CACHE_TTL_MS) {
      return cached;
    }
    const [{ data: profile }, { data: kbPref }, { data: globalPref }, { data: activeTasks }] = await Promise.all([
      supabase.from('profiles').select('display_name').eq('id', userId).maybeSingle(),
      supabase.from('preferences').select('value').eq('user_id', userId).eq('key', 'business_knowledge_base').maybeSingle(),
      supabase.from('preferences').select('value').eq('user_id', userId).eq('key', 'wa_global_auto_reply_disabled').maybeSingle(),
      supabase.from('tasks').select('title, priority, status').eq('user_id', userId).neq('status', 'completed').order('created_at', { ascending: false }).limit(5)
    ]);
    const entry = {
      ts: Date.now(),
      ownerName: profile?.display_name || 'Francisco',
      kb: kbPref?.value || null,
      globalDisabled: Boolean(globalPref && (globalPref.value === true || globalPref.value?.disabled === true)),
      activeTasks: activeTasks || []
    };
    userContextCache.set(userId, entry);
    return entry;
  }

  async function processBatchedReply({ fromJid, fromPhone, contactName, conversationId, bufferedMessages, enqueuedAt }) {
    const startTs = Date.now();
    try {
      const combinedBody = bufferedMessages.map((m) => m.trim()).filter(Boolean).join('\n');
      if (!combinedBody) return;

      // Fire typing indicator without blocking DB fetch
      sock.sendPresenceUpdate('composing', fromJid).catch(() => {});

      const dbStart = Date.now();
      // Parallelize user context (cached 60s) + most recent 20 messages (DESC + reverse!)
      const [userCtx, { data: recentHistoryDesc }] = await Promise.all([
        getCachedUserContext(),
        supabase
          .from('chat_messages')
          .select('role, content')
          .eq('conversation_id', conversationId)
          .order('created_at', { ascending: false })
          .limit(20)
      ]);
      const dbMs = Date.now() - dbStart;

      const ownerName = userCtx.ownerName;
      const kb = userCtx.kb;
      const formattedMessages = (recentHistoryDesc ?? [])
        .reverse()
        .map((h) => ({ role: h.role === 'assistant' ? 'assistant' : 'user', content: h.content }));
      const detectedLanguage = detectLanguage(combinedBody);

      const assistantMsgCount = formattedMessages.filter((h) => h.role === 'assistant').length;
      const isFirstAssistantReply = assistantMsgCount === 0;

      // Stage 1 & 2: Working Memory, Intent & Smart Tool Routing
      const workingMemory = extractWorkingMemory(formattedMessages, combinedBody);
      const intentData = classifyIntent(combinedBody, workingMemory, formattedMessages);
      const useTools = needsTools(combinedBody, workingMemory, intentData);

      const businessKnowledge = kb
        ? `\n=== BUSINESS KNOWLEDGE BASE ===\nCompany: ${kb.companyName || ownerName}\nTone: ${kb.persona || 'Friendly & Professional'}\nServices: ${kb.description || ''}\nFAQs & Pricing:\n${kb.faqs || ''}\n=================================\n`
        : '';

      const longTermMemory = userCtx.activeTasks.length > 0
        ? `\nACTIVE TASKS FOR ${ownerName.toUpperCase()}:\n${userCtx.activeTasks.map((t) => `- [${t.priority}] ${t.title} (${t.status})`).join('\n')}\n`
        : '';

      // Stage 3: Build Cognitive System Prompt
      const cognitiveSystemPrompt = buildCognitivePrompt({
        detectedLanguage,
        isFirstAssistantReply,
        contactName: contactName || fromPhone,
        workingMemory,
        intentData,
        businessKnowledge,
        longTermMemory,
        ownerName,
        toolsEnabled: useTools
      });

      // Strip trailing buffered user messages already saved in Supabase so they are sent once cleanly
      let cutIndex = formattedMessages.length;
      let remainingToStrip = bufferedMessages.length;
      while (cutIndex > 0 && remainingToStrip > 0 && formattedMessages[cutIndex - 1].role === 'user') {
        cutIndex--;
        remainingToStrip--;
      }
      const historyWithoutCurrent = formattedMessages.slice(0, cutIndex);
      const messagesForAI = [...historyWithoutCurrent.slice(-12), { role: 'user', content: combinedBody }];

      // Stage 4: Fast Direct Path OR Tool-Calling Think-Search-Verify Loop
      const aiStart = Date.now();
      const groqKey = process.env.GROQ_API_KEY;
      const executionResult = await executeCognitiveTurn({
        systemPrompt: cognitiveSystemPrompt,
        messages: messagesForAI,
        groqKey,
        supabase,
        userId,
        useTools
      });
      const aiMs = Date.now() - aiStart;

      let candidateReply = executionResult?.text || null;

      // Stage 5: Response Quality Critic & Safety Validator
      const recentAssistantMessages = formattedMessages
        .filter((m) => m.role === 'assistant')
        .slice(-3)
        .map((m) => m.content);

      const validation = validateResponse(candidateReply, intentData, workingMemory, recentAssistantMessages);
      let finalReply;

      if (validation.valid) {
        finalReply = validation.text;
      } else {
        console.warn(`⚠️ Candidate response rejected: ${validation.reason}. Generating targeted correction...`);
        const correctionPrompt = `${cognitiveSystemPrompt}\n\nCORRECTION REQUIRED: Your previous attempt was rejected because: "${validation.reason}". Provide a natural, direct, context-aware 1-3 sentence response without any canned phrases.`;
        const correctedResult = await executeMultiModelCall(
          [{ role: 'system', content: correctionPrompt }, ...messagesForAI],
          groqKey,
          ['openai/gpt-oss-120b', 'qwen/qwen3.8-27b']
        );
        finalReply = correctedResult?.text || getIntelligentFallback(intentData, workingMemory, isFirstAssistantReply, ownerName);
      }

      // Send WhatsApp reply IMMEDIATELY without artificial delay
      await sock.sendPresenceUpdate('paused', fromJid).catch(() => {});
      await sock.sendMessage(fromJid, { text: finalReply });

      const totalMs = Date.now() - enqueuedAt;
      const procMs = Date.now() - startTs;
      console.log(`📨 [User ${userId}] Replied to ${fromPhone} | total=${totalMs}ms (proc=${procMs}ms, db=${dbMs}ms, ai=${aiMs}ms, model=${executionResult?.modelUsed || 'fallback'}, tools=[${(executionResult?.toolsUsed || []).join(',')}]) | "${finalReply}"`);

      // Persist assistant reply & update conversation timestamp asynchronously
      Promise.all([
        supabase.from('chat_messages').insert({
          user_id: userId, conversation_id: conversationId, role: 'assistant', content: finalReply, channel: 'whatsapp', metadata: { whatsapp_phone: fromPhone, whatsapp_jid: fromJid }
        }),
        supabase.from('conversations').update({ last_message_at: new Date().toISOString() }).eq('id', conversationId)
      ]).catch((e) => console.error('Post-reply DB persist error:', e.message));
    } catch (err) {
      console.error('Error processing batched reply:', err);
    }
  }

  sock.ev.on('messages.upsert', async (m) => {
    if (m.type !== 'notify') return;
    for (const msg of m.messages) {
      if (!msg.message || msg.key.fromMe) continue;
      const msgId = msg.key.id;
      if (processedMsgIds.has(msgId)) continue;
      processedMsgIds.add(msgId);
      setTimeout(() => processedMsgIds.delete(msgId), 60000);

      const fromJid = msg.key.remoteJid;
      if (
        !fromJid ||
        fromJid.endsWith('@g.us') ||
        fromJid.includes('@g.us') ||
        fromJid.endsWith('@broadcast') ||
        fromJid.includes('@broadcast') ||
        fromJid.endsWith('@newsletter') ||
        fromJid.includes('@newsletter') ||
        fromJid.includes('@temp') ||
        Boolean(msg.key?.participant) ||
        Boolean(msg.participant) ||
        Boolean(msg.broadcast) ||
        fromJid === 'status@broadcast'
      ) {
        continue;
      }

      const fromPhone = fromJid.replace('@s.whatsapp.net', '').replace('@lid', '');
      const body = msg.message?.conversation || msg.message?.extendedTextMessage?.text || '';
      if (!body.trim()) continue;

      const enqueuedAt = Date.now();
      console.log(`💬 [User ${userId}] Incoming WhatsApp from ${fromPhone}: "${body}"`);

      try {
        const contactName = msg.pushName || null;
        const title = contactName ? `WhatsApp: ${contactName} (${fromPhone})` : `WhatsApp: ${fromPhone}`;

        // Lookup/create conversation + check global auto-reply in parallel
        const [{ data: convo }, userCtx] = await Promise.all([
          supabase.from('conversations').select('id').eq('user_id', userId).eq('title', title).maybeSingle(),
          getCachedUserContext()
        ]);

        let conversationId;
        if (convo) {
          conversationId = convo.id;
        } else {
          const { data: newConvo, error: convoErr } = await supabase.from('conversations').insert({ user_id: userId, title, title_generated: true }).select('id').single();
          if (convoErr) throw convoErr;
          conversationId = newConvo.id;
        }

        // Insert incoming message + check per-conversation auto-reply in parallel
        const [, { data: autoReplyPref }] = await Promise.all([
          supabase.from('chat_messages').insert({
            user_id: userId,
            conversation_id: conversationId,
            role: 'user',
            content: body,
            channel: 'whatsapp',
            metadata: { whatsapp_phone: fromPhone, whatsapp_name: contactName, whatsapp_jid: fromJid }
          }),
          supabase.from('preferences').select('value').eq('user_id', userId).eq('key', `wa_auto_reply_disabled:${conversationId}`).maybeSingle()
        ]);

        if (userCtx.globalDisabled || (autoReplyPref && (autoReplyPref.value === true || autoReplyPref.value?.disabled === true))) {
          console.log(`🤖 Auto-reply disabled for ${conversationId}.`);
          supabase.from('conversations').update({ last_message_at: new Date().toISOString() }).eq('id', conversationId).then(() => {});
          continue;
        }

        // Adaptive debounce: short incomplete fragments wait ~1.5s, complete thoughts ~0.8s
        const bufferKey = `${userId}:${fromJid}`;
        const existingBuffer = pendingReplyBuffers.get(bufferKey);
        if (existingBuffer?.timer) {
          clearTimeout(existingBuffer.timer);
        }

        const messages = existingBuffer ? [...existingBuffer.messages, body] : [body];
        const isShortFragment = body.trim().length < 18 && !/[?!.]$/.test(body.trim());
        const debounceMs = isShortFragment ? FRAGMENT_DEBOUNCE_MS : FAST_DEBOUNCE_MS;

        const timer = setTimeout(async () => {
          const entry = pendingReplyBuffers.get(bufferKey);
          if (!entry) return;
          pendingReplyBuffers.delete(bufferKey);
          await processBatchedReply({
            fromJid,
            fromPhone,
            contactName: entry.contactName,
            conversationId: entry.conversationId,
            bufferedMessages: entry.messages,
            enqueuedAt: entry.enqueuedAt
          });
        }, debounceMs);

        pendingReplyBuffers.set(bufferKey, {
          timer,
          messages,
          contactName,
          conversationId,
          enqueuedAt: existingBuffer?.enqueuedAt || enqueuedAt
        });
      } catch (err) {
        console.error('Error handling message:', err);
      }
    }
  });

  return sessionObj;
}

// Auto-start Baileys client on boot if session credentials exist in Supabase
setTimeout(async () => {
  if (await hasSupabaseAuthCreds(supabase, DEFAULT_USER_ID)) {
    console.log(`🚀 Auto-starting Baileys client for ${DEFAULT_USER_ID} from Supabase credentials...`);
    initBaileysClient(DEFAULT_USER_ID);
  }
}, 2500);

function detectLanguage(text) {
  if (!text) return 'English';
  const lower = text.toLowerCase().trim();
  if (/[\u0600-\u06FF]/.test(text)) return 'Arabic';
  if (/[\u0400-\u04FF]/.test(text)) return 'Russian';
  if (/[\u4E00-\u9FFF]/.test(text)) return 'Chinese';
  const swahili = ['jambo', 'habari', 'asante', 'nakuja', 'sawa', 'tafadhali', 'mzuri', 'ndio', 'hapana', 'kazi', 'shilingi', 'pesa', 'nini', 'wapi', 'mambo'];
  if (swahili.some((w) => lower.includes(w))) return 'Swahili';
  const spanish = ['hola', 'gracias', 'buenos', 'por favor', 'amigo', 'cuanto', 'donde'];
  if (spanish.some((w) => lower.includes(w))) return 'Spanish';
  return 'English';
}


app.listen(API_PORT, '0.0.0.0', () => {
  console.log(`🌐 Baileys WhatsApp Server listening on http://0.0.0.0:${API_PORT}`);
});
