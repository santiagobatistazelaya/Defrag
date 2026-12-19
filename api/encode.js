// api/encode.js — Defrag 2.0 Cortical Encoding Endpoint
// Accepts audio (base64) or text in ANY language, extracts structured memory nodes & open plans,
// and discards audio immediately without storage.

const DEFAULT_SEGMENTS = [
  'Work',
  'Ideas',
  'People',
  'Learning',
  'Health',
  'Appointments',
  'Finance',
  'Personal'
];

const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
const PRIMARY_FAST_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.5-flash'];
const MODEL_CALL_TIMEOUT_MS = 14000;
const DISCOVERY_TIMEOUT_MS = 5000;
const DISCOVERY_CACHE_TTL_MS = 10 * 60 * 1000;

let cachedDiscoveredModels = null;
let cachedDiscoveredAt = 0;

function sanitizeErrorMessage(msg) {
  return String(msg || 'Encoding failed.').replace(/([?&]key=)[^&\s]+/gi, '$1[REDACTED]');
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

    // Prefer lowest-latency flash-lite first, then standard flash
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

function buildEncodingPrompt(segments) {
  const segmentList = segments.join(', ');
  return [
    'You are Defrag, a cognitive memory encoding engine modeling human memory (encoding, consolidation, retrieval).',
    '',
    'TASK:',
    '1. If audio is provided, transcribe the spoken words accurately in the EXACT language spoken (Spanish including Argentine/Rioplatense idioms, English, French, Portuguese, mixed languages, etc.). Do NOT translate the transcript.',
    '2. If text is provided, keep it as the transcript verbatim.',
    '3. Classify the memory into ONE primary semantic segment from this list: [' + segmentList + ']. Pick the closest match.',
    '4. Create a crisp, scannable short title (3 to 7 words) in the SAME language as the user input.',
    '5. Extract 2 to 5 atomic concept keywords/phrases (short, 1-3 words each, in the user input language) for synaptic linking.',
    '6. Extract any concrete OPEN PLANS / INTENTIONS / COMMITMENTS the user mentions wanting or needing to do (e.g., "send the contract to Steve before Friday", "book dentist Tuesday"). Keep each plan concise and in the user input language. If there are no actionable plans or commitments, return an empty array [].',
    '7. Estimate emotional_valence from -1.0 (stressed/negative) to 1.0 (calm/positive), and cognitive_load as "low", "medium", or "high".',
    '8. Detect the primary ISO 639-1 language code of the input (e.g., "es", "en", "fr", "pt").',
    '',
    'Return ONLY valid JSON matching the requested schema.'
  ].join('\n');
}

function buildResponseSchema(segments) {
  return {
    type: 'OBJECT',
    properties: {
      transcript: { type: 'STRING' },
      detected_language: { type: 'STRING' },
      segment: { type: 'STRING', enum: segments },
      title: { type: 'STRING' },
      concepts: {
        type: 'ARRAY',
        items: { type: 'STRING' }
      },
      open_plans: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: {
            text: { type: 'STRING' },
            timeframe: { type: 'STRING' }
          },
          required: ['text']
        }
      },
      emotional_valence: { type: 'NUMBER' },
      cognitive_load: { type: 'STRING', enum: ['low', 'medium', 'high'] }
    },
    required: [
      'transcript',
      'detected_language',
      'segment',
      'title',
      'concepts',
      'open_plans',
      'emotional_valence',
      'cognitive_load'
    ]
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

function normalizeEncodedMemory(parsed, fallbackText, segments) {
  const safeTranscript =
    (parsed && typeof parsed.transcript === 'string' && parsed.transcript.trim()) ||
    (fallbackText || '').trim();

  const rawSegment = parsed && typeof parsed.segment === 'string' ? parsed.segment.trim() : '';
  const matchedSegment =
    segments.find((s) => s.toLowerCase() === rawSegment.toLowerCase()) || 'Ideas';

  const rawConcepts = Array.isArray(parsed && parsed.concepts) ? parsed.concepts : [];
  const concepts = rawConcepts
    .map((c) => (typeof c === 'string' ? c.trim() : ''))
    .filter(Boolean)
    .slice(0, 6);

  const rawPlans = Array.isArray(parsed && parsed.open_plans) ? parsed.open_plans : [];
  const open_plans = rawPlans
    .map((p) => {
      if (typeof p === 'string' && p.trim()) {
        return { text: p.trim(), timeframe: '' };
      }
      if (p && typeof p.text === 'string' && p.text.trim()) {
        return {
          text: p.text.trim(),
          timeframe: typeof p.timeframe === 'string' ? p.timeframe.trim() : ''
        };
      }
      return null;
    })
    .filter(Boolean)
    .slice(0, 5);

  const valenceNum = Number(parsed && parsed.emotional_valence);
  const emotional_valence = Number.isFinite(valenceNum)
    ? Math.max(-1, Math.min(1, Math.round(valenceNum * 100) / 100))
    : 0;

  const validLoads = ['low', 'medium', 'high'];
  const cognitive_load = validLoads.includes(parsed && parsed.cognitive_load)
    ? parsed.cognitive_load
    : 'medium';

  const title =
    (parsed && typeof parsed.title === 'string' && parsed.title.trim()) ||
    safeTranscript.split(/\s+/).slice(0, 6).join(' ');

  const detected_language =
    (parsed && typeof parsed.detected_language === 'string' && parsed.detected_language.trim().toLowerCase().slice(0, 5)) ||
    'en';

  return {
    transcript: safeTranscript,
    detected_language,
    segment: matchedSegment,
    title,
    concepts: concepts.length ? concepts : [matchedSegment],
    open_plans,
    emotional_valence,
    cognitive_load,
    audio_discarded: true
  };
}

async function callGemini({ apiKey, model, parts, segments, useAdvancedConfig }) {
  const endpoint = GEMINI_API_BASE + '/' + encodeURIComponent(model) + ':generateContent';

  const generationConfig = {
    responseMimeType: 'application/json',
    maxOutputTokens: 1024
  };
  if (useAdvancedConfig) {
    generationConfig.responseSchema = buildResponseSchema(segments);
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
        contents: [{ role: 'user', parts }],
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

async function tryModel(apiKey, model, parts, segments) {
  try {
    const parsed = await callGemini({ apiKey, model, parts, segments, useAdvancedConfig: true });
    return { model, parsed };
  } catch (firstErr) {
    if (firstErr.status === 400 && !isRetryableModelError(firstErr)) {
      const parsed = await callGemini({ apiKey, model, parts, segments, useAdvancedConfig: false });
      return { model, parsed };
    }
    throw firstErr;
  }
}

async function callGeminiWithFallback({ apiKey, parts, segments }) {
  const tried = new Set();
  let lastErr = null;

  // Fast path: try primary low-latency model immediately without an extra discovery round-trip
  for (const model of PRIMARY_FAST_MODELS) {
    tried.add(model);
    try {
      return await tryModel(apiKey, model, parts, segments);
    } catch (err) {
      lastErr = err;
      if (!isRetryableModelError(err)) throw err;
    }
  }

  // Fallback path: dynamically discover active models (cached) and try remaining newest Flash candidates
  const discovered = await discoverGeminiModels(apiKey);
  for (const model of discovered) {
    if (tried.has(model)) continue;
    tried.add(model);
    try {
      return await tryModel(apiKey, model, parts, segments);
    } catch (err) {
      lastErr = err;
      if (!isRetryableModelError(err)) throw err;
    }
  }

  throw lastErr || new Error('No compatible Gemini Flash model available.');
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
    const mode = body.mode === 'audio' ? 'audio' : 'text';
    const rawText = typeof body.text === 'string' ? body.text.trim() : '';
    let audioBase64 = typeof body.audioBase64 === 'string' ? body.audioBase64.trim() : '';
    const mimeType =
      typeof body.mimeType === 'string' && /^audio\/[a-z0-9.+-]+/i.test(body.mimeType)
        ? body.mimeType.split(';')[0].trim()
        : 'audio/webm';

    const customSegments = Array.isArray(body.segments)
      ? body.segments.filter((s) => typeof s === 'string' && s.trim()).map((s) => s.trim())
      : [];
    const segments = customSegments.length ? customSegments : DEFAULT_SEGMENTS;

    if (mode === 'text' && !rawText) {
      return res.status(400).json({ error: 'Text input is required.' });
    }
    if (mode === 'audio' && !audioBase64) {
      return res.status(400).json({ error: 'Audio payload is required.' });
    }

    if (audioBase64.includes(',')) {
      audioBase64 = audioBase64.split(',').pop();
    }

    if (audioBase64.length > 6000000) {
      return res.status(413).json({
        error: 'Audio clip is too long. Keep voice notes under 90 seconds.'
      });
    }

    const parts = [{ text: buildEncodingPrompt(segments) }];
    if (mode === 'audio') {
      parts.push({
        inlineData: {
          mimeType,
          data: audioBase64
        }
      });
    } else {
      parts.push({
        text: 'USER INPUT TO ENCODE:\n"""\n' + rawText + '\n"""'
      });
    }

    const { model, parsed } = await callGeminiWithFallback({
      apiKey,
      parts,
      segments
    });

    // Explicitly drop audio reference from memory immediately after transcription
    audioBase64 = '';
    parts.length = 0;

    const encoded = normalizeEncodedMemory(parsed, rawText, segments);
    return res.status(200).json({
      ok: true,
      model,
      encoded
    });
  } catch (err) {
    const safeMsg = sanitizeErrorMessage(err && err.message);
    console.error('[Defrag /api/encode] Error:', safeMsg);
    return res.status(500).json({
      error: safeMsg
    });
  }
};
