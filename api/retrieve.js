// api/retrieve.js — Defrag 2.0 Natural-Language Cortical Retrieval Endpoint
// Searches the user's encoded memories and open plans in any language,
// synthesizes a grounded answer, and returns the exact node IDs to illuminate in the 3D graph.

const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
const PRIMARY_FAST_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.5-flash'];
const MODEL_CALL_TIMEOUT_MS = 14000;
const DISCOVERY_TIMEOUT_MS = 5000;
const DISCOVERY_CACHE_TTL_MS = 10 * 60 * 1000;

let cachedDiscoveredModels = null;
let cachedDiscoveredAt = 0;

function sanitizeErrorMessage(msg) {
  return String(msg || 'Retrieval failed.').replace(/([?&]key=)[^&\s]+/gi, '$1[REDACTED]');
}

async function fetchWithTimeout(url, options = {}, timeoutMs = MODEL_CALL_TIMEOUT_MS) {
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
  const excluded = /image|tts|embedding|aqa|robotics|computer-use|deep-research|veo|imagen/i;

  const flashCandidates = unique.filter(
    (n) => /^gemini-/i.test(n) && /flash/i.test(n) && !excluded.test(n)
  );

  flashCandidates.sort((a, b) => {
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
  for (const name of [...flashCandidates, ...PRIMARY_FAST_MODELS]) {
    if (!ordered.includes(name)) ordered.push(name);
  }
  return ordered.slice(0, 5);
}

async function discoverGeminiModels(apiKey) {
  if (cachedDiscoveredModels && Date.now() - cachedDiscoveredAt < DISCOVERY_CACHE_TTL_MS) {
    return cachedDiscoveredModels.slice();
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
    if (!res.ok) return PRIMARY_FAST_MODELS.slice();
    const data = await res.json();
    const models = (data.models || []).filter(
      (m) =>
        Array.isArray(m.supportedGenerationMethods) &&
        m.supportedGenerationMethods.includes('generateContent')
    );
    const names = models.map((m) => (m.name || '').replace(/^models\//, ''));
    const ranked = rankGeminiModels(names);
    cachedDiscoveredModels = ranked;
    cachedDiscoveredAt = Date.now();
    return ranked.slice();
  } catch {
    return PRIMARY_FAST_MODELS.slice();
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
    status === 503 ||
    /no longer available|not found|not supported|deprecated|invalid model|retired|overloaded/i.test(msg)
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
    'Return ONLY valid JSON matching the requested schema.'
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
  return text;
}

async function callGemini({ apiKey, model, promptText, useAdvancedConfig }) {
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
    MODEL_CALL_TIMEOUT_MS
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

async function tryModel(apiKey, model, promptText) {
  try {
    const parsed = await callGemini({ apiKey, model, promptText, useAdvancedConfig: true });
    return { model, parsed };
  } catch (firstErr) {
    if (firstErr.status === 400 && !isRetryableModelError(firstErr)) {
      const parsed = await callGemini({ apiKey, model, promptText, useAdvancedConfig: false });
      return { model, parsed };
    }
    throw firstErr;
  }
}

async function callGeminiWithFallback({ apiKey, promptText }) {
  const tried = new Set();
  let lastErr = null;

  for (const model of PRIMARY_FAST_MODELS) {
    tried.add(model);
    try {
      return await tryModel(apiKey, model, promptText);
    } catch (err) {
      lastErr = err;
      if (!isRetryableModelError(err)) throw err;
    }
  }

  const discovered = await discoverGeminiModels(apiKey);
  for (const model of discovered) {
    if (tried.has(model)) continue;
    tried.add(model);
    try {
      return await tryModel(apiKey, model, promptText);
    } catch (err) {
      lastErr = err;
      if (!isRetryableModelError(err)) throw err;
    }
  }

  throw lastErr || new Error('No compatible Gemini Flash model available.');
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

module.exports = async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed. Use POST.' });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.status(500).json({
      error: 'Missing GEMINI_API_KEY environment variable in Vercel.'
    });
  }

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body || {};
    const query = typeof body.query === 'string' ? body.query.trim() : '';
    if (!query) {
      return res.status(400).json({ error: 'Query is required.' });
    }

    const rawMemories = Array.isArray(body.memories) ? body.memories.slice(0, 150) : [];
    const rawPlans = Array.isArray(body.plans) ? body.plans.slice(0, 80) : [];

    const validMemoryIds = new Set(rawMemories.map((m) => m && m.id).filter(Boolean));
    const validPlanIds = new Set(rawPlans.map((p) => p && p.id).filter(Boolean));

    const promptText = buildRetrievalPrompt(query, rawMemories, rawPlans);
    const { model, parsed } = await callGeminiWithFallback({ apiKey, promptText });
    const retrieved = normalizeRetrievalResult(parsed, validMemoryIds, validPlanIds);

    return res.status(200).json({
      ok: true,
      model,
      retrieved
    });
  } catch (err) {
    const safeMsg = sanitizeErrorMessage(err && err.message);
    console.error('[Defrag /api/retrieve] Error:', safeMsg);
    return res.status(500).json({
      error: safeMsg
    });
  }
};
