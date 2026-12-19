// engine/memory-store.js — Defrag 2.0 Local-First Cortical Storage (IndexedDB + Private Cloud Sync)
(function (global) {
  'use strict';

  const DB_NAME = 'defrag_cortical_db_v1';
  const DB_VERSION = 1;
  const STORE_MEMORIES = 'memories';
  const STORE_PLANS = 'plans';
  const PIN_STORAGE_KEY = 'defrag_cloud_vault_pin';

  const SEGMENTS = [
    { id: 'Work', color: '#4f86f7', accent: '#7dd3fc' },
    { id: 'Ideas', color: '#7c5cff', accent: '#c4b5fd' },
    { id: 'People', color: '#38bdf8', accent: '#a5f3fc' },
    { id: 'Learning', color: '#5eead4', accent: '#99f6e4' },
    { id: 'Health', color: '#34d399', accent: '#a7f3d0' },
    { id: 'Appointments', color: '#6366f1', accent: '#a5b4fc' },
    { id: 'Finance', color: '#818cf8', accent: '#c7d2fe' },
    { id: 'Personal', color: '#60a5fa', accent: '#bae6fd' }
  ];

  function uid(prefix) {
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  }

  function daysAgo(days, hourOffset = 0) {
    return Date.now() - days * 86400000 - hourOffset * 3600000;
  }

  function isSampleId(id) {
    return typeof id === 'string' && (/^mem_s\d+$/.test(id) || /^plan_s\d+$/.test(id));
  }

  function buildSampleData() {
    const memories = [
      {
        id: 'mem_s01',
        createdAt: daysAgo(13, 2),
        segment: 'Work',
        title: 'Landing page friction audit',
        transcript: 'Reviewed the Linear Talk to Sales page. The form asks for work email without explaining who replies or what happens in the first call.',
        detected_language: 'en',
        concepts: ['CRO', 'Friction', 'Expectation setting', 'B2B form'],
        emotional_valence: 0.35,
        cognitive_load: 'medium',
        source: 'voice'
      },
      {
        id: 'mem_s02',
        createdAt: daysAgo(12, 5),
        segment: 'Ideas',
        title: 'Cortical memory graph metaphor',
        transcript: 'What if everyday thoughts were mapped as spines on dendrites instead of folders? Open commitments could glow at the axon terminals until closed.',
        detected_language: 'en',
        concepts: ['Dendritic spines', 'Memory graph', 'Open loops', 'Visual UI'],
        emotional_valence: 0.78,
        cognitive_load: 'high',
        source: 'voice'
      },
      {
        id: 'mem_s03',
        createdAt: daysAgo(11, 1),
        segment: 'Learning',
        title: 'Hippocampal replay during sleep',
        transcript: 'The hippocampus replays day-time episodic traces during slow-wave sleep to consolidate them into neocortical semantic networks.',
        detected_language: 'en',
        concepts: ['Hippocampus', 'Consolidation', 'Sleep', 'Episodic memory'],
        emotional_valence: 0.62,
        cognitive_load: 'medium',
        source: 'text'
      },
      {
        id: 'mem_s04',
        createdAt: daysAgo(10, 4),
        segment: 'People',
        title: 'Percute Sales feedback on testing',
        transcript: 'Percute Sales pointed out a real experimental flaw: isolate one variable at a time and track downstream call show-up rate, not just form submits.',
        detected_language: 'en',
        concepts: ['Single variable', 'Show-up rate', 'GA4', 'A/B testing'],
        emotional_valence: 0.7,
        cognitive_load: 'medium',
        source: 'voice'
      },
      {
        id: 'mem_s05',
        createdAt: daysAgo(9, 3),
        segment: 'Health',
        title: 'Consistent training week',
        transcript: 'Legs twice a week is the first routine I have actually kept for a full month without skipping.',
        detected_language: 'en',
        concepts: ['Training', 'Consistency', 'Habit loop'],
        emotional_valence: 0.82,
        cognitive_load: 'low',
        source: 'voice'
      },
      {
        id: 'mem_s06',
        createdAt: daysAgo(8, 2),
        segment: 'Finance',
        title: 'Subscriptions audit',
        transcript: 'Three subscriptions I do not actively use add up to a full gym membership. Need to cancel the old cloud storage tier before the next billing cycle.',
        detected_language: 'en',
        concepts: ['Subscriptions', 'Burn rate', 'Audit'],
        emotional_valence: -0.25,
        cognitive_load: 'low',
        source: 'text'
      },
      {
        id: 'mem_s07',
        createdAt: daysAgo(7, 6),
        segment: 'Appointments',
        title: 'Dentist and car checkup',
        transcript: 'Dentist on Tuesday at ten. Also need to check the front brake pads before driving out of town next weekend.',
        detected_language: 'en',
        concepts: ['Dentist', 'Brake pads', 'Schedule'],
        emotional_valence: -0.1,
        cognitive_load: 'medium',
        source: 'voice'
      },
      {
        id: 'mem_s08',
        createdAt: daysAgo(6, 1),
        segment: 'Work',
        title: 'Remote CRO portfolio positioning',
        transcript: 'Stop listing generic skills. Lead with verifiable teardowns, live shipped tools, and honest reflections on what broke and how it was fixed.',
        detected_language: 'en',
        concepts: ['Portfolio', 'Remote CRO', 'Teardowns', 'Signal'],
        emotional_valence: 0.65,
        cognitive_load: 'medium',
        source: 'voice'
      },
      {
        id: 'mem_s09',
        createdAt: daysAgo(5, 3),
        segment: 'Ideas',
        title: 'Zero-retention voice privacy',
        transcript: 'Only transcribe and extract structure, then discard the raw audio buffer immediately. Users should trust their second brain with unfiltered intent.',
        detected_language: 'en',
        concepts: ['Privacy', 'Audio discard', 'Local-first', 'Trust'],
        emotional_valence: 0.72,
        cognitive_load: 'medium',
        source: 'voice'
      },
      {
        id: 'mem_s10',
        createdAt: daysAgo(4, 2),
        segment: 'Learning',
        title: 'Zeigarnik effect and open loops',
        transcript: 'Unfinished commitments consume active working memory. Externalizing an open plan into a trusted retrieval system measurably drops cognitive tension.',
        detected_language: 'en',
        concepts: ['Zeigarnik effect', 'Working memory', 'Cognitive load'],
        emotional_valence: 0.55,
        cognitive_load: 'medium',
        source: 'text'
      },
      {
        id: 'mem_s11',
        createdAt: daysAgo(3, 5),
        segment: 'People',
        title: 'Catch up with Marco on AI stack',
        transcript: 'Marco mentioned moving his prototypes from raw localStorage to IndexedDB plus pgvector when semantic retrieval grows past 500 entries.',
        detected_language: 'en',
        concepts: ['IndexedDB', 'pgvector', 'Semantic search', 'Architecture'],
        emotional_valence: 0.48,
        cognitive_load: 'medium',
        source: 'voice'
      },
      {
        id: 'mem_s12',
        createdAt: daysAgo(2, 4),
        segment: 'Personal',
        title: 'Quiet morning routine',
        transcript: 'Keeping the phone out of reach for the first 45 minutes of the day completely changes my focus depth for coding.',
        detected_language: 'en',
        concepts: ['Focus', 'Morning routine', 'Attention'],
        emotional_valence: 0.85,
        cognitive_load: 'low',
        source: 'voice'
      },
      {
        id: 'mem_s13',
        createdAt: daysAgo(1, 3),
        segment: 'Ideas',
        title: 'Bilingual voice, English HUD',
        transcript: 'Quiero poder hablar en español natural con mis modismos y que el sistema lo entienda perfecto, pero mantener la interfaz limpia en inglés.',
        detected_language: 'es',
        concepts: ['Voz multilingüe', 'Interfaz EN', 'Captura natural'],
        emotional_valence: 0.8,
        cognitive_load: 'low',
        source: 'voice'
      },
      {
        id: 'mem_s14',
        createdAt: daysAgo(0, 2),
        segment: 'Work',
        title: 'Ship Defrag 2.0 milestone one',
        transcript: 'Focus on rock-solid 3D neuron rendering, instant voice encoding, and clean open-plan tracking before adding secondary analytics.',
        detected_language: 'en',
        concepts: ['Milestone 1', '3D Neuron', 'Shipping', 'Discipline'],
        emotional_valence: 0.76,
        cognitive_load: 'medium',
        source: 'text'
      }
    ].map((m) => Object.assign({}, m, { updatedAt: m.createdAt }));

    const plans = [
      {
        id: 'plan_s01',
        memoryId: 'mem_s01',
        segment: 'Work',
        text: 'Publish follow-up breakdown showing single-variable A/B hypothesis on LinkedIn',
        timeframe: 'This week',
        createdAt: daysAgo(13, 2),
        status: 'open',
        completedAt: null
      },
      {
        id: 'plan_s02',
        memoryId: 'mem_s06',
        segment: 'Finance',
        text: 'Cancel unused cloud storage subscription before renewal date',
        timeframe: 'Before Friday',
        createdAt: daysAgo(8, 2),
        status: 'open',
        completedAt: null
      },
      {
        id: 'plan_s03',
        memoryId: 'mem_s07',
        segment: 'Appointments',
        text: 'Confirm dentist appointment for Tuesday at 10:00',
        timeframe: 'Tuesday 10:00',
        createdAt: daysAgo(7, 6),
        status: 'open',
        completedAt: null
      },
      {
        id: 'plan_s04',
        memoryId: 'mem_s07',
        segment: 'Appointments',
        text: 'Have front brake pads inspected before the weekend trip',
        timeframe: 'Before weekend',
        createdAt: daysAgo(7, 5),
        status: 'open',
        completedAt: null
      },
      {
        id: 'plan_s05',
        memoryId: 'mem_s11',
        segment: 'People',
        text: 'Send Defrag 2.0 live link to Marco for architecture feedback',
        timeframe: 'Next week',
        createdAt: daysAgo(3, 5),
        status: 'open',
        completedAt: null
      },
      {
        id: 'plan_s06',
        memoryId: 'mem_s14',
        segment: 'Work',
        text: 'Record a 20-second demo clip of live voice sprouting on the neuron',
        timeframe: 'After deploy',
        createdAt: daysAgo(0, 2),
        status: 'open',
        completedAt: null
      }
    ].map((p) => Object.assign({}, p, { updatedAt: p.createdAt }));

    return { memories, plans };
  }

  function openDB() {
    return new Promise((resolve, reject) => {
      if (typeof indexedDB === 'undefined') {
        reject(new Error('IndexedDB unavailable'));
        return;
      }
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains(STORE_MEMORIES)) {
          const memStore = db.createObjectStore(STORE_MEMORIES, { keyPath: 'id' });
          memStore.createIndex('createdAt', 'createdAt', { unique: false });
          memStore.createIndex('segment', 'segment', { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE_PLANS)) {
          const planStore = db.createObjectStore(STORE_PLANS, { keyPath: 'id' });
          planStore.createIndex('status', 'status', { unique: false });
          planStore.createIndex('createdAt', 'createdAt', { unique: false });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('Failed to open IndexedDB'));
    });
  }

  function getAll(db, storeName) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readonly');
      const store = tx.objectStore(storeName);
      const req = store.getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
  }

  function putItem(db, storeName, item) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      const store = tx.objectStore(storeName);
      const req = store.put(item);
      req.onsuccess = () => resolve(item);
      req.onerror = () => reject(req.error);
    });
  }

  function deleteItem(db, storeName, id) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      const store = tx.objectStore(storeName);
      const req = store.delete(id);
      req.onsuccess = () => resolve(true);
      req.onerror = () => reject(req.error);
    });
  }

  function clearStore(db, storeName) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      const store = tx.objectStore(storeName);
      const req = store.clear();
      req.onsuccess = () => resolve(true);
      req.onerror = () => reject(req.error);
    });
  }

  function itemUpdatedAt(item) {
    if (!item) return 0;
    return Number(item.updatedAt) || Number(item.completedAt) || Number(item.createdAt) || 0;
  }

  class CorticalMemoryStore {
    constructor() {
      this.db = null;
      this.memories = [];
      this.plans = [];
      this.useFallback = false;
      this.cloudPin = this._readSavedPin();
      this.syncStatus = {
        connected: Boolean(this.cloudPin),
        state: this.cloudPin ? 'idle' : 'local',
        lastSyncedAt: null,
        error: null
      };
      this._syncListeners = [];
    }

    _readSavedPin() {
      try {
        if (typeof localStorage === 'undefined') return '';
        return (localStorage.getItem(PIN_STORAGE_KEY) || '').trim();
      } catch {
        return '';
      }
    }

    _savePin(pin) {
      this.cloudPin = String(pin || '').trim();
      try {
        if (typeof localStorage !== 'undefined') {
          if (this.cloudPin) localStorage.setItem(PIN_STORAGE_KEY, this.cloudPin);
          else localStorage.removeItem(PIN_STORAGE_KEY);
        }
      } catch {
        // ignore storage errors
      }
    }

    isCloudConnected() {
      return Boolean(this.cloudPin);
    }

    getCloudStatus() {
      return Object.assign({}, this.syncStatus);
    }

    onSyncStatus(cb) {
      if (typeof cb === 'function') {
        this._syncListeners.push(cb);
        cb(this.getCloudStatus());
      }
    }

    _emitSyncStatus(patch) {
      this.syncStatus = Object.assign({}, this.syncStatus, patch, {
        connected: Boolean(this.cloudPin)
      });
      const snapshot = this.getCloudStatus();
      for (const cb of this._syncListeners) {
        try {
          cb(snapshot);
        } catch {
          // ignore listener errors
        }
      }
    }

    async init() {
      try {
        this.db = await openDB();
        this.memories = await getAll(this.db, STORE_MEMORIES);
        this.plans = await getAll(this.db, STORE_PLANS);
      } catch (err) {
        console.warn('[Defrag] IndexedDB fallback to localStorage:', err.message);
        this.useFallback = true;
        this._loadFallback();
      }

      const seededFlag = typeof localStorage !== 'undefined' && localStorage.getItem('defrag_v2_seeded');
      if (this.memories.length === 0 && !seededFlag) {
        await this.loadSampleMind({ skipCloud: true });
        if (typeof localStorage !== 'undefined') localStorage.setItem('defrag_v2_seeded', '1');
      }

      this._sortInMemory();
      return { memories: this.memories, plans: this.plans };
    }

    _sortInMemory() {
      this.memories.sort((a, b) => b.createdAt - a.createdAt);
      this.plans.sort((a, b) => b.createdAt - a.createdAt);
    }

    _loadFallback() {
      try {
        const raw = localStorage.getItem('defrag_v2_fallback_store');
        if (raw) {
          const parsed = JSON.parse(raw);
          this.memories = Array.isArray(parsed.memories) ? parsed.memories : [];
          this.plans = Array.isArray(parsed.plans) ? parsed.plans : [];
        }
      } catch {
        this.memories = [];
        this.plans = [];
      }
    }

    _saveFallback() {
      if (!this.useFallback) return;
      try {
        localStorage.setItem(
          'defrag_v2_fallback_store',
          JSON.stringify({ memories: this.memories, plans: this.plans })
        );
      } catch {
        // ignore quota errors
      }
    }

    async _persistAllLocal() {
      if (!this.useFallback && this.db) {
        await clearStore(this.db, STORE_MEMORIES);
        await clearStore(this.db, STORE_PLANS);
        for (const m of this.memories) {
          await putItem(this.db, STORE_MEMORIES, m);
        }
        for (const p of this.plans) {
          await putItem(this.db, STORE_PLANS, p);
        }
      }
      this._saveFallback();
    }

    async _cloudRequest(method, body, pinOverride) {
      const pin = String(pinOverride !== undefined ? pinOverride : this.cloudPin).trim();
      if (!pin) throw new Error('Missing vault PIN.');
      const opts = {
        method,
        headers: {
          'Content-Type': 'application/json',
          'x-defrag-pin': pin
        }
      };
      if (body !== undefined && method !== 'GET') {
        opts.body = JSON.stringify(body);
      }
      const res = await fetch('/api/sync', opts);
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        const err = new Error(data.error || ('HTTP ' + res.status));
        err.status = res.status;
        throw err;
      }
      return data;
    }

    _pushInBackground(payload) {
      if (!this.cloudPin) return;
      this._emitSyncStatus({ state: 'syncing', error: null });
      this._cloudRequest('POST', payload)
        .then(() => {
          this._emitSyncStatus({ state: 'synced', lastSyncedAt: Date.now(), error: null });
        })
        .catch((err) => {
          this._emitSyncStatus({ state: 'error', error: err.message || 'Sync error' });
        });
    }

    disconnectCloud() {
      this._savePin('');
      this._emitSyncStatus({ state: 'local', lastSyncedAt: null, error: null });
    }

    async connectAndSync(pin) {
      const cleanPin = String(pin || '').trim();
      if (!cleanPin) throw new Error('Enter your vault PIN.');
      const result = await this.syncNow(cleanPin);
      this._savePin(cleanPin);
      this._emitSyncStatus({ state: 'synced', lastSyncedAt: Date.now(), error: null });
      return result;
    }

    async syncNow(pinOverride) {
      const activePin = String(pinOverride !== undefined ? pinOverride : this.cloudPin).trim();
      if (!activePin) {
        this._emitSyncStatus({ state: 'local', error: null });
        return { changed: false, memories: this.memories.length, plans: this.plans.length };
      }

      this._emitSyncStatus({ state: 'syncing', error: null });
      try {
        const remote = await this._cloudRequest('GET', undefined, activePin);
        const remoteMemories = Array.isArray(remote.memories) ? remote.memories : [];
        const remotePlans = Array.isArray(remote.plans) ? remote.plans : [];

        const localOnlySample =
          this.memories.length > 0 &&
          this.memories.every((m) => isSampleId(m.id)) &&
          this.plans.every((p) => isSampleId(p.id));

        const remoteHasData = remoteMemories.length > 0 || remotePlans.length > 0;

        let mergedMemories = [];
        let mergedPlans = [];
        let toPushMemories = [];
        let toPushPlans = [];
        let localChanged = false;

        if (remoteHasData && localOnlySample) {
          // Fresh device connecting to an existing cloud vault: replace default sample mind with cloud data
          mergedMemories = remoteMemories.slice();
          mergedPlans = remotePlans.slice();
          localChanged = true;
        } else {
          // Bidirectional merge by ID using updatedAt
          const memMap = new Map();
          for (const rm of remoteMemories) {
            memMap.set(rm.id, rm);
          }
          for (const lm of this.memories) {
            const existing = memMap.get(lm.id);
            if (!existing) {
              memMap.set(lm.id, lm);
              toPushMemories.push(lm);
            } else if (itemUpdatedAt(lm) > itemUpdatedAt(existing)) {
              memMap.set(lm.id, lm);
              toPushMemories.push(lm);
            }
          }
          mergedMemories = Array.from(memMap.values());

          const planMap = new Map();
          for (const rp of remotePlans) {
            planMap.set(rp.id, rp);
          }
          for (const lp of this.plans) {
            const existing = planMap.get(lp.id);
            if (!existing) {
              planMap.set(lp.id, lp);
              toPushPlans.push(lp);
            } else if (itemUpdatedAt(lp) > itemUpdatedAt(existing)) {
              planMap.set(lp.id, lp);
              toPushPlans.push(lp);
            }
          }
          mergedPlans = Array.from(planMap.values());

          if (
            mergedMemories.length !== this.memories.length ||
            mergedPlans.length !== this.plans.length ||
            remoteHasData
          ) {
            localChanged = true;
          }
        }

        if (localChanged) {
          this.memories = mergedMemories;
          this.plans = mergedPlans;
          this._sortInMemory();
          await this._persistAllLocal();
          if (typeof localStorage !== 'undefined') localStorage.setItem('defrag_v2_seeded', '1');
        }

        if (toPushMemories.length > 0 || toPushPlans.length > 0) {
          await this._cloudRequest(
            'POST',
            { action: 'upsert', memories: toPushMemories, plans: toPushPlans },
            activePin
          );
        }

        this._emitSyncStatus({ state: 'synced', lastSyncedAt: Date.now(), error: null });
        return {
          changed: localChanged,
          pushedMemories: toPushMemories.length,
          pushedPlans: toPushPlans.length,
          memories: this.memories.length,
          plans: this.plans.length
        };
      } catch (err) {
        this._emitSyncStatus({ state: 'error', error: err.message || 'Sync failed.' });
        throw err;
      }
    }

    async addEncodedMemory(encoded, source = 'voice') {
      const now = Date.now();
      const memory = {
        id: uid('mem'),
        createdAt: now,
        updatedAt: now,
        segment: encoded.segment || 'Ideas',
        title: encoded.title || 'Encoded trace',
        transcript: encoded.transcript || '',
        detected_language: encoded.detected_language || 'en',
        concepts: Array.isArray(encoded.concepts) ? encoded.concepts : [],
        emotional_valence: Number.isFinite(encoded.emotional_valence) ? encoded.emotional_valence : 0,
        cognitive_load: encoded.cognitive_load || 'medium',
        source
      };

      const createdPlans = [];
      const incomingPlans = Array.isArray(encoded.open_plans) ? encoded.open_plans : [];
      for (const p of incomingPlans) {
        if (!p || !p.text) continue;
        createdPlans.push({
          id: uid('plan'),
          memoryId: memory.id,
          segment: memory.segment,
          text: p.text,
          timeframe: p.timeframe || '',
          createdAt: now,
          updatedAt: now,
          status: 'open',
          completedAt: null
        });
      }

      if (!this.useFallback && this.db) {
        await putItem(this.db, STORE_MEMORIES, memory);
        for (const plan of createdPlans) {
          await putItem(this.db, STORE_PLANS, plan);
        }
      }

      this.memories.unshift(memory);
      for (const plan of createdPlans) {
        this.plans.unshift(plan);
      }
      this._sortInMemory();
      this._saveFallback();

      this._pushInBackground({
        action: 'upsert',
        memories: [memory],
        plans: createdPlans
      });

      return { memory, plans: createdPlans };
    }

    async setPlanStatus(planId, status) {
      const plan = this.plans.find((p) => p.id === planId);
      if (!plan) return null;
      const now = Date.now();
      plan.status = status;
      plan.completedAt = status === 'done' ? now : null;
      plan.updatedAt = now;
      if (!this.useFallback && this.db) {
        await putItem(this.db, STORE_PLANS, plan);
      }
      this._saveFallback();

      this._pushInBackground({
        action: 'upsert',
        memories: [],
        plans: [plan]
      });

      return plan;
    }

    async deleteMemory(memoryId) {
      this.memories = this.memories.filter((m) => m.id !== memoryId);
      const orphanPlans = this.plans.filter((p) => p.memoryId === memoryId);
      this.plans = this.plans.filter((p) => p.memoryId !== memoryId);
      if (!this.useFallback && this.db) {
        await deleteItem(this.db, STORE_MEMORIES, memoryId);
        for (const p of orphanPlans) {
          await deleteItem(this.db, STORE_PLANS, p.id);
        }
      }
      this._saveFallback();

      this._pushInBackground({
        action: 'delete_memory',
        memoryId
      });
    }

    async clearAll(opts = {}) {
      this.memories = [];
      this.plans = [];
      if (!this.useFallback && this.db) {
        await clearStore(this.db, STORE_MEMORIES);
        await clearStore(this.db, STORE_PLANS);
      }
      this._saveFallback();
      if (typeof localStorage !== 'undefined') localStorage.setItem('defrag_v2_seeded', '1');

      if (!opts.skipCloud) {
        this._pushInBackground({ action: 'clear_all' });
      }
    }

    async loadSampleMind(opts = {}) {
      await this.clearAll({ skipCloud: true });
      const sample = buildSampleData();
      this.memories = sample.memories;
      this.plans = sample.plans;
      await this._persistAllLocal();
      this._sortInMemory();

      if (!opts.skipCloud && this.cloudPin) {
        this._emitSyncStatus({ state: 'syncing', error: null });
        this._cloudRequest('POST', { action: 'clear_all' })
          .then(() =>
            this._cloudRequest('POST', {
              action: 'upsert',
              memories: this.memories,
              plans: this.plans
            })
          )
          .then(() => this._emitSyncStatus({ state: 'synced', lastSyncedAt: Date.now(), error: null }))
          .catch((err) => this._emitSyncStatus({ state: 'error', error: err.message || 'Sync failed.' }));
      }

      return { memories: this.memories, plans: this.plans };
    }

    exportSnapshot() {
      return JSON.stringify(
        {
          app: 'Defrag',
          version: '2.0',
          exportedAt: new Date().toISOString(),
          memories: this.memories,
          plans: this.plans
        },
        null,
        2
      );
    }

    async importSnapshot(jsonString) {
      const parsed = JSON.parse(jsonString);
      if (!Array.isArray(parsed.memories) || !Array.isArray(parsed.plans)) {
        throw new Error('Invalid Defrag backup file.');
      }
      await this.clearAll({ skipCloud: true });
      this.memories = parsed.memories.map((m) => Object.assign({}, m, { updatedAt: itemUpdatedAt(m) || Date.now() }));
      this.plans = parsed.plans.map((p) => Object.assign({}, p, { updatedAt: itemUpdatedAt(p) || Date.now() }));
      await this._persistAllLocal();
      this._sortInMemory();

      if (this.cloudPin) {
        this._emitSyncStatus({ state: 'syncing', error: null });
        this._cloudRequest('POST', { action: 'clear_all' })
          .then(() =>
            this._cloudRequest('POST', {
              action: 'upsert',
              memories: this.memories,
              plans: this.plans
            })
          )
          .then(() => this._emitSyncStatus({ state: 'synced', lastSyncedAt: Date.now(), error: null }))
          .catch((err) => this._emitSyncStatus({ state: 'error', error: err.message || 'Sync failed.' }));
      }
    }
  }

  global.DefragStore = {
    SEGMENTS,
    CorticalMemoryStore
  };
})(typeof window !== 'undefined' ? window : globalThis);
