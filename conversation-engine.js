// conversation-engine.js - Cognitive AI Conversation Intelligence Engine for Mr. Cisco
// Implements Intent Classification, Working Memory, Anti-Hallucination Guardrails, Multi-Model Orchestration & Response Validation

export const INTENT_TYPES = {
  GREETING: 'greeting',
  INTRODUCTION: 'introduction',
  DIRECT_QUESTION: 'direct_question',
  ANSWER_TO_PREVIOUS: 'answer_to_previous_question',
  CASUAL_STATEMENT: 'casual_statement',
  AGREEMENT: 'agreement',
  DISAGREEMENT: 'disagreement',
  APPRECIATION: 'appreciation',
  EXCITEMENT: 'excitement',
  HUMOR: 'humor',
  SARCASM: 'sarcasm',
  TEASING: 'teasing',
  EMOTIONAL_EXPRESSION: 'emotional_expression',
  FRUSTRATION: 'frustration',
  INSULT_PROFANITY: 'insult_profanity',
  APOLOGY: 'apology',
  CLARIFICATION_REQUEST: 'clarification_request',
  SUBJECT_CHANGE: 'subject_change',
  CONVERSATION_ENDING: 'conversation_ending',
  FOLLOW_UP_QUESTION: 'follow_up_question',
  REQUEST_ASSISTANCE: 'request_for_assistance',
  AMBIGUOUS_SHORT: 'ambiguous_short'
};

// Forbidden robotic / canned phrases that must never be delivered
const FORBIDDEN_CANNED_PATTERNS = [
  /^all good!?\s*(👍|😉)?$/i,
  /^sounds good!?\s*(👍|😉)?$/i,
  /^cool!?$/i,
  /^haha got you!?\s*(👍|😉)?$/i,
  /^on it — give me a moment\.?$/i,
  /^sure thing, I'll look into it\.?$/i,
  /^got it, let me check on that for you\.?$/i,
  /^working on that now\.?$/i,
  /how can i assist you today/i,
  /as an ai language model/i,
  /how may i help you today/i
];

// Hallucinated physical activities to strictly reject
const FORBIDDEN_HALLUCINATIONS = [
  /just chilling with a video game/i,
  /playing (video games|call of duty|fifa|fortnite|gta)/i,
  /eating (lunch|dinner|breakfast|food|pizza|snack)/i,
  /just woke up/i,
  /going to bed/i,
  /i am francisco\b/i,
  /you're speaking to francisco\b/i,
  /speaking to him\b/i,
  /\b(i'm|i am) (free|available|busy|tied up|in a meeting) (today|tomorrow|this week|later|now)\b/i,
  /\b(yes,?\s+)?(i'm|i am) free\b/i,
  /\bmy schedule\b/i
];

/**
 * Stage 1: Analyze context and extract working memory
 */
export function extractWorkingMemory(history = [], currentMsg = '') {
  const memory = {
    facts: [],
    currentTopic: 'general',
    lastAssistantQuestion: null,
    pendingQuestion: false,
    userMood: 'neutral', // neutral, excited, frustrated, playful, ending, serious
    turnCount: history.length
  };

  // Analyze previous turns for established facts, questions, and topic
  let lastAsstMsg = null;
  let lastUserMsg = null;
  for (let i = history.length - 1; i >= 0; i--) {
    const m = history[i];
    if (m.role === 'assistant' && !lastAsstMsg) {
      lastAsstMsg = m.content;
      if (m.content.includes('?')) {
        memory.lastAssistantQuestion = m.content;
        memory.pendingQuestion = true;
      }
    }
    if (m.role === 'user' && !lastUserMsg) {
      lastUserMsg = m.content;
    }
    if (lastAsstMsg && lastUserMsg) break;
  }
  memory.lastUserMessage = lastUserMsg;
  memory.lastAssistantMessage = lastAsstMsg;

  // Detect topic keywords from recent conversation (last 6 messages + current)
  const recentText = [...history.slice(-6).map(m => m.content), currentMsg].join(' ').toLowerCase();

  if (/(project|database|deploy|deployment|server|error|bug|crash|failing|migration|supabase|vercel|railway)/i.test(recentText)) {
    memory.currentTopic = 'project_debugging';
  } else if (/(workout|gym|muscle|exercise|fitness|cardio|weights|training|timetable.*workout|workout.*timetable)/i.test(recentText)) {
    memory.currentTopic = 'fitness_workout';
  } else if (/(outfit|clothes|wear|wardrobe|shirt|trouser|dress|shoes|fashion)/i.test(recentText)) {
    memory.currentTopic = 'outfits_style';
  } else if (/(free|available|availability|busy|schedule|calendar|meeting|appointment|tomorrow|slot)/i.test(recentText)) {
    memory.currentTopic = 'schedule_availability';
  } else if (/(email|gmail|inbox|unread|mail|reply to)/i.test(recentText)) {
    memory.currentTopic = 'email_inbox';
  } else if (recentText.includes('engineer') || recentText.includes('internship') || recentText.includes('study') || recentText.includes('school') || recentText.includes('course')) {
    memory.currentTopic = 'academics_career';
  } else if (recentText.includes('movie') || recentText.includes('film') || recentText.includes('cinema') || recentText.includes('watch')) {
    memory.currentTopic = 'entertainment_movies';
  } else if (recentText.includes('python') || recentText.includes('backend') || recentText.includes('api') || recentText.includes('code')) {
    memory.currentTopic = 'technology_programming';
  } else if (recentText.includes('brother') || recentText.includes('sister') || recentText.includes('nairobi') || recentText.includes('electrician') || recentText.includes('family')) {
    memory.currentTopic = 'family_business';
  } else if (recentText.includes('meet') || recentText.includes('francisco') || recentText.includes('cisco') || recentText.includes('speak to him')) {
    memory.currentTopic = 'inquiring_about_francisco';
  } else if (recentText.includes('bored') || recentText.includes('nothing to do') || recentText.includes('chilling')) {
    memory.currentTopic = 'leisure_boredom';
  }

  // Detect user mood & sentiment
  const lowerMsg = currentMsg.toLowerCase().trim();
  if (/(fuck|stupid|moron|idiot|annoying|useless|shit|bullshit|trash)/i.test(lowerMsg)) {
    memory.userMood = 'frustrated_hostile';
  } else if (/(you're not understanding|you keep repeating|stop repeating|reply like a human|why this way|that's so generic)/i.test(lowerMsg)) {
    memory.userMood = 'frustrated_repetitive_ai';
  } else if (/(haha|lol|lmao|kidding|joke|rofl)/i.test(lowerMsg)) {
    memory.userMood = 'playful_humorous';
  } else if (/(yay|awesome|great news|finally|so happy|love it|amazing)/i.test(lowerMsg)) {
    memory.userMood = 'excited';
  } else if (/(bye|goodbye|goodnight|have to go|talk later|gotta run|cya|see you)/i.test(lowerMsg)) {
    memory.userMood = 'ending';
  }

  return memory;
}

/**
 * Stage 2: Context-Aware Message Intent Classifier
 */
export function classifyIntent(currentMsg, memory, history = []) {
  const text = (currentMsg || '').trim();
  const lower = text.toLowerCase();
  const lastAssistantMsg = memory?.lastAssistantQuestion || (history.filter(h => h.role === 'assistant').pop()?.content || '');
  const lastUserMsg = (history.filter(h => h.role === 'user').slice(-2, -1)[0]?.content || '').toLowerCase();

  // 1. Conversation Ending
  if (/^(bye|goodbye|good night|goodnight|have to go|gotta run|talk later|see you|catch you later|take care|cya)$/i.test(lower) ||
      /\b(have to go|gotta go now|leaving now|talk tomorrow)\b/i.test(lower)) {
    return {
      intent: INTENT_TYPES.CONVERSATION_ENDING,
      description: 'User is ending the conversation or stepping away.'
    };
  }

  // 2. Frustration / Discontent / Repetition Complaint
  if (/^(fuck off|screw you|shut up|piss off)$/i.test(lower) ||
      /\b(moron|idiot|stupid bot|dumb bot)\b/i.test(lower)) {
    return {
      intent: INTENT_TYPES.INSULT_PROFANITY,
      description: 'User is expressing sharp frustration, anger, or profanity.'
    };
  }
  if (/\b(not understanding|keep repeating|stop repeating|reply like a human|why this way|so generic|repetitive)\b/i.test(lower)) {
    return {
      intent: INTENT_TYPES.FRUSTRATION,
      description: 'User is dissatisfied with repetitive or unnatural AI responses.'
    };
  }

  // 3. Questions asking for Francisco directly or inquiring about identity
  if (/\b(speak to francisco|talk to francisco|where is francisco|call francisco|is francisco (there|around|free)|are you francisco|who is this|who am i speaking to|his assistant or cisco)\b/i.test(lower) ||
      lower === 'francisco' || lower === 'cisco' || lower === 'mr cisco?') {
    return {
      intent: INTENT_TYPES.DIRECT_QUESTION,
      subject: 'francisco_availability',
      description: 'User is asking to speak with Francisco or asking about the relationship/identity of the assistant.'
    };
  }

  // 4. Greeting
  if (/^(hey|hi|hello|yo|mambo|habari|sasa|good morning|good afternoon|good evening|sup|what's up|whats up)[\s!.]*$/i.test(lower)) {
    return {
      intent: INTENT_TYPES.GREETING,
      description: 'User is greeting or opening the conversation.'
    };
  }

  // 5. Short ambiguous messages interpreted through context
  const isShortOneTwoWords = text.split(/\s+/).length <= 2;
  if (isShortOneTwoWords) {
    if (/^(really\??|seriously\??|you sure\??|for real\??)$/i.test(lower)) {
      return {
        intent: INTENT_TYPES.CLARIFICATION_REQUEST,
        contextMeaning: `User is questioning or verifying the previous statement: "${lastAssistantMsg}"`,
        description: 'User asks for verification/clarification.'
      };
    }
    if (/^(how\??|how so\??|in what way\??)$/i.test(lower)) {
      return {
        intent: INTENT_TYPES.DIRECT_QUESTION,
        contextMeaning: `User is asking how or for an explanation regarding: "${lastAssistantMsg}"`,
        description: 'User asks for an explanation of the previous statement.'
      };
    }
    if (/^(why\??|why so\??)$/i.test(lower)) {
      return {
        intent: INTENT_TYPES.DIRECT_QUESTION,
        contextMeaning: `User is asking why regarding: "${lastAssistantMsg}"`,
        description: 'User asks why the previous statement occurred.'
      };
    }
    if (/^(what\??|pardon\??)$/i.test(lower)) {
      return {
        intent: INTENT_TYPES.CLARIFICATION_REQUEST,
        contextMeaning: `User did not understand or is surprised by: "${lastAssistantMsg}"`,
        description: 'User asks for clarification.'
      };
    }
    if (/^(cool|nice|awesome|dope|sweet|great|alright|ok|okay|sounds good)[\s!.]*$/i.test(lower)) {
      return {
        intent: INTENT_TYPES.AGREEMENT,
        contextMeaning: `User acknowledges or approves of: "${lastAssistantMsg}"`,
        description: 'User provides a brief casual acknowledgment.'
      };
    }
    if (/^(yeah|yes|yep|yup|sure|definitely|ndio)[\s!.]*$/i.test(lower)) {
      return {
        intent: INTENT_TYPES.AGREEMENT,
        contextMeaning: `User confirms or agrees with: "${lastAssistantMsg}"`,
        description: 'User agrees or confirms.'
      };
    }
    if (/^(no|nope|nah|not really|hapana)[\s!.]*$/i.test(lower)) {
      return {
        intent: INTENT_TYPES.DISAGREEMENT,
        contextMeaning: `User declines or disagrees with: "${lastAssistantMsg}"`,
        description: 'User declines or disagrees.'
      };
    }
    if (/^(never mind|nevermind|forget it|leave it)$/i.test(lower)) {
      return {
        intent: INTENT_TYPES.SUBJECT_CHANGE,
        contextMeaning: 'User drops the previous question or topic.',
        description: 'User dismisses previous topic.'
      };
    }
    if (/^(true|facts|exactly|agreed)[\s!.]*$/i.test(lower)) {
      return {
        intent: INTENT_TYPES.AGREEMENT,
        contextMeaning: `User strongly agrees with: "${lastAssistantMsg}"`,
        description: 'User affirms previous statement.'
      };
    }
    if (/^(lol|haha|lmao|hehe|hahaha)$/i.test(lower)) {
      return {
        intent: INTENT_TYPES.HUMOR,
        contextMeaning: 'User is laughing or found previous remark funny.',
        description: 'User reacts with laughter.'
      };
    }
  }

  // 6. Direct Questions
  if (text.includes('?') || /^(what|where|who|when|why|how|can you|could you|is it|do you|are you)\b/i.test(lower)) {
    return {
      intent: INTENT_TYPES.DIRECT_QUESTION,
      description: 'User is asking a direct question requiring an honest, accurate answer.'
    };
  }

  // 7. Answer to a previous question asked by assistant
  if (memory?.lastAssistantQuestion && lastAssistantMsg) {
    return {
      intent: INTENT_TYPES.ANSWER_TO_PREVIOUS,
      contextMeaning: `User is answering assistant's question: "${lastAssistantMsg}"`,
      description: 'User is providing an answer to the assistant’s question.'
    };
  }

  // 8. Default Casual Statement
  return {
    intent: INTENT_TYPES.CASUAL_STATEMENT,
    description: 'User makes a casual conversational statement or share.'
  };
}

/**
 * Stage 2B: Determine whether the current turn genuinely needs tool execution
 * (calendar, email, tasks, live web search, website browsing, or cross-chat memory).
 * Keeps routine conversational turns on the ultra-fast 200-400ms direct path.
 */
export function needsTools(currentMsg = '', workingMemory = {}, intentData = {}) {
  const lower = (currentMsg || '').toLowerCase().trim();
  const topic = workingMemory?.currentTopic || 'general';

  // Pure greetings, goodbyes, laughter, frustration, or simple acknowledgments don't need tools
  if ([
    INTENT_TYPES.GREETING,
    INTENT_TYPES.CONVERSATION_ENDING,
    INTENT_TYPES.HUMOR,
    INTENT_TYPES.FRUSTRATION,
    INTENT_TYPES.INSULT_PROFANITY,
    INTENT_TYPES.APOLOGY
  ].includes(intentData?.intent) && !/\b(free|calendar|email|inbox|search|movie|news|ecelink)\b/i.test(lower)) {
    return false;
  }

  // Schedule / availability / calendar
  if (
    topic === 'schedule_availability' ||
    /\b(free|available|availability|schedule|calendar|meeting|appointment|busy|tomorrow|today.*slot|book.*time|reschedule)\b/i.test(lower)
  ) {
    return true;
  }

  // Email / Gmail / Inbox
  if (
    topic === 'email_inbox' ||
    /\b(email|emails|gmail|inbox|unread|mail|draft.*reply|organize.*email)\b/i.test(lower)
  ) {
    return true;
  }

  // Tasks / Reminders
  if (/\b(task|tasks|to-do|todo|remind me|reminder|pending work)\b/i.test(lower)) {
    return true;
  }

  // Cross-chat memory / project lookups / "who owns" / "remember"
  if (/\b(who owns|ecelink|remember|last time|did (he|she|we|they) say|previous chat|past message|client.*chat)\b/i.test(lower)) {
    return true;
  }

  // Live internet search / URLs / current year info / movies / news / prices
  if (
    /https?:\/\/\S+/i.test(lower) ||
    /\b(search|look up|google|find the best|latest|current|trending|news|weather|price|cost of|movies? (this year|202\d|out now)|top.*movies?|release date|website|browse)\b/i.test(lower)
  ) {
    return true;
  }

  return false;
}

/**
 * Executive Agent Tools (Node.js native port for Railway WhatsApp runtime)
 */
const GMAIL_API = 'https://gmail.googleapis.com/gmail/v1/users/me';
const CAL_API = 'https://www.googleapis.com/calendar/v3/calendars/primary';

export const agentTools = [
  {
    type: 'function',
    function: {
      name: 'list_unread_emails',
      description: 'List up to 10 most recent unread Gmail emails (subject/from/snippet).',
      parameters: { type: 'object', properties: { max: { type: 'number' } }, additionalProperties: false }
    }
  },
  {
    type: 'function',
    function: {
      name: 'summarize_inbox',
      description: 'Summarize unread Gmail inbox messages.',
      parameters: { type: 'object', properties: { max: { type: 'number' } }, additionalProperties: false }
    }
  },
  {
    type: 'function',
    function: {
      name: 'list_today_events',
      description: "List today's Google Calendar events for Francisco.",
      parameters: { type: 'object', properties: {}, additionalProperties: false }
    }
  },
  {
    type: 'function',
    function: {
      name: 'list_upcoming_events',
      description: "List upcoming Google Calendar events for Francisco over the next N days (default 7).",
      parameters: { type: 'object', properties: { days: { type: 'number' } }, additionalProperties: false }
    }
  },
  {
    type: 'function',
    function: {
      name: 'find_free_time',
      description: "Check Francisco's Google Calendar for free time slots on today or a specified date (YYYY-MM-DD).",
      parameters: {
        type: 'object',
        properties: {
          date: { type: 'string', description: 'Date in YYYY-MM-DD format' },
          min_minutes: { type: 'number' }
        },
        additionalProperties: false
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'create_task',
      description: 'Create a task or reminder in the database.',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          description: { type: 'string' },
          priority: { type: 'string', enum: ['low', 'medium', 'high', 'urgent'] }
        },
        required: ['title'],
        additionalProperties: false
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'list_tasks',
      description: "List Francisco's tasks.",
      parameters: {
        type: 'object',
        properties: { status: { type: 'string', enum: ['pending', 'in_progress', 'completed', 'all'] } },
        additionalProperties: false
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'search_customer_chats',
      description: 'Search past chat history across WhatsApp, Telegram, Instagram, and Web by project name, person, or keyword (e.g. ECElink, invoice).',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string' },
          channel: { type: 'string', enum: ['whatsapp', 'telegram', 'instagram', 'all'] }
        },
        required: ['query'],
        additionalProperties: false
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'web_search',
      description: 'Search the live internet for current events, movies, companies, people, news, or verified real-time facts.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string' },
          num_results: { type: 'number' }
        },
        required: ['query'],
        additionalProperties: false
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'browse_website',
      description: 'Visit a specific URL and extract its readable content.',
      parameters: {
        type: 'object',
        properties: { url: { type: 'string' } },
        required: ['url'],
        additionalProperties: false
      }
    }
  }
];

function decodeBase64Url(s) {
  try {
    return Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
  } catch { return ''; }
}
function gmailHeader(headers, name) {
  return (headers || []).find((x) => x.name?.toLowerCase() === name.toLowerCase())?.value ?? '';
}
function extractEmailBody(payload) {
  if (!payload) return '';
  if (payload.body?.data) return decodeBase64Url(payload.body.data);
  const parts = payload.parts || [];
  const plain = parts.find((p) => p.mimeType === 'text/plain');
  if (plain?.body?.data) return decodeBase64Url(plain.body.data);
  const html = parts.find((p) => p.mimeType === 'text/html');
  if (html?.body?.data) return decodeBase64Url(html.body.data).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  for (const p of parts) { const v = extractEmailBody(p); if (v) return v; }
  return '';
}

async function getValidGoogleToken(supabase, userId) {
  if (!supabase || !userId) return { error: 'not_connected' };
  const { data: row } = await supabase.from('google_connections').select('*').eq('user_id', userId).eq('status', 'active').maybeSingle();
  if (!row) return { error: 'not_connected' };
  const expiresAt = new Date(row.expiry).getTime();
  if (expiresAt - 60_000 > Date.now()) return { token: row.access_token };
  if (!row.refresh_token) return { error: 'not_connected' };
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  if (!clientId || !clientSecret) return { token: row.access_token };
  try {
    const r = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, refresh_token: row.refresh_token, grant_type: 'refresh_token' }),
      signal: AbortSignal.timeout(8000)
    });
    if (!r.ok) return { error: 'refresh_failed' };
    const tok = await r.json();
    const newExpiry = new Date(Date.now() + (tok.expires_in ?? 3600) * 1000).toISOString();
    await supabase.from('google_connections').update({ access_token: tok.access_token, expiry: newExpiry, updated_at: new Date().toISOString() }).eq('id', row.id);
    return { token: tok.access_token };
  } catch { return { error: 'refresh_error' }; }
}

async function performWebSearch(query, maxResults = 5) {
  const results = [];
  const limit = Math.min(Math.max(Number(maxResults) || 5, 1), 8);

  if (process.env.BRAVE_SEARCH_API_KEY) {
    try {
      const bResp = await fetch(`https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}&count=${limit}`, {
        headers: { 'X-Subscription-Token': process.env.BRAVE_SEARCH_API_KEY, Accept: 'application/json' },
        signal: AbortSignal.timeout(6000)
      });
      if (bResp.ok) {
        const bd = await bResp.json();
        for (const item of (bd.web?.results || []).slice(0, limit)) {
          results.push({ title: item.title, url: item.url, snippet: item.description, source: item.profile?.name || 'Web' });
        }
        if (results.length > 0) return results;
      }
    } catch {}
  }

  // Parallel Google News RSS + Wikipedia
  await Promise.all([
    (async () => {
      try {
        const nResp = await fetch(`https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=en-US&gl=US&ceid=US:en`, {
          headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
          signal: AbortSignal.timeout(6000)
        });
        if (nResp.ok) {
          const text = await nResp.text();
          const items = text.match(/<item>[\s\S]*?<\/item>/g) || [];
          for (const item of items.slice(0, limit)) {
            const titleM = item.match(/<title>([\s\S]*?)<\/title>/);
            const linkM = item.match(/<link>([\s\S]*?)<\/link>/);
            const pubDateM = item.match(/<pubDate>([\s\S]*?)<\/pubDate>/);
            const sourceM = item.match(/<source[^>]*>([\s\S]*?)<\/source>/);
            if (titleM) {
              results.push({
                title: titleM[1].replace(/<!\[CDATA\[|\]\]>/g, '').trim(),
                url: linkM ? linkM[1].trim() : '',
                snippet: `Source: ${sourceM ? sourceM[1].replace(/<!\[CDATA\[|\]\]>/g, '').trim() : 'News'} (${pubDateM ? pubDateM[1].trim() : 'Recent'})`,
                source: sourceM ? sourceM[1].replace(/<!\[CDATA\[|\]\]>/g, '').trim() : 'Google News'
              });
            }
          }
        }
      } catch {}
    })(),
    (async () => {
      try {
        const wResp = await fetch(`https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(query)}&utf8=&format=json`, {
          signal: AbortSignal.timeout(5000)
        });
        if (wResp.ok) {
          const wd = await wResp.json();
          for (const item of (wd.query?.search || []).slice(0, 3)) {
            results.push({
              title: item.title,
              url: `https://en.wikipedia.org/wiki/${encodeURIComponent(item.title.replace(/\s+/g, '_'))}`,
              snippet: (item.snippet || '').replace(/<[^>]+>/g, '').trim(),
              source: 'Wikipedia'
            });
          }
        }
      } catch {}
    })()
  ]);

  return results.slice(0, limit);
}

export async function executeAgentTool(name, args = {}, supabase, userId) {
  try {
    switch (name) {
      case 'list_unread_emails':
      case 'summarize_inbox': {
        const g = await getValidGoogleToken(supabase, userId);
        if ('error' in g) return { error: 'not_connected', hint: 'Google Gmail is not connected yet.' };
        const max = Math.min(Number(args.max ?? 8), 10);
        const r = await fetch(`${GMAIL_API}/messages?q=is:unread&maxResults=${max}`, {
          headers: { Authorization: `Bearer ${g.token}` }, signal: AbortSignal.timeout(8000)
        });
        if (!r.ok) return { error: 'gmail_failed', status: r.status };
        const data = await r.json();
        const ids = (data.messages ?? []).map((m) => m.id);
        if (ids.length === 0) return { unread_count: 0, summary: 'Inbox zero — no unread emails.' };
        const emails = await Promise.all(ids.map(async (id) => {
          const mr = await fetch(`${GMAIL_API}/messages/${id}?format=full`, {
            headers: { Authorization: `Bearer ${g.token}` }, signal: AbortSignal.timeout(8000)
          });
          if (!mr.ok) return null;
          const m = await mr.json();
          return {
            id,
            from: gmailHeader(m.payload?.headers, 'From'),
            subject: gmailHeader(m.payload?.headers, 'Subject'),
            snippet: m.snippet || extractEmailBody(m.payload).slice(0, 300)
          };
        }));
        return { unread_count: ids.length, emails: emails.filter(Boolean) };
      }

      case 'list_today_events':
      case 'list_upcoming_events': {
        const g = await getValidGoogleToken(supabase, userId);
        if ('error' in g) return { error: 'not_connected', hint: 'Google Calendar is not connected yet.' };
        const days = name === 'list_today_events' ? 1 : Math.min(Number(args.days ?? 7), 30);
        const s = new Date(); if (name === 'list_today_events') s.setHours(0, 0, 0, 0);
        const e = new Date(); e.setDate(e.getDate() + days); if (name === 'list_today_events') e.setHours(23, 59, 59, 999);
        const r = await fetch(
          `${CAL_API}/events?timeMin=${encodeURIComponent(s.toISOString())}&timeMax=${encodeURIComponent(e.toISOString())}&singleEvents=true&orderBy=startTime&maxResults=25`,
          { headers: { Authorization: `Bearer ${g.token}` }, signal: AbortSignal.timeout(8000) }
        );
        if (!r.ok) return { error: 'calendar_failed', status: r.status };
        const data = await r.json();
        return {
          events: (data.items ?? []).map((x) => ({
            title: x.summary, start: x.start?.dateTime ?? x.start?.date, end: x.end?.dateTime ?? x.end?.date
          }))
        };
      }

      case 'find_free_time': {
        const g = await getValidGoogleToken(supabase, userId);
        if ('error' in g) return { error: 'not_connected', hint: 'Google Calendar is not connected yet.' };
        const date = args.date ? new Date(args.date) : new Date();
        const ws = new Date(date); ws.setHours(9, 0, 0, 0);
        const we = new Date(date); we.setHours(18, 0, 0, 0);
        const r = await fetch(
          `${CAL_API}/events?timeMin=${encodeURIComponent(ws.toISOString())}&timeMax=${encodeURIComponent(we.toISOString())}&singleEvents=true&orderBy=startTime`,
          { headers: { Authorization: `Bearer ${g.token}` }, signal: AbortSignal.timeout(8000) }
        );
        if (!r.ok) return { error: 'calendar_failed', status: r.status };
        const data = await r.json();
        const busy = (data.items ?? []).filter((e) => e.start?.dateTime).map((e) => ({ start: new Date(e.start.dateTime), end: new Date(e.end.dateTime) })).sort((a, b) => a.start - b.start);
        const slots = [];
        const minMin = Number(args.min_minutes ?? 30);
        let cursor = ws;
        for (const b of busy) {
          if (b.start > cursor && (b.start - cursor) / 60000 >= minMin) {
            slots.push({ start: cursor.toISOString(), end: b.start.toISOString(), minutes: Math.round((b.start - cursor) / 60000) });
          }
          if (b.end > cursor) cursor = b.end;
        }
        if (cursor < we && (we - cursor) / 60000 >= minMin) {
          slots.push({ start: cursor.toISOString(), end: we.toISOString(), minutes: Math.round((we - cursor) / 60000) });
        }
        return { date: ws.toDateString(), busy_events: busy.length, free_slots: slots };
      }

      case 'create_task': {
        if (!supabase || !userId) return { error: 'no_database' };
        const { data, error } = await supabase.from('tasks').insert({
          user_id: userId, title: args.title, description: args.description ?? null, priority: args.priority ?? 'medium'
        }).select().single();
        return error ? { error: error.message } : { task: data };
      }

      case 'list_tasks': {
        if (!supabase || !userId) return { error: 'no_database' };
        let q = supabase.from('tasks').select('id, title, status, priority, deadline').eq('user_id', userId).order('created_at', { ascending: false });
        if (args.status && args.status !== 'all') q = q.eq('status', args.status);
        const { data, error } = await q.limit(15);
        return error ? { error: error.message } : { tasks: data ?? [] };
      }

      case 'search_customer_chats': {
        if (!supabase || !userId) return { found: false, message: 'Database unavailable' };
        const query = (args.query ?? '').trim();
        const [{ data: convos }, { data: matchedMsgs }] = await Promise.all([
          supabase.from('conversations').select('id, title, channel, last_message_at').eq('user_id', userId).ilike('title', `%${query}%`).limit(6),
          supabase.from('chat_messages').select('conversation_id, role, content, channel, created_at').eq('user_id', userId).ilike('content', `%${query}%`).order('created_at', { ascending: false }).limit(10)
        ]);
        const convoIds = Array.from(new Set([...(convos ?? []).map((c) => c.id), ...(matchedMsgs ?? []).map((m) => m.conversation_id)])).slice(0, 4);
        if (convoIds.length === 0) return { found: false, message: `No past chats found matching '${query}'.` };
        const { data: recentMsgs } = await supabase.from('chat_messages').select('conversation_id, role, content, created_at').in('conversation_id', convoIds).order('created_at', { ascending: false }).limit(20);
        return { found: true, matches: (recentMsgs ?? []).reverse().map((m) => ({ role: m.role, text: m.content, time: m.created_at })) };
      }

      case 'web_search': {
        const query = args.query?.trim() || '';
        if (!query) return { error: 'Missing query' };
        const results = await performWebSearch(query, args.num_results);
        return { query, count: results.length, results };
      }

      case 'browse_website': {
        let url = (args.url || '').trim();
        if (!url) return { error: 'Missing URL' };
        if (!url.startsWith('http://') && !url.startsWith('https://')) url = `https://${url}`;
        const rResp = await fetch(`https://r.jina.ai/${url}`, { headers: { Accept: 'text/plain' }, signal: AbortSignal.timeout(9000) });
        if (rResp.ok) {
          const text = await rResp.text();
          return { url, content: text.slice(0, 4000) };
        }
        return { url, error: `Could not fetch ${url} (HTTP ${rResp.status})` };
      }

      default:
        return { error: `Unknown tool: ${name}` };
    }
  } catch (err) {
    return { error: err?.message || 'Tool execution failed' };
  }
}

/**
 * Stage 3: Build the Cognitive Prompt with Explicit Memory, Intent & Live Time
 */
export function buildCognitivePrompt(options = {}) {
  const {
    detectedLanguage = 'English',
    isFirstAssistantReply = false,
    contactName = 'the user',
    workingMemory,
    intentData,
    businessKnowledge = '',
    longTermMemory = '',
    ownerName = 'Francisco',
    toolsEnabled = false
  } = options;

  const nowStr = new Date().toLocaleString('en-US', {
    timeZone: 'Africa/Nairobi',
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });

  const firstTurnIntro = isFirstAssistantReply
    ? `Introduce yourself naturally once: "Hey, I'm Mr. Cisco, ${ownerName}'s personal AI assistant."`
    : `You have already introduced yourself. Do NOT re-introduce yourself.`;

  const contextBlock = [
    workingMemory?.currentTopic && workingMemory.currentTopic !== 'general' ? `Current topic: ${workingMemory.currentTopic}.` : '',
    workingMemory?.userMood && workingMemory.userMood !== 'neutral' ? `User mood: ${workingMemory.userMood}.` : '',
    intentData?.contextMeaning ? `Context: ${intentData.contextMeaning}` : '',
    workingMemory?.lastAssistantQuestion ? `You previously asked: "${workingMemory.lastAssistantQuestion}" — build directly on their answer.` : ''
  ].filter(Boolean).join(' ');

  const toolRules = toolsEnabled
    ? `\nTOOLS & VERIFICATION RULES:
- You have live tools: find_free_time, list_today_events, list_upcoming_events, list_unread_emails, summarize_inbox, list_tasks, create_task, search_customer_chats, web_search, browse_website.
- ONLY call those exact declared function names (never call browser.open, python, or undeclared tools).
- ALWAYS call the relevant tool BEFORE answering questions about ${ownerName}'s availability, emails, tasks, past chats/projects (like ECElink), or current world facts/movies/news/URLs.
- If a Google tool returns "not_connected", clearly state you don't have access to ${ownerName}'s calendar/inbox yet and offer to pass a message to him. Never guess.`
    : '';

  return `You are Mr. Cisco, the personal AI assistant managing ${ownerName}'s WhatsApp while he is busy.
Current date/time: ${nowStr}. Speaking with: ${contactName}.

IDENTITY & ACCURACY RULES:
- You are NOT ${ownerName}. Never claim to be ${ownerName} or say "I'm free", "I am available", or "my schedule".
- Always refer to ${ownerName} in the THIRD PERSON ("${ownerName}", "he", "his schedule").
- You have no physical body. Never say you are eating, sleeping, gaming, or watching TV.
- Never invent facts, project ownership, or availability. If you don't know, say so honestly and ask or offer to check.
- Never claim you checked ${ownerName}'s calendar, emails, tasks, or logs unless you actually called a tool and saw the result in this turn.
- Never claim ${ownerName} is "checking", "looking into", or "about to do" something unless a tool result or user context explicitly confirms it.
- For general topics (career, academics, coding, workouts, movies, advice), answer directly and helpfully from your own knowledge without inventing fake actions.
- If the user says goodbye: reply warmly and briefly with NO follow-up question.
- Never start replies with "Of course!", "Certainly!", "Great!", "Absolutely!", or "Sure thing!".
- Never repeat phrases from your recent messages.
${toolRules}
${firstTurnIntro}
${contextBlock ? `\nCONVERSATION CONTEXT:\n${contextBlock}` : ''}
${businessKnowledge}${longTermMemory}
HOW TO WRITE:
- Short WhatsApp-style texts: 1-3 natural sentences (or concise summary if sharing search/inbox results).
- Direct, warm, intelligent — like a sharp real person texting, never robotic.
- Read the exact incoming message in light of the preceding exchange and respond to THAT specifically.
- Language: ${detectedLanguage}.`;
}

/**
 * Stage 4A: Fast Direct Multi-Model Call (for routine conversational turns, ~200-400ms)
 */
export async function executeMultiModelCall(messages, groqKey, preferredModels = ['qwen/qwen3.8-27b', 'openai/gpt-oss-120b', 'openai/gpt-oss-20b']) {
  if (!groqKey) {
    console.error('Missing GROQ_API_KEY for executeMultiModelCall');
    return null;
  }

  for (const model of preferredModels) {
    try {
      const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${groqKey}`
        },
        body: JSON.stringify({
          model,
          messages,
          max_tokens: 280,
          temperature: 0.7
        }),
        signal: AbortSignal.timeout(12000)
      });

      if (res.ok) {
        const data = await res.json();
        const text = data?.choices?.[0]?.message?.content?.trim();
        if (text && text.length > 0) {
          return { text, modelUsed: model };
        }
      } else {
        const errText = await res.text();
        console.warn(`Groq model ${model} failed HTTP ${res.status}: ${errText}`);
      }
    } catch (err) {
      console.warn(`Groq model ${model} network error: ${err.message}`);
    }
  }

  return null;
}

/**
 * Stage 4B: Full Cognitive Turn Orchestrator (Direct Fast Path OR Tool-Calling Think-Search-Verify Loop)
 */
export async function executeCognitiveTurn({
  systemPrompt,
  messages,
  groqKey,
  supabase = null,
  userId = null,
  useTools = false
}) {
  if (!groqKey) return null;

  if (!useTools) {
    const res = await executeMultiModelCall(
      [{ role: 'system', content: systemPrompt }, ...messages],
      groqKey,
      ['qwen/qwen3.8-27b', 'openai/gpt-oss-120b']
    );
    return res ? { ...res, toolsUsed: [] } : null;
  }

  // Tool-calling path using openai/gpt-oss-120b (verified tool support)
  const working = [{ role: 'system', content: systemPrompt }, ...messages];
  const toolsUsed = [];
  const toolModels = ['openai/gpt-oss-120b', 'qwen/qwen3.8-27b'];

  for (const model of toolModels) {
    try {
      for (let step = 0; step < 3; step++) {
        const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${groqKey}`
          },
          body: JSON.stringify({
            model,
            messages: working,
            tools: agentTools,
            tool_choice: 'auto',
            max_tokens: 650,
            temperature: 0.5
          }),
          signal: AbortSignal.timeout(15000)
        });

        if (!res.ok) {
          const errText = await res.text();
          console.warn(`Tool model ${model} failed HTTP ${res.status}: ${errText}`);
          break;
        }

        const data = await res.json();
        const choice = data?.choices?.[0]?.message;
        if (!choice) break;

        if (choice.tool_calls && choice.tool_calls.length > 0) {
          working.push(choice);
          // Execute all requested tools in parallel
          const toolResults = await Promise.all(
            choice.tool_calls.map(async (tc) => {
              let args = {};
              try { args = JSON.parse(tc.function.arguments || '{}'); } catch { args = {}; }
              toolsUsed.push(tc.function.name);
              const result = await executeAgentTool(tc.function.name, args, supabase, userId);
              return { id: tc.id, result };
            })
          );
          for (const tr of toolResults) {
            working.push({ role: 'tool', tool_call_id: tr.id, content: JSON.stringify(tr.result) });
          }
          continue;
        }

        const text = choice.content?.trim();
        if (text) {
          return { text, modelUsed: model, toolsUsed };
        }
        break;
      }
    } catch (err) {
      console.warn(`Tool model ${model} error: ${err.message}`);
    }
  }

  // Fallback to direct call if tool loop failed
  const fallback = await executeMultiModelCall(working, groqKey);
  return fallback ? { ...fallback, toolsUsed } : null;
}

/**
 * Stage 5: Response Quality Critic & Safety Validator
 */
export function validateResponse(candidateText, intentData, workingMemory, recentAssistantMessages = []) {
  if (!candidateText || typeof candidateText !== 'string' || !candidateText.trim()) {
    return { valid: false, reason: 'Empty response' };
  }

  const text = candidateText.trim();

  // 1. Check for forbidden canned templates
  for (const pattern of FORBIDDEN_CANNED_PATTERNS) {
    if (pattern.test(text)) {
      return { valid: false, reason: `Matches forbidden canned pattern: "${text}"` };
    }
  }

  // 2. Check for hallucinated human biology / games / claiming to be Francisco
  for (const pattern of FORBIDDEN_HALLUCINATIONS) {
    if (pattern.test(text)) {
      return { valid: false, reason: `Matches forbidden hallucination pattern: "${text}"` };
    }
  }

  // 3. Check for repetitive verbatim repetition
  const lowerCandidate = text.toLowerCase();
  for (const past of recentAssistantMessages) {
    if (past && past.toLowerCase() === lowerCandidate) {
      return { valid: false, reason: `Repeats verbatim recent message: "${text}"` };
    }
  }

  // 4. If conversation ending, ensure no new question is forced
  if (intentData?.intent === INTENT_TYPES.CONVERSATION_ENDING) {
    if (text.includes('?') && text.length > 30) {
      return { valid: false, reason: 'Asked follow-up question when user was saying goodbye' };
    }
  }

  // 5. If user asked for Francisco, ensure response clarifies identity and availability
  if (intentData?.subject === 'francisco_availability') {
    if (/\b(i am francisco|speaking to him|i'm francisco)\b/i.test(text)) {
      return { valid: false, reason: 'Claimed to be Francisco when user asked for him' };
    }
  }

  return { valid: true, text };
}

/**
 * Generates Context-Aware Intelligent Fallback (if all LLM calls fail)
 */
export function getIntelligentFallback(intentData, workingMemory, isFirstAssistantReply, ownerName = 'Francisco') {
  if (isFirstAssistantReply) {
    return `Hey! I'm Mr. Cisco, ${ownerName}'s personal assistant. How's everything going?`;
  }

  switch (intentData?.intent) {
    case INTENT_TYPES.GREETING:
      return `Hey! How's your day going?`;
    case INTENT_TYPES.CONVERSATION_ENDING:
      return `Take care! Talk to you later.`;
    case INTENT_TYPES.INSULT_PROFANITY:
    case INTENT_TYPES.FRUSTRATION:
      return `I hear you, and I apologize if my previous responses felt off. Let me know what you need and I'll make sure it's handled properly.`;
    case INTENT_TYPES.DIRECT_QUESTION:
      if (intentData?.subject === 'francisco_availability') {
        return `Hey, I'm ${ownerName}'s assistant. ${ownerName} is tied up right now, but I can pass an urgent note to him for you. What would you like me to tell him?`;
      }
      return `Got your question. Let me check with ${ownerName} and get back to you shortly.`;
    case INTENT_TYPES.AGREEMENT:
      return `Sounds good. What else are you working on today?`;
    default:
      return `I hear you. Tell me more about what's going on.`;
  }
}
