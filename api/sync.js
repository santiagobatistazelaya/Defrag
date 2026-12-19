// api/sync.js — Defrag 2.0 Private Cloud Vault Proxy (Supabase PostgREST + PIN Auth)
const crypto = require('crypto');

function sendJson(res, status, payload) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(payload));
}

function timingSafeMatch(a, b) {
  const hashA = crypto.createHash('sha256').update(String(a || '')).digest();
  const hashB = crypto.createHash('sha256').update(String(b || '')).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

function getSupabaseConfig() {
  const rawUrl = (process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const vaultPin = (process.env.DEFRAG_VAULT_PIN || '').trim();
  return { rawUrl, serviceKey, vaultPin };
}

function buildSupabaseHeaders(serviceKey, extra) {
  const headers = {
    apikey: serviceKey,
    'Content-Type': 'application/json'
  };
  // Legacy service_role keys are JWTs (start with "eyJ") and accept Bearer auth.
  // New Supabase Secret keys ("sb_secret_...") authenticate via the apikey header alone.
  if (serviceKey.startsWith('eyJ')) {
    headers.Authorization = 'Bearer ' + serviceKey;
  }
  if (extra && typeof extra === 'object') {
    Object.assign(headers, extra);
  }
  return headers;
}

function sanitizeError(msg, secrets) {
  let out = String(msg || 'Cloud sync error');
  for (const s of secrets) {
    if (s && s.length >= 6) {
      out = out.split(s).join('[redacted]');
    }
  }
  return out.slice(0, 220);
}

function toDbMemory(m) {
  const now = Date.now();
  const createdAt = Number.isFinite(Number(m.createdAt)) ? Math.floor(Number(m.createdAt)) : now;
  const updatedAt = Number.isFinite(Number(m.updatedAt)) ? Math.floor(Number(m.updatedAt)) : createdAt;
  return {
    id: String(m.id || ''),
    created_at: createdAt,
    updated_at: updatedAt,
    segment: String(m.segment || 'Ideas'),
    title: String(m.title || 'Encoded trace'),
    transcript: String(m.transcript || ''),
    detected_language: String(m.detected_language || 'en'),
    concepts: Array.isArray(m.concepts) ? m.concepts.map((c) => String(c)) : [],
    emotional_valence: Number.isFinite(Number(m.emotional_valence)) ? Number(m.emotional_valence) : 0,
    cognitive_load: String(m.cognitive_load || 'medium'),
    source: String(m.source || 'text')
  };
}

function fromDbMemory(row) {
  const createdAt = Number(row.created_at) || Date.now();
  return {
    id: String(row.id),
    createdAt,
    updatedAt: Number(row.updated_at) || createdAt,
    segment: String(row.segment || 'Ideas'),
    title: String(row.title || 'Encoded trace'),
    transcript: String(row.transcript || ''),
    detected_language: String(row.detected_language || 'en'),
    concepts: Array.isArray(row.concepts) ? row.concepts : [],
    emotional_valence: Number.isFinite(Number(row.emotional_valence)) ? Number(row.emotional_valence) : 0,
    cognitive_load: String(row.cognitive_load || 'medium'),
    source: String(row.source || 'text')
  };
}

function toDbPlan(p) {
  const now = Date.now();
  const createdAt = Number.isFinite(Number(p.createdAt)) ? Math.floor(Number(p.createdAt)) : now;
  const completedAt = p.completedAt != null && Number.isFinite(Number(p.completedAt))
    ? Math.floor(Number(p.completedAt))
    : null;
  const updatedAt = Number.isFinite(Number(p.updatedAt))
    ? Math.floor(Number(p.updatedAt))
    : (completedAt || createdAt);
  return {
    id: String(p.id || ''),
    memory_id: String(p.memoryId || ''),
    segment: String(p.segment || 'Ideas'),
    text: String(p.text || ''),
    timeframe: String(p.timeframe || ''),
    created_at: createdAt,
    updated_at: updatedAt,
    status: String(p.status || 'open'),
    completed_at: completedAt
  };
}

function fromDbPlan(row) {
  const createdAt = Number(row.created_at) || Date.now();
  const completedAt = row.completed_at != null ? Number(row.completed_at) : null;
  return {
    id: String(row.id),
    memoryId: String(row.memory_id || ''),
    segment: String(row.segment || 'Ideas'),
    text: String(row.text || ''),
    timeframe: String(row.timeframe || ''),
    createdAt,
    updatedAt: Number(row.updated_at) || completedAt || createdAt,
    status: String(row.status || 'open'),
    completedAt
  };
}

async function supabaseFetch(url, options, secrets) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 14000);
  try {
    const res = await fetch(url, Object.assign({}, options, { signal: controller.signal }));
    const text = await res.text();
    let json = null;
    if (text) {
      try {
        json = JSON.parse(text);
      } catch {
        json = null;
      }
    }
    if (!res.ok) {
      const detail = (json && (json.message || json.error || json.hint)) || text || ('HTTP ' + res.status);
      const err = new Error(sanitizeError('Supabase error (' + res.status + '): ' + detail, secrets));
      err.status = res.status;
      throw err;
    }
    return json;
  } finally {
    clearTimeout(timer);
  }
}

async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 4 * 1024 * 1024) {
        reject(new Error('Payload too large'));
      }
    });
    req.on('end', () => {
      if (!raw.trim()) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

module.exports = async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }

  const { rawUrl, serviceKey, vaultPin } = getSupabaseConfig();
  const secrets = [serviceKey, vaultPin];

  if (!rawUrl || !serviceKey || !vaultPin) {
    return sendJson(res, 503, {
      ok: false,
      error: 'Cloud sync is not configured on this server.'
    });
  }

  const providedPin = String(req.headers['x-defrag-pin'] || '').trim();
  if (!providedPin || !timingSafeMatch(providedPin, vaultPin)) {
    return sendJson(res, 401, {
      ok: false,
      error: 'Invalid vault PIN.'
    });
  }

  try {
    if (req.method === 'GET') {
      const memUrl = rawUrl + '/rest/v1/defrag_memories?select=*&order=created_at.desc';
      const planUrl = rawUrl + '/rest/v1/defrag_plans?select=*&order=created_at.desc';
      const headers = buildSupabaseHeaders(serviceKey);

      const [memRows, planRows] = await Promise.all([
        supabaseFetch(memUrl, { method: 'GET', headers }, secrets),
        supabaseFetch(planUrl, { method: 'GET', headers }, secrets)
      ]);

      return sendJson(res, 200, {
        ok: true,
        memories: Array.isArray(memRows) ? memRows.map(fromDbMemory) : [],
        plans: Array.isArray(planRows) ? planRows.map(fromDbPlan) : [],
        serverTime: Date.now()
      });
    }

    if (req.method === 'POST') {
      const body = await readBody(req);
      const action = String(body.action || 'upsert');

      if (action === 'upsert') {
        const memList = Array.isArray(body.memories)
          ? body.memories.filter((m) => m && m.id).map(toDbMemory)
          : [];
        const planList = Array.isArray(body.plans)
          ? body.plans.filter((p) => p && p.id).map(toDbPlan)
          : [];

        const headers = buildSupabaseHeaders(serviceKey, {
          Prefer: 'resolution=merge-duplicates,return=minimal'
        });

        if (memList.length > 0) {
          const memUrl = rawUrl + '/rest/v1/defrag_memories?on_conflict=id';
          await supabaseFetch(memUrl, {
            method: 'POST',
            headers,
            body: JSON.stringify(memList)
          }, secrets);
        }

        if (planList.length > 0) {
          const planUrl = rawUrl + '/rest/v1/defrag_plans?on_conflict=id';
          await supabaseFetch(planUrl, {
            method: 'POST',
            headers,
            body: JSON.stringify(planList)
          }, secrets);
        }

        return sendJson(res, 200, {
          ok: true,
          upsertedMemories: memList.length,
          upsertedPlans: planList.length,
          serverTime: Date.now()
        });
      }

      if (action === 'delete_memory') {
        const memoryId = String(body.memoryId || '').trim();
        if (!memoryId) {
          return sendJson(res, 400, { ok: false, error: 'Missing memoryId.' });
        }
        const encId = encodeURIComponent(memoryId);
        const headers = buildSupabaseHeaders(serviceKey, { Prefer: 'return=minimal' });

        await supabaseFetch(rawUrl + '/rest/v1/defrag_plans?memory_id=eq.' + encId, {
          method: 'DELETE',
          headers
        }, secrets);

        await supabaseFetch(rawUrl + '/rest/v1/defrag_memories?id=eq.' + encId, {
          method: 'DELETE',
          headers
        }, secrets);

        return sendJson(res, 200, { ok: true, deletedMemoryId: memoryId, serverTime: Date.now() });
      }

      if (action === 'clear_all') {
        const headers = buildSupabaseHeaders(serviceKey, { Prefer: 'return=minimal' });
        await supabaseFetch(rawUrl + '/rest/v1/defrag_plans?id=not.is.null', {
          method: 'DELETE',
          headers
        }, secrets);
        await supabaseFetch(rawUrl + '/rest/v1/defrag_memories?id=not.is.null', {
          method: 'DELETE',
          headers
        }, secrets);
        return sendJson(res, 200, { ok: true, cleared: true, serverTime: Date.now() });
      }

      return sendJson(res, 400, { ok: false, error: 'Unsupported sync action.' });
    }

    return sendJson(res, 405, { ok: false, error: 'Method not allowed.' });
  } catch (err) {
    return sendJson(res, err.status === 401 ? 401 : 500, {
      ok: false,
      error: sanitizeError(err.message || 'Cloud sync failed.', secrets)
    });
  }
};
