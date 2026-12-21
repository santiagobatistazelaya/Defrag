// api/retrieve.js — Defrag 2.0 Natural-Language Cortical Retrieval Endpoint
// Searches the user's encoded memories and open plans in any language,
// synthesizes a grounded answer, and returns the exact node IDs to illuminate in the 3D graph.
// Resilient 3-tier pipeline: Gemini (primary) -> Groq (fast AI fallback) -> local lexical fallback.

const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
const GROQ_API_BASE = 'https://api.groq.com/openai/v1';

const PRIMARY_GEMINI_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.5-flash'];
const PRIMARY_GROQ_MODELS = ['openai/gpt-oss-120b', 'openai/gpt-oss-20b', 'qwen/qwen3.8-27b'];

const GEMINI_TIMEOUT_WITH_GROQ_MS = 5000;
const GEMINI_TIMEOUT_SOLO_MS = 8000;
const GEMINI_BUDGET_WITH_GROQ_MS = 10000;
const GEMINI_BUDGET_SOLO_MS = 20000;

const GROQ_TIMEOUT_MS = 7000;
const GROQ_BUDGET_MS = 12000;

const DISCOVERY_TIMEOUT_MS = 3500;
const DISCOVERY_CACHE_TTL_MS = 10 * 60 * 1000;

let cachedGeminiModels = null;
let cachedGeminiAt = 0;
let cachedGroqModels = null;
let cachedGroqAt = 0;

function sanitizeErrorMessage(msg) {
  return String(msg || 'Retrieval failed.')
    .replace(/([?&]key=)[^&\s]+/gi, '$1[REDACTED]')
    .replace(/(Bearer\s+)[^\s]+/gi, '$1[REDACTED]');
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 6000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } catch (err) {
    if (err && err.name === 'AbortError') {
      const timeoutErr = new Error('Request timed out after ' + Math.round(timeoutMs / 1000) + 's');
      timeoutErr.isTimeout = true;
      throw timeoutErr;
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

function parseGeminiVersion(name) {
  const m = String(name).match(/^gemini-(\d+)(?:\.(\d+))?/i);
  if (!m) return { major: 0, minor: 0 };
  return { major: parseInt(m[1], 10) || 0, minor: parseInt(m[2] || '0', 10) || 0 };
}

function rankGeminiModels(rawNames) {
  const unique = Array.from(new Set((rawNames || []).filter(Boolean)));
  const excluded = /image|tts|embedding|aqa|robotics|computer-use|deep-research|veo|imagen|audio/i;

  const candidates = unique.filter(
    (n) => /^gemini-/i.test(n) && /flash|pro/i.test(n) && !excluded.test(n)
  );

  candidates.sort((a, b) => {
    const aIsFlash = /flash/i.test(a) ? 0 : 1;
    const bIsFlash = /flash/i.test(b) ? 0 : 1;
    if (aIsFlash !== bIsFlash) return aIsFlash - bIsFlash;

    const va = parseGeminiVersion(a);
    const vb = parseGeminiVersion(b);
    if (vb.major !== va.major) return vb.major - va.major;
    if (vb.minor !== va.minor) return vb.minor - va.minor;

    const aPreview = /preview|exp|beta|thinking/i.test(a) ? 1 : 0;
    const bPreview = /preview|exp|beta|thinking/i.test(b) ? 1 : 0;
    if (aPreview !== bPreview) return aPreview - bPreview;

    const aLite = /flash-lite$/i.test(a) ? 0 : /flash$/i.test(a) ? 1 : 2;
    const bLite = /flash-lite$/i.test(b) ? 0 : /flash$/i.test(b) ? 1 : 2;
    if (aLite !== bLite) return aLite - bLite;

    return a.length - b.length;
  });

  const ordered = [];
  for (const name of [...candidates, ...PRIMARY_GEMINI_MODELS]) {
    if (!ordered.includes(name)) ordered.push(name);
  }
  return ordered.slice(0, 6);
}

async function discoverGeminiModels(apiKey) {
  if (cachedGeminiModels && Date.now() - cachedGeminiAt < DISCOVERY_CACHE_TTL_MS) {
    return cachedGeminiModels.slice();
  }
  try {
    const res = await fetchWithTimeout(
      GEMINI_API_BASE,
      {
        method: 'GET',
        headers: { 'x-goog-api-key': apiKey }
      },
      DISCOVERY_TIMEOUT_MS
    );
    if (!res.ok) return PRIMARY_GEMINI_MODELS.slice();
    const data = await res.json();
    const models = (data.models || []).filter(
      (m) =>
        Array.isArray(m.supportedGenerationMethods) &&
        m.supportedGenerationMethods.includes('generateContent')
    );
    const names = models.map((m) => (m.name || '').replace(/^models\//, ''));
    const ranked = rankGeminiModels(names);
    cachedGeminiModels = ranked;
    cachedGeminiAt = Date.now();
    return ranked.slice();
  } catch {
    return PRIMARY_GEMINI_MODELS.slice();
  }
}

function rankGroqModels(rawIds) {
  const unique = Array.from(new Set((rawIds || []).filter(Boolean)));
  const excluded = /whisper|guard|safeguard|tts|orpheus|audio|vision|compound|embed|rerank|moderation/i;

  const candidates = unique.filter((id) => !excluded.test(id));
  const preferredOrder = (id) => {
    const idx = PRIMARY_GROQ_MODELS.indexOf(id);
    if (idx !== -1) return idx;
    if (/gpt-oss-120b/i.test(id)) return 10;
    if (/gpt-oss-20b/i.test(id)) return 11;
    if (/qwen/i.test(id)) return 12;
    if (/llama/i.test(id)) return 13;
    return 50;
  };

  candidates.sort((a, b) => {
    const pa = preferredOrder(a);
    const pb = preferredOrder(b);
    if (pa !== pb) return pa - pb;
    return a.localeCompare(b);
  });

  const ordered = [];
  for (const id of [...PRIMARY_GROQ_MODELS, ...candidates]) {
    if (!ordered.includes(id)) ordered.push(id);
  }
  return ordered.slice(0, 6);
}

async function discoverGroqModels(groqKey) {
  if (cachedGroqModels && Date.now() - cachedGroqAt < DISCOVERY_CACHE_TTL_MS) {
    return cachedGroqModels.slice();
  }
  try {
    const res = await fetchWithTimeout(
      GROQ_API_BASE + '/models',
      {
        method: 'GET',
        headers: {
          Authorization: 'Bearer ' + groqKey
        }
      },
      DISCOVERY_TIMEOUT_MS
    );
    if (!res.ok) return PRIMARY_GROQ_MODELS.slice();
    const data = await res.json();
    const ids = (Array.isArray(data.data) ? data.data : [])
      .filter((m) => m && m.id && m.active !== false)
      .map((m) => String(m.id));
    const ranked = rankGroqModels(ids);
    cachedGroqModels = ranked;
    cachedGroqAt = Date.now();
    return ranked.slice();
  } catch {
    return PRIMARY_GROQ_MODELS.slice();
  }
}

function isRetryableModelError(err) {
  if (!err) return false;
  if (err.isTimeout) return true;
  const msg = String(err.message || '');
  const status = err.status;
  return (
    status === 404 ||
    status === 429 ||
    status === 500 ||
    status === 502 ||
    status === 503 ||
    status === 504 ||
    /no longer available|not found|not supported|deprecated|decommissioned|invalid model|retired|overloaded|high demand|temporarily unavailable|rate limit/i.test(msg)
  );
}

function buildThinkingConfig(model) {
  const v = parseGeminiVersion(model);
  if (v.major >= 4) return { thinkingLevel: 'LOW' };
  if (v.major === 3) return { thinkingLevel: 'MINIMAL' };
  return null;
}

function buildRetrievalPrompt(query, memories, plans) {
  const memLines = memories.map((m) =>
    JSON.stringify({
      id: m.id,
      date: m.createdAt ? String(m.createdAt).slice(0, 16) : '',
      segment: m.segment || 'Ideas',
      title: m.title || '',
      transcript: (m.transcript || '').slice(0, 320),
      concepts: Array.isArray(m.concepts) ? m.concepts.slice(0, 6) : []
    })
  );

  const planLines = plans.map((p) =>
    JSON.stringify({
      id: p.id,
      status: p.status || 'open',
      segment: p.segment || 'Work',
      text: (p.text || '').slice(0, 200),
      date: p.createdAt ? String(p.createdAt).slice(0, 10) : ''
    })
  );

  return [
    'You are Defrag, a cortical memory retrieval engine.',
    '',
    'RULES:',
    '1. Answer strictly using ONLY the provided MEMORIES and PLANS. Never invent memories, dates, or people that are not in the records.',
    '2. Write `answer` and `trail_summary` in the EXACT language of the USER QUERY (Spanish, English, French, etc.).',
    '3. Keep `answer` crisp and concrete (1 to 3 short sentences) directly answering the user query.',
    '4. Return `matched_memory_ids` containing ONLY exact `id` strings from MEMORIES that support the answer, ordered chronologically from oldest to newest (0 to 8 IDs).',
    '5. Return `matched_plan_ids` containing ONLY exact `id` strings from PLANS that are directly relevant (0 to 5 IDs).',
    '6. If nothing in the records answers the query, say so briefly in the query language, return empty arrays [], and set `confidence` to "low".',
    '',
    'MEMORIES:',
    memLines.length ? memLines.join('\n') : '(none)',
    '',
    'PLANS:',
    planLines.length ? planLines.join('\n') : '(none)',
    '',
    'USER QUERY:',
    '"""',
    query,
    '"""',
    '',
    'Return ONLY a single valid JSON object with this exact shape:',
    '{"answer":"...","trail_summary":"...","matched_memory_ids":["..."],"matched_plan_ids":["..."],"confidence":"high|medium|low"}'
  ].join('\n');
}

function buildResponseSchema() {
  return {
    type: 'OBJECT',
    properties: {
      answer: { type: 'STRING' },
      trail_summary: { type: 'STRING' },
      matched_memory_ids: {
        type: 'ARRAY',
        items: { type: 'STRING' }
      },
      matched_plan_ids: {
        type: 'ARRAY',
        items: { type: 'STRING' }
      },
      confidence: { type: 'STRING', enum: ['high', 'medium', 'low'] }
    },
    required: ['answer', 'trail_summary', 'matched_memory_ids', 'matched_plan_ids', 'confidence']
  };
}

function cleanJsonText(raw) {
  if (!raw || typeof raw !== 'string') return '';
  let text = raw.trim();
  if (text.startsWith('```')) {
    text = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  }
  const firstBrace = text.indexOf('{');
  const lastBrace = text.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    text = text.slice(firstBrace, lastBrace + 1);
  }
  return text;
}

// ── Tier 1: Gemini ───────────────────────────────────────────────────────────

async function callGemini({ apiKey, model, promptText, useAdvancedConfig, timeoutMs }) {
  const endpoint = GEMINI_API_BASE + '/' + encodeURIComponent(model) + ':generateContent';

  const generationConfig = {
    responseMimeType: 'application/json',
    maxOutputTokens: 1024
  };
  if (useAdvancedConfig) {
    generationConfig.responseSchema = buildResponseSchema();
    const thinkingConfig = buildThinkingConfig(model);
    if (thinkingConfig) {
      generationConfig.thinkingConfig = thinkingConfig;
    }
  }

  const res = await fetchWithTimeout(
    endpoint,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey
      },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: promptText }] }],
        generationConfig
      })
    },
    timeoutMs
  );

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(sanitizeErrorMessage(data?.error?.message || ('Gemini HTTP ' + res.status)));
    err.status = res.status;
    throw err;
  }

  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
  return JSON.parse(cleanJsonText(text));
}

async function tryGeminiModel(apiKey, model, promptText, timeoutMs) {
  try {
    const parsed = await callGemini({ apiKey, model, promptText, useAdvancedConfig: true, timeoutMs });
    return { model, parsed };
  } catch (firstErr) {
    if (firstErr.status === 400 && !isRetryableModelError(firstErr)) {
      const parsed = await callGemini({ apiKey, model, promptText, useAdvancedConfig: false, timeoutMs });
      return { model, parsed };
    }
    throw firstErr;
  }
}

async function callGeminiWithFallback({ apiKey, promptText, hasGroqFallback }) {
  const startedAt = Date.now();
  const perCallTimeout = hasGroqFallback ? GEMINI_TIMEOUT_WITH_GROQ_MS : GEMINI_TIMEOUT_SOLO_MS;
  const totalBudget = hasGroqFallback ? GEMINI_BUDGET_WITH_GROQ_MS : GEMINI_BUDGET_SOLO_MS;
  const tried = new Set();
  let lastErr = null;

  const remainingMs = () => totalBudget - (Date.now() - startedAt);

  for (const model of PRIMARY_GEMINI_MODELS) {
    const rem = remainingMs();
    if (rem < 2000) break;
    tried.add(model);
    try {
      return await tryGeminiModel(apiKey, model, promptText, Math.min(perCallTimeout, rem));
    } catch (err) {
      lastErr = err;
      if (!isRetryableModelError(err)) throw err;
    }
  }

  if (remainingMs() >= 3000) {
    const discovered = await discoverGeminiModels(apiKey);
    for (const model of discovered) {
      if (tried.has(model)) continue;
      const rem = remainingMs();
      if (rem < 2000) break;
      tried.add(model);
      try {
        return await tryGeminiModel(apiKey, model, promptText, Math.min(perCallTimeout, rem));
      } catch (err) {
        lastErr = err;
        if (!isRetryableModelError(err)) throw err;
      }
    }
  }

  throw lastErr || new Error('No compatible Gemini model available.');
}

// ── Tier 2: Groq (OpenAI-compatible fast fallback) ───────────────────────────

async function callGroq({ groqKey, model, promptText, useJsonMode, timeoutMs }) {
  const endpoint = GROQ_API_BASE + '/chat/completions';
  const payload = {
    model,
    messages: [
      {
        role: 'system',
        content: 'You are Defrag, a precise cortical memory retrieval engine. Reply with valid JSON only.'
      },
      {
        role: 'user',
        content: promptText
      }
    ],
    temperature: 0.1,
    max_tokens: 1024
  };

  if (useJsonMode) {
    payload.response_format = { type: 'json_object' };
    if (/gpt-oss/i.test(model)) {
      payload.reasoning_effort = 'low';
    }
  }

  const res = await fetchWithTimeout(
    endpoint,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + groqKey
      },
      body: JSON.stringify(payload)
    },
    timeoutMs || GROQ_TIMEOUT_MS
  );

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(sanitizeErrorMessage(data?.error?.message || ('Groq HTTP ' + res.status)));
    err.status = res.status;
    throw err;
  }

  const text = data?.choices?.[0]?.message?.content || '';
  return JSON.parse(cleanJsonText(text));
}

async function tryGroqModel(groqKey, model, promptText, timeoutMs) {
  try {
    const parsed = await callGroq({ groqKey, model, promptText, useJsonMode: true, timeoutMs });
    return { model: 'groq:' + model, parsed };
  } catch (firstErr) {
    if (firstErr.status === 400 && !isRetryableModelError(firstErr)) {
      const parsed = await callGroq({ groqKey, model, promptText, useJsonMode: false, timeoutMs });
      return { model: 'groq:' + model, parsed };
    }
    throw firstErr;
  }
}

async function callGroqWithFallback({ groqKey, promptText }) {
  const startedAt = Date.now();
  const tried = new Set();
  let lastErr = null;

  const remainingMs = () => GROQ_BUDGET_MS - (Date.now() - startedAt);

  for (const model of PRIMARY_GROQ_MODELS) {
    const rem = remainingMs();
    if (rem < 2000) break;
    tried.add(model);
    try {
      return await tryGroqModel(groqKey, model, promptText, Math.min(GROQ_TIMEOUT_MS, rem));
    } catch (err) {
      lastErr = err;
      if (!isRetryableModelError(err)) throw err;
    }
  }

  if (remainingMs() >= 3000) {
    const discovered = await discoverGroqModels(groqKey);
    for (const model of discovered) {
      if (tried.has(model)) continue;
      const rem = remainingMs();
      if (rem < 2000) break;
      tried.add(model);
      try {
        return await tryGroqModel(groqKey, model, promptText, Math.min(GROQ_TIMEOUT_MS, rem));
      } catch (err) {
        lastErr = err;
        if (!isRetryableModelError(err)) throw err;
      }
    }
  }

  throw lastErr || new Error('No compatible Groq model available.');
}

// ── Tier 3: Deterministic Local Lexical Fallback ─────────────────────────────

const STOPWORDS = new Set([
  'el', 'la', 'los', 'las', 'un', 'una', 'unos', 'unas', 'de', 'del', 'al', 'en', 'y', 'o', 'a',
  'que', 'qué', 'como', 'cómo', 'por', 'para', 'con', 'sin', 'sobre', 'acerca', 'mi', 'mis',
  'me', 'te', 'se', 'lo', 'le', 'es', 'son', 'fue', 'dije', 'hice', 'tengo', 'hay', 'este', 'esta',
  'the', 'a', 'an', 'of', 'to', 'in', 'on', 'at', 'for', 'and', 'or', 'is', 'are', 'was', 'were',
  'what', 'did', 'i', 'my', 'about', 'say', 'said', 'with', 'from', 'that', 'this',
  'le', 'la', 'les', 'des', 'du', 'de', 'et', 'ou', 'est', 'que', 'qui', 'sur', 'dans', 'mon', 'ma'
]);

function normalizeText(str) {
  return String(str || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function extractQueryTokens(query) {
  const norm = normalizeText(query);
  const raw = norm.split(/[^a-z0-9]+/).filter((w) => w.length >= 2);
  const filtered = raw.filter((w) => !STOPWORDS.has(w));
  return filtered.length ? Array.from(new Set(filtered)) : Array.from(new Set(raw));
}

function buildLocalFallbackRetrieval(query, memories, plans, uiLang) {
  const tokens = extractQueryTokens(query);
  const normQuery = normalizeText(query).trim();

  const scoredMemories = memories
    .map((m) => {
      const title = normalizeText(m.title);
      const transcript = normalizeText(m.transcript);
      const concepts = normalizeText(Array.isArray(m.concepts) ? m.concepts.join(' ') : '');
      const segment = normalizeText(m.segment);

      let score = 0;
      if (normQuery.length >= 3) {
        if (title.includes(normQuery)) score += 6;
        if (transcript.includes(normQuery)) score += 4;
        if (concepts.includes(normQuery)) score += 5;
      }
      for (const tok of tokens) {
        if (title.includes(tok)) score += 3;
        if (concepts.includes(tok)) score += 3;
        if (transcript.includes(tok)) score += 2;
        if (segment.includes(tok)) score += 1;
      }
      return { m, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || (a.m.createdAt || 0) - (b.m.createdAt || 0))
    .slice(0, 6)
    .sort((a, b) => (a.m.createdAt || 0) - (b.m.createdAt || 0));

  const matchedMemoryIds = scoredMemories.map((x) => x.m.id);
  const matchedMemSet = new Set(matchedMemoryIds);

  const scoredPlans = plans
    .map((p) => {
      const text = normalizeText(p.text);
      const segment = normalizeText(p.segment);
      let score = 0;
      if (p.memoryId && matchedMemSet.has(p.memoryId)) score += 4;
      if (normQuery.length >= 3 && text.includes(normQuery)) score += 5;
      for (const tok of tokens) {
        if (text.includes(tok)) score += 3;
        if (segment.includes(tok)) score += 1;
      }
      return { p, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 4);

  const matchedPlanIds = scoredPlans.map((x) => x.p.id);

  const lang = uiLang === 'es' || uiLang === 'fr' ? uiLang : 'en';
  const titles = scoredMemories.map((x) => '«' + (x.m.title || 'Sin título') + '»');

  let answer = '';
  if (scoredMemories.length > 0) {
    if (lang === 'es') {
      answer =
        'Los motores de IA están con alta demanda ahora, pero encontré ' +
        scoredMemories.length +
        (scoredMemories.length === 1 ? ' recuerdo directo: ' : ' recuerdos directos: ') +
        titles.join(', ') +
        '. Tocá cualquiera abajo para leerlo completo.';
    } else if (lang === 'fr') {
      answer =
        'Les moteurs IA sont momentanément saturés, mais voici ' +
        scoredMemories.length +
        ' trace(s) locale(s) correspondante(s) : ' +
        titles.join(', ') +
        '.';
    } else {
      answer =
        'AI providers are experiencing high demand right now, so I ran local synaptic matching and found ' +
        scoredMemories.length +
        (scoredMemories.length === 1 ? ' memory: ' : ' memories: ') +
        titles.join(', ') +
        '. Click any node below to inspect.';
    }
  } else {
    if (lang === 'es') {
      answer = 'Los motores de IA están con alta demanda en este momento y no hubo coincidencias exactas locales para esa consulta. Probá de nuevo en unos segundos.';
    } else if (lang === 'fr') {
      answer = 'Les moteurs IA sont saturés pour le moment et aucune correspondance locale directe n’a été trouvée. Réessaie dans quelques secondes.';
    } else {
      answer = 'AI providers are temporarily experiencing high demand and no direct local keyword matches were found. Please try again shortly.';
    }
  }

  return {
    answer,
    trail_summary: scoredMemories.length ? titles.join(' -> ') : '',
    matched_memory_ids: matchedMemoryIds,
    matched_plan_ids: matchedPlanIds,
    confidence: scoredMemories.length ? 'medium' : 'low'
  };
}

function normalizeRetrievalResult(parsed, validMemoryIds, validPlanIds) {
  const answer =
    (parsed && typeof parsed.answer === 'string' && parsed.answer.trim()) ||
    'No matching memories found.';
  const trail_summary =
    (parsed && typeof parsed.trail_summary === 'string' && parsed.trail_summary.trim()) || '';

  const rawMemIds = Array.isArray(parsed && parsed.matched_memory_ids)
    ? parsed.matched_memory_ids
    : [];
  const matched_memory_ids = [];
  for (const id of rawMemIds) {
    if (typeof id === 'string' && validMemoryIds.has(id) && !matched_memory_ids.includes(id)) {
      matched_memory_ids.push(id);
    }
  }

  const rawPlanIds = Array.isArray(parsed && parsed.matched_plan_ids)
    ? parsed.matched_plan_ids
    : [];
  const matched_plan_ids = [];
  for (const id of rawPlanIds) {
    if (typeof id === 'string' && validPlanIds.has(id) && !matched_plan_ids.includes(id)) {
      matched_plan_ids.push(id);
    }
  }

  const validConf = ['high', 'medium', 'low'];
  const confidence = validConf.includes(parsed && parsed.confidence)
    ? parsed.confidence
    : matched_memory_ids.length || matched_plan_ids.length
      ? 'medium'
      : 'low';

  return {
    answer,
    trail_summary,
    matched_memory_ids: matched_memory_ids.slice(0, 8),
    matched_plan_ids: matched_plan_ids.slice(0, 5),
    confidence
  };
}

// ── Vercel Serverless Handler ────────────────────────────────────────────────

module.exports = async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed. Use POST.' });
  }

  const geminiKey = process.env.GEMINI_API_KEY;
  const groqKey = process.env.GROQ_API_KEY;
  if (!geminiKey && !groqKey) {
    return res.status(500).json({
      error: 'Missing GEMINI_API_KEY or GROQ_API_KEY environment variable in Vercel.'
    });
  }

  let rawMemories = [];
  let rawPlans = [];
  let query = '';
  let uiLang = 'en';

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body || {};
    query = typeof body.query === 'string' ? body.query.trim() : '';
    uiLang = typeof body.uiLang === 'string' ? body.uiLang.trim().toLowerCase() : 'en';
    if (!query) {
      return res.status(400).json({ error: 'Query is required.' });
    }

    rawMemories = Array.isArray(body.memories) ? body.memories.slice(0, 150) : [];
    rawPlans = Array.isArray(body.plans) ? body.plans.slice(0, 80) : [];

    const validMemoryIds = new Set(rawMemories.map((m) => m && m.id).filter(Boolean));
    const validPlanIds = new Set(rawPlans.map((p) => p && p.id).filter(Boolean));
    const promptText = buildRetrievalPrompt(query, rawMemories, rawPlans);

    let result = null;
    let lastErr = null;

    if (geminiKey) {
      try {
        result = await callGeminiWithFallback({
          apiKey: geminiKey,
          promptText,
          hasGroqFallback: Boolean(groqKey)
        });
      } catch (gemErr) {
        lastErr = gemErr;
        console.error('[Defrag /api/retrieve] Gemini failed:', sanitizeErrorMessage(gemErr && gemErr.message));
      }
    }

    if (!result && groqKey) {
      try {
        result = await callGroqWithFallback({ groqKey, promptText });
      } catch (groqErr) {
        lastErr = groqErr;
        console.error('[Defrag /api/retrieve] Groq fallback failed:', sanitizeErrorMessage(groqErr && groqErr.message));
      }
    }

    if (result) {
      const retrieved = normalizeRetrievalResult(result.parsed, validMemoryIds, validPlanIds);
      return res.status(200).json({
        ok: true,
        model: result.model,
        retrieved
      });
    }

    throw lastErr || new Error('All AI retrieval providers failed.');
  } catch (err) {
    const safeMsg = sanitizeErrorMessage(err && err.message);
    console.error('[Defrag /api/retrieve] Falling back locally:', safeMsg);

    if (query) {
      const localRetrieved = buildLocalFallbackRetrieval(query, rawMemories, rawPlans, uiLang);
      return res.status(200).json({
        ok: true,
        model: 'local-fallback',
        retrieved: localRetrieved
      });
    }

    return res.status(500).json({
      error: safeMsg
    });
  }
};
