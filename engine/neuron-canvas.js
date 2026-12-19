// engine/neuron-canvas.js — Defrag 2.0 Cortical Visual Engine
// Supports two interactive 3D modes:
//   1. "tracts" — White-matter connectome (bundled curved filaments + dendritic tendrils)
//   2. "neuron" — Fine fractal biological neuron (dendritic spines + open-plan axon terminals)
(function (global) {
  'use strict';

  const PALETTES = {
    'white-matter': {
      name: 'White Matter',
      bg: '#060b16',
      bgCenter: '#0c162b',
      filamentPrimary: '#e8f1ff',
      filamentSecondary: '#8ab4f8',
      filamentViolet: '#a78bfa',
      tendril: '#cbd5e1',
      somaCore: '#e2f1ff',
      somaHalo: '#7dd3fc',
      somaOuter: '#312e81',
      openPlan: '#5eead4',
      openPlanHalo: '#38bdf8',
      segments: {
        Work: '#cbd5e1',
        Ideas: '#c4b5fd',
        People: '#bae6fd',
        Learning: '#99f6e4',
        Health: '#a7f3d0',
        Appointments: '#a5b4fc',
        Finance: '#93c5fd',
        Personal: '#e2e8f0'
      }
    },
    'altered-carbon': {
      name: 'Altered Carbon',
      bg: '#050812',
      bgCenter: '#11102a',
      filamentPrimary: '#dbeafe',
      filamentSecondary: '#60a5fa',
      filamentViolet: '#7c3aed',
      tendril: '#93c5fd',
      somaCore: '#99f6e4',
      somaHalo: '#38bdf8',
      somaOuter: '#3b1d7a',
      openPlan: '#5eead4',
      openPlanHalo: '#0ea5e9',
      segments: {
        Work: '#60a5fa',
        Ideas: '#8b5cf6',
        People: '#7dd3fc',
        Learning: '#5eead4',
        Health: '#34d399',
        Appointments: '#818cf8',
        Finance: '#6366f1',
        Personal: '#a5f3fc'
      }
    },
    'midnight-indigo': {
      name: 'Midnight Indigo',
      bg: '#04060e',
      bgCenter: '#0d1326',
      filamentPrimary: '#e0e7ff',
      filamentSecondary: '#818cf8',
      filamentViolet: '#6d28d9',
      tendril: '#94a3b8',
      somaCore: '#c7d2fe',
      somaHalo: '#6366f1',
      somaOuter: '#1e1b4b',
      openPlan: '#7dd3fc',
      openPlanHalo: '#4f46e5',
      segments: {
        Work: '#818cf8',
        Ideas: '#a78bfa',
        People: '#7dd3fc',
        Learning: '#5eead4',
        Health: '#6ee7b7',
        Appointments: '#93c5fd',
        Finance: '#6366f1',
        Personal: '#cbd5e1'
      }
    }
  };

  function hashString(str) {
    let h = 2166136261 >>> 0;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  function seededRandom(seed) {
    let s = seed >>> 0;
    return function () {
      s = (s + 0x6d2b79f5) | 0;
      let t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function hexToRgba(hex, alpha) {
    const clean = (hex || '#e2e8f0').replace('#', '');
    const full = clean.length === 3
      ? clean.split('').map((c) => c + c).join('')
      : clean;
    const num = parseInt(full, 16);
    const r = (num >> 16) & 255;
    const g = (num >> 8) & 255;
    const b = num & 255;
    return `rgba(${r}, ${g}, ${b}, ${Math.max(0, Math.min(1, alpha)).toFixed(3)})`;
  }

  function evalCubicBezier3D(p0, p1, p2, p3, t) {
    const u = 1 - t;
    const tt = t * t;
    const uu = u * u;
    const uuu = uu * u;
    const ttt = tt * t;
    return {
      x: uuu * p0.x + 3 * uu * t * p1.x + 3 * u * tt * p2.x + ttt * p3.x,
      y: uuu * p0.y + 3 * uu * t * p1.y + 3 * u * tt * p2.y + ttt * p3.y,
      z: uuu * p0.z + 3 * uu * t * p1.z + 3 * u * tt * p2.z + ttt * p3.z
    };
  }

  class NeuronCanvasEngine {
    constructor(canvas, callbacks = {}) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.callbacks = callbacks;

      this.memories = [];
      this.plans = [];
      this.searchQuery = '';
      this.retrievedMemoryIds = new Set();
      this.retrievedMemoryOrder = [];
      this.retrievedPlanIds = new Set();
      this.visibleSegments = new Set([
        'Work', 'Ideas', 'People', 'Learning', 'Health', 'Appointments', 'Finance', 'Personal'
      ]);

      this.settings = {
        mode: 'tracts', // 'tracts' | 'neuron'
        palette: 'white-matter',
        glow: 0.55,
        spineSize: 1.0,
        branchOpacity: 0.45,
        perspective: 760,
        depthFade: 0.52,
        autoRotate: true,
        showLabels: true,
        showOpenPlans: true,
        showPulses: true,
        labelSize: 10
      };

      this.camera = {
        rotY: 0.25,
        rotX: 0.14,
        zoom: 1.0,
        targetRotY: 0.25,
        targetRotX: 0.14,
        targetZoom: 1.0
      };

      this.interaction = {
        dragging: false,
        lastX: 0,
        lastY: 0,
        mouseX: -9999,
        mouseY: -9999,
        hoveredNode: null,
        selectedId: null
      };

      this.state = {
        recording: false,
        encoding: false,
        rewireSeed: 1,
        sproutMap: new Map(),
        pulses: []
      };

      this.neuronGeo = {
        soma: { x: 0, y: 42, z: 0 },
        branches: [],
        spines: [],
        axonPath: [],
        terminals: [],
        segmentLabels: []
      };

      this.tractsGeo = {
        hubs: [],
        filaments: [],
        tendrils: [],
        spines: [],
        terminals: []
      };

      this.projectedInteractive = [];
      this.rafId = null;
      this.lastTime = 0;
      this.width = 800;
      this.height = 600;

      this._bindEvents();
      this.resize();
      this._startLoop();
    }

    _bindEvents() {
      this._onResize = () => this.resize();
      window.addEventListener('resize', this._onResize);

      this.canvas.addEventListener('pointerdown', (e) => {
        this.interaction.dragging = true;
        this.interaction.lastX = e.clientX;
        this.interaction.lastY = e.clientY;
        this._downX = e.clientX;
        this._downY = e.clientY;
        this.canvas.setPointerCapture(e.pointerId);
      });

      this.canvas.addEventListener('pointermove', (e) => {
        const rect = this.canvas.getBoundingClientRect();
        this.interaction.mouseX = e.clientX - rect.left;
        this.interaction.mouseY = e.clientY - rect.top;

        if (this.interaction.dragging) {
          const dx = e.clientX - this.interaction.lastX;
          const dy = e.clientY - this.interaction.lastY;
          this.camera.targetRotY += dx * 0.0062;
          this.camera.targetRotX = Math.max(-1.15, Math.min(1.15, this.camera.targetRotX + dy * 0.0055));
          this.interaction.lastX = e.clientX;
          this.interaction.lastY = e.clientY;
        }
      });

      this.canvas.addEventListener('pointerup', (e) => {
        const moved = Math.hypot(e.clientX - (this._downX || 0), e.clientY - (this._downY || 0));
        this.interaction.dragging = false;
        try {
          this.canvas.releasePointerCapture(e.pointerId);
        } catch {
          // ignore
        }
        if (moved < 6) {
          this._handleClick();
        }
      });

      this.canvas.addEventListener('pointerleave', () => {
        this.interaction.mouseX = -9999;
        this.interaction.mouseY = -9999;
        this.interaction.hoveredNode = null;
      });

      this.canvas.addEventListener('wheel', (e) => {
        e.preventDefault();
        const factor = e.deltaY > 0 ? 0.92 : 1.08;
        this.camera.targetZoom = Math.max(0.5, Math.min(2.6, this.camera.targetZoom * factor));
      }, { passive: false });
    }

    resize() {
      const parent = this.canvas.parentElement;
      if (!parent) return;
      const rect = parent.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      this.width = Math.max(300, Math.floor(rect.width));
      this.height = Math.max(300, Math.floor(rect.height));
      this.canvas.width = Math.floor(this.width * dpr);
      this.canvas.height = Math.floor(this.height * dpr);
      this.canvas.style.width = `${this.width}px`;
      this.canvas.style.height = `${this.height}px`;
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    setData(memories, plans, newlyAddedIds = []) {
      this.memories = Array.isArray(memories) ? memories : [];
      this.plans = Array.isArray(plans) ? plans : [];

      const now = performance.now();
      for (const id of newlyAddedIds) {
        this.state.sproutMap.set(id, now);
      }

      this._rebuildAllGeometry();

      if (newlyAddedIds.length) {
        for (const id of newlyAddedIds) {
          this._spawnPulseForNode(id, true);
        }
      }
    }

    setVisibleSegments(segmentSet) {
      this.visibleSegments = new Set(segmentSet);
    }

    setSearchQuery(q) {
      this.searchQuery = String(q || '').trim().toLowerCase();
    }

    setRetrievedTrail(memoryIds = [], planIds = []) {
      const memArr = Array.isArray(memoryIds) ? memoryIds.filter(Boolean) : [];
      const planArr = Array.isArray(planIds) ? planIds.filter(Boolean) : [];
      this.retrievedMemoryOrder = memArr.slice();
      this.retrievedMemoryIds = new Set(memArr);
      this.retrievedPlanIds = new Set(planArr);
    }

    clearRetrievedTrail() {
      this.retrievedMemoryOrder = [];
      this.retrievedMemoryIds.clear();
      this.retrievedPlanIds.clear();
    }

    setMode(mode) {
      if (mode === 'tracts' || mode === 'neuron') {
        this.settings.mode = mode;
        this.state.pulses = [];
      }
    }

    rewire() {
      this.state.rewireSeed += 1;
      this._buildTractsGeometry();
    }

    updateSettings(partial) {
      Object.assign(this.settings, partial);
    }

    setActivityState({ recording, encoding }) {
      if (typeof recording === 'boolean') this.state.recording = recording;
      if (typeof encoding === 'boolean') this.state.encoding = encoding;
    }

    resetCamera() {
      this.camera.targetRotY = 0.25;
      this.camera.targetRotX = 0.14;
      this.camera.targetZoom = 1.0;
    }

    cyclePalette() {
      const keys = Object.keys(PALETTES);
      const idx = keys.indexOf(this.settings.palette);
      this.settings.palette = keys[(idx + 1) % keys.length];
      return this.settings.palette;
    }

    selectNodeById(id) {
      this.interaction.selectedId = id;
    }

    _getPalette() {
      return PALETTES[this.settings.palette] || PALETTES['white-matter'];
    }

    _hasRetrievedTrail() {
      return this.retrievedMemoryIds.size > 0 || this.retrievedPlanIds.size > 0;
    }

    _hasActiveFilter() {
      return Boolean(this.searchQuery) || this._hasRetrievedTrail();
    }

    _matchesSearch(node) {
      if (this._hasRetrievedTrail()) {
        if (node.type === 'plan') return this.retrievedPlanIds.has(node.id);
        return this.retrievedMemoryIds.has(node.id);
      }
      if (!this.searchQuery) return true;
      const q = this.searchQuery;
      if (node.type === 'plan') {
        return (
          (node.data.text || '').toLowerCase().includes(q) ||
          (node.segment || '').toLowerCase().includes(q)
        );
      }
      const d = node.data || {};
      return (
        (d.title || '').toLowerCase().includes(q) ||
        (d.transcript || '').toLowerCase().includes(q) ||
        (d.segment || '').toLowerCase().includes(q) ||
        (Array.isArray(d.concepts) && d.concepts.some((c) => c.toLowerCase().includes(q)))
      );
    }

    _rebuildAllGeometry() {
      this._buildTractsGeometry();
      this._buildNeuronGeometry();
    }

    // =========================================================================
    // MODE 1: WHITE-MATTER CONNECTOME ("tracts")
    // =========================================================================
    _buildTractsGeometry() {
      const hubs = [];
      const filaments = [];
      const tendrils = [];
      const spines = [];
      const terminals = [];

      const grouped = new Map();
      for (const m of this.memories) {
        const seg = m.segment || 'Ideas';
        if (!grouped.has(seg)) grouped.set(seg, []);
        grouped.get(seg).push(m);
      }

      const segmentNames = Array.from(grouped.keys()).sort();
      const n = Math.max(1, segmentNames.length);
      const radius = 175;

      // Fibonacci sphere placement so hubs form a crisp 3D polyhedral connectome shell
      segmentNames.forEach((segName, i) => {
        const items = grouped.get(segName).slice().sort((a, b) => a.createdAt - b.createdAt);
        const rng = seededRandom(hashString(`hub:${segName}:${this.state.rewireSeed}`));

        const yNorm = n === 1 ? 0 : 1 - (i / (n - 1)) * 2;
        const rRing = Math.sqrt(Math.max(0.05, 1 - yNorm * yNorm));
        const goldenAngle = i * 2.399963229728653 + (rng() - 0.5) * 0.25;

        const hx = Math.cos(goldenAngle) * rRing * radius;
        const hy = yNorm * radius * 0.86;
        const hz = Math.sin(goldenAngle) * rRing * radius;

        const hub = {
          segment: segName,
          count: items.length,
          x: hx,
          y: hy,
          z: hz,
          items
        };
        hubs.push(hub);

        // Organic outward dendritic tendrils (fine branching hairs off each hub)
        const len = Math.hypot(hx, hy, hz) || 1;
        const nx = hx / len;
        const ny = hy / len;
        const nz = hz / len;

        const tendrilCount = 6 + Math.min(8, items.length * 2);
        for (let tIdx = 0; tIdx < tendrilCount; tIdx++) {
          const tRng = seededRandom(hashString(`tendril:${segName}:${tIdx}:${this.state.rewireSeed}`));
          const spread = 0.65;
          let dx = nx + (tRng() - 0.5) * spread;
          let dy = ny + (tRng() - 0.5) * spread;
          let dz = nz + (tRng() - 0.5) * spread;
          const dLen = Math.hypot(dx, dy, dz) || 1;
          dx /= dLen; dy /= dLen; dz /= dLen;

          const tLen = 32 + tRng() * 56;
          const pts = [{ x: hx, y: hy, z: hz }];
          let cx = hx, cy = hy, cz = hz;
          const segs = 4;
          for (let s = 1; s <= segs; s++) {
            const stepLen = tLen / segs;
            cx += dx * stepLen + (tRng() - 0.5) * 14;
            cy += dy * stepLen + (tRng() - 0.5) * 14;
            cz += dz * stepLen + (tRng() - 0.5) * 14;
            pts.push({ x: cx, y: cy, z: cz });
          }
          tendrils.push({
            segment: segName,
            points: pts,
            alpha: 0.16 + tRng() * 0.22
          });

          // Tiny fork off the midpoint
          if (tRng() > 0.35 && pts.length >= 3) {
            const forkStart = pts[2];
            const forkPts = [
              forkStart,
              {
                x: forkStart.x + (dx + (tRng() - 0.5) * 0.9) * 18,
                y: forkStart.y + (dy + (tRng() - 0.5) * 0.9) * 18,
                z: forkStart.z + (dz + (tRng() - 0.5) * 0.9) * 18
              },
              {
                x: forkStart.x + (dx + (tRng() - 0.5) * 1.2) * 32,
                y: forkStart.y + (dy + (tRng() - 0.5) * 1.2) * 32,
                z: forkStart.z + (dz + (tRng() - 0.5) * 1.2) * 32
              }
            ];
            tendrils.push({
              segment: segName,
              points: forkPts,
              alpha: 0.12 + tRng() * 0.14
            });
          }
        }

        // Place individual memory spines clustered around the hub & inner shell
        items.forEach((mem, mIdx) => {
          const mRng = seededRandom(hashString(`tspine:${mem.id}:${this.state.rewireSeed}`));
          const ang = mRng() * Math.PI * 2;
          const elev = (mRng() - 0.5) * Math.PI;
          const dist = 14 + mRng() * 34;
          const sx = hx + Math.cos(ang) * Math.cos(elev) * dist;
          const sy = hy + Math.sin(elev) * dist;
          const sz = hz + Math.sin(ang) * Math.cos(elev) * dist;
          const ageDays = Math.max(0, (Date.now() - mem.createdAt) / 86400000);
          const recency = Math.max(0.45, 1 - ageDays * 0.03);

          spines.push({
            type: 'memory',
            id: mem.id,
            segment: segName,
            data: mem,
            x: sx,
            y: sy,
            z: sz,
            hubX: hx,
            hubY: hy,
            hubZ: hz,
            radius: 2.3 + (mIdx === items.length - 1 ? 0.9 : 0),
            recency
          });
        });
      });

      // White-matter fiber bundles connecting every pair of hubs (thicker/more strands for closer/richer links)
      for (let i = 0; i < hubs.length; i++) {
        for (let j = i + 1; j < hubs.length; j++) {
          const a = hubs[i];
          const b = hubs[j];
          const pairRng = seededRandom(hashString(`tract:${a.segment}:${b.segment}:${this.state.rewireSeed}`));

          // Compute semantic affinity (shared concepts + combined volume)
          const conceptsA = new Set(a.items.flatMap((m) => (m.concepts || []).map((c) => c.toLowerCase())));
          let shared = 0;
          for (const m of b.items) {
            for (const c of m.concepts || []) {
              if (conceptsA.has(c.toLowerCase())) shared += 1;
            }
          }

          const strandCount = Math.min(14, 4 + shared * 3 + Math.min(4, Math.floor((a.count + b.count) / 2)));
          const midX = (a.x + b.x) * 0.5;
          const midY = (a.y + b.y) * 0.5;
          const midZ = (a.z + b.z) * 0.5;

          // Pull bundle gently toward or around the center for that signature neural web weave
          const pull = 0.28 + pairRng() * 0.42;
          const bundleCtrlX = midX * pull + (pairRng() - 0.5) * 48;
          const bundleCtrlY = midY * pull + (pairRng() - 0.5) * 48;
          const bundleCtrlZ = midZ * pull + (pairRng() - 0.5) * 48;

          for (let s = 0; s < strandCount; s++) {
            const spread = 24 + (s % 4) * 11;
            const c1 = {
              x: bundleCtrlX + (pairRng() - 0.5) * spread + (a.x - midX) * 0.25,
              y: bundleCtrlY + (pairRng() - 0.5) * spread + (a.y - midY) * 0.25,
              z: bundleCtrlZ + (pairRng() - 0.5) * spread + (a.z - midZ) * 0.25
            };
            const c2 = {
              x: bundleCtrlX + (pairRng() - 0.5) * spread + (b.x - midX) * 0.25,
              y: bundleCtrlY + (pairRng() - 0.5) * spread + (b.y - midY) * 0.25,
              z: bundleCtrlZ + (pairRng() - 0.5) * spread + (b.z - midZ) * 0.25
            };

            const pts = [];
            const steps = 12;
            for (let k = 0; k <= steps; k++) {
              pts.push(evalCubicBezier3D(a, c1, c2, b, k / steps));
            }

            const isCore = s < 2;
            filaments.push({
              segA: a.segment,
              segB: b.segment,
              points: pts,
              width: isCore ? 1.15 : 0.45 + pairRng() * 0.55,
              alpha: isCore ? 0.28 + shared * 0.04 : 0.08 + pairRng() * 0.14,
              tint: s % 5 === 0 ? 'violet' : (s % 3 === 0 ? 'secondary' : 'primary')
            });
          }
        }
      }

      // Open Plans suspended gently in the lower inner tract space
      const openPlans = this.plans.filter((p) => p.status === 'open');
      openPlans.forEach((plan, idx) => {
        const hostHub = hubs.find((h) => h.segment === plan.segment) || hubs[0] || { x: 0, y: 0, z: 0 };
        const pRng = seededRandom(hashString(`tplan:${plan.id}:${this.state.rewireSeed}`));
        const px = hostHub.x * 0.62 + (pRng() - 0.5) * 44;
        const py = hostHub.y * 0.62 + (pRng() - 0.5) * 44;
        const pz = hostHub.z * 0.62 + (pRng() - 0.5) * 44;
        terminals.push({
          type: 'plan',
          id: plan.id,
          segment: plan.segment || 'Work',
          data: plan,
          x: px,
          y: py,
          z: pz,
          host: hostHub,
          radius: 3.6
        });
      });

      this.tractsGeo = { hubs, filaments, tendrils, spines, terminals };
    }

    // =========================================================================
    // MODE 2: FINE FRACTAL BIOLOGICAL NEURON ("neuron")
    // =========================================================================
    _buildNeuronGeometry() {
      const soma = { x: 0, y: 55, z: 0 };
      const branches = [];
      const spines = [];
      const segmentLabels = [];

      const grouped = new Map();
      for (const m of this.memories) {
        const seg = m.segment || 'Ideas';
        if (!grouped.has(seg)) grouped.set(seg, []);
        grouped.get(seg).push(m);
      }

      const segmentNames = Array.from(grouped.keys()).sort();
      const totalSegs = Math.max(1, segmentNames.length);

      const conceptCounts = new Map();
      for (const m of this.memories) {
        for (const c of m.concepts || []) {
          const key = c.toLowerCase();
          conceptCounts.set(key, (conceptCounts.get(key) || 0) + 1);
        }
      }

      // Wide fan spread so dendritic trees & labels never crowd or collide
      segmentNames.forEach((segName, segIdx) => {
        const items = grouped.get(segName).slice().sort((a, b) => a.createdAt - b.createdAt);
        const rng = seededRandom(hashString(`nseg:${segName}`));

        const fanNorm = totalSegs === 1 ? 0 : (segIdx / (totalSegs - 1)) * 2 - 1; // -1 to 1
        const azimuth = fanNorm * 1.32 + (rng() - 0.5) * 0.14;
        const depthAngle = ((segIdx % 3) - 1) * 0.42 + (rng() - 0.5) * 0.2;

        const dirX = Math.sin(azimuth);
        const dirY = -Math.cos(azimuth * 0.68) * 0.92 - 0.22;
        const dirZ = Math.sin(depthAngle) * 0.72;
        const len = Math.hypot(dirX, dirY, dirZ) || 1;
        const ux = dirX / len;
        const uy = dirY / len;
        const uz = dirZ / len;

        const trunkLength = 155 + (segIdx % 2) * 34 + Math.min(60, items.length * 10);
        const trunkPoints = [];
        const steps = 7;
        for (let s = 0; s <= steps; s++) {
          const t = s / steps;
          const swayX = Math.sin(t * Math.PI * 1.3 + segIdx) * 16 * t;
          const swayZ = Math.cos(t * Math.PI * 1.1 + segIdx) * 14 * t;
          trunkPoints.push({
            x: soma.x + ux * trunkLength * t + swayX,
            y: soma.y + uy * trunkLength * t,
            z: soma.z + uz * trunkLength * t + swayZ
          });
        }

        branches.push({ segment: segName, points: trunkPoints, thickness: 1.35 });

        const tip = trunkPoints[trunkPoints.length - 1];
        segmentLabels.push({
          segment: segName,
          count: items.length,
          x: tip.x + ux * 28,
          y: tip.y + uy * 22,
          z: tip.z + uz * 20
        });

        // Multi-level organic twigs
        const twigs = [trunkPoints];
        const twigCount = 3;
        for (let tw = 0; tw < twigCount; tw++) {
          const anchor = trunkPoints[2 + tw];
          const twRng = seededRandom(hashString(`ntwig:${segName}:${tw}`));
          const side = tw % 2 === 0 ? 1 : -1;
          const twX = ux + side * (0.55 + twRng() * 0.35);
          const twY = uy - 0.1 + (twRng() - 0.5) * 0.35;
          const twZ = uz + (twRng() - 0.5) * 0.75;
          const twLen = Math.hypot(twX, twY, twZ) || 1;
          const length = 54 + twRng() * 44;

          const twigPts = [];
          for (let k = 0; k <= 4; k++) {
            const kt = k / 4;
            twigPts.push({
              x: anchor.x + (twX / twLen) * length * kt + Math.sin(kt * Math.PI) * 7 * side,
              y: anchor.y + (twY / twLen) * length * kt,
              z: anchor.z + (twZ / twLen) * length * kt
            });
          }
          branches.push({ segment: segName, points: twigPts, thickness: 0.78 });
          twigs.push(twigPts);
        }

        items.forEach((mem, mIdx) => {
          const mRng = seededRandom(hashString(`nmem:${mem.id}`));
          const chosenBranch = twigs[mIdx % twigs.length];
          const tPos = 0.25 + ((mIdx + 0.5) / Math.max(items.length, 1)) * 0.7;
          const clampedT = Math.max(0.2, Math.min(0.95, tPos));
          const basePt = this._samplePath(chosenBranch, clampedT);

          const angle = mRng() * Math.PI * 2;
          const stemLen = 9 + mRng() * 12;
          let overlapScore = 0;
          for (const c of mem.concepts || []) {
            if ((conceptCounts.get(c.toLowerCase()) || 0) > 1) overlapScore += 1;
          }
          const ageDays = Math.max(0, (Date.now() - mem.createdAt) / 86400000);
          const recency = Math.max(0.5, 1 - ageDays * 0.028);

          spines.push({
            type: 'memory',
            id: mem.id,
            segment: segName,
            data: mem,
            base: basePt,
            x: basePt.x + Math.cos(angle) * stemLen,
            y: basePt.y + (mRng() - 0.5) * stemLen,
            z: basePt.z + Math.sin(angle) * stemLen,
            radius: 2.5 + Math.min(1.6, overlapScore * 0.5),
            recency,
            branchPath: chosenBranch,
            branchT: clampedT
          });
        });
      });

      const axonPath = [];
      const axonSteps = 8;
      const axonLength = 135;
      for (let i = 0; i <= axonSteps; i++) {
        const t = i / axonSteps;
        axonPath.push({
          x: soma.x + Math.sin(t * Math.PI * 1.1) * 12,
          y: soma.y + axonLength * t,
          z: soma.z + Math.cos(t * Math.PI * 0.75) * 9 - 9
        });
      }

      const openPlans = this.plans.filter((p) => p.status === 'open');
      const terminals = [];
      const axonBase = axonPath[axonPath.length - 1];

      openPlans.forEach((plan, idx) => {
        const pRng = seededRandom(hashString(`nplan:${plan.id}`));
        const spreadAngle = (idx / Math.max(1, openPlans.length)) * Math.PI * 2 + 0.35;
        const spreadRadius = 36 + (idx % 3) * 18 + pRng() * 14;
        const dropY = 24 + (idx % 2) * 18 + pRng() * 14;

        const mid = {
          x: axonBase.x + Math.cos(spreadAngle) * spreadRadius * 0.55,
          y: axonBase.y + dropY * 0.45,
          z: axonBase.z + Math.sin(spreadAngle) * spreadRadius * 0.55
        };
        const end = {
          x: axonBase.x + Math.cos(spreadAngle) * spreadRadius,
          y: axonBase.y + dropY,
          z: axonBase.z + Math.sin(spreadAngle) * spreadRadius
        };

        terminals.push({
          type: 'plan',
          id: plan.id,
          segment: plan.segment || 'Work',
          data: plan,
          path: [axonBase, mid, end],
          x: end.x,
          y: end.y,
          z: end.z,
          radius: 3.6
        });
      });

      this.neuronGeo = { soma, branches, spines, axonPath, terminals, segmentLabels };
    }

    _samplePath(points, t) {
      if (!points.length) return { x: 0, y: 0, z: 0 };
      if (points.length === 1) return points[0];
      const scaled = t * (points.length - 1);
      const i = Math.min(points.length - 2, Math.floor(scaled));
      const frac = scaled - i;
      const a = points[i];
      const b = points[i + 1];
      return {
        x: a.x + (b.x - a.x) * frac,
        y: a.y + (b.y - a.y) * frac,
        z: a.z + (b.z - a.z) * frac
      };
    }

    _project(pt) {
      const cosY = Math.cos(this.camera.rotY);
      const sinY = Math.sin(this.camera.rotY);
      const cosX = Math.cos(this.camera.rotX);
      const sinX = Math.sin(this.camera.rotX);

      const rx = pt.x * cosY - pt.z * sinY;
      const rz1 = pt.x * sinY + pt.z * cosY;

      const ry = pt.y * cosX - rz1 * sinX;
      const rz = pt.y * sinX + rz1 * cosX;

      const persp = Math.max(280, this.settings.perspective);
      const scale = (persp / Math.max(140, persp + rz)) * this.camera.zoom;

      const cx = this.width * 0.5;
      const cy = this.settings.mode === 'neuron' ? this.height * 0.48 : this.height * 0.5;

      const depthNorm = Math.max(0, Math.min(1, (rz + 230) / 460));
      const depthAlpha = 1 - depthNorm * this.settings.depthFade;

      return {
        x: cx + rx * scale,
        y: cy + ry * scale,
        z: rz,
        scale,
        depthAlpha: Math.max(0.18, Math.min(1, depthAlpha))
      };
    }

    _spawnPulseForNode(id, bright = false) {
      if (this.settings.mode === 'tracts') {
        const fil = this.tractsGeo.filaments;
        if (!fil.length) return;
        const pick = fil[Math.floor(Math.random() * fil.length)];
        this.state.pulses.push({
          path: pick.points,
          t: Math.random() > 0.5 ? 0.01 : 0.99,
          speed: (Math.random() > 0.5 ? 1 : -1) * (bright ? 0.72 : 0.36),
          color: this._getPalette().filamentPrimary,
          size: bright ? 2.6 : 1.5
        });
        return;
      }

      const spine = this.neuronGeo.spines.find((s) => s.id === id);
      if (spine) {
        this.state.pulses.push({
          path: spine.branchPath,
          t: spine.branchT,
          speed: bright ? 0.65 : 0.35,
          color: this._getPalette().somaCore,
          size: bright ? 2.8 : 1.7
        });
      }
    }

    _handleClick() {
      const hit = this.interaction.hoveredNode;
      if (hit) {
        this.interaction.selectedId = hit.id;
        if (typeof this.callbacks.onSelect === 'function') {
          this.callbacks.onSelect(hit);
        }
      } else {
        this.interaction.selectedId = null;
        if (typeof this.callbacks.onSelect === 'function') {
          this.callbacks.onSelect(null);
        }
      }
    }

    _startLoop() {
      const tick = (now) => {
        const dt = Math.min(0.05, (now - (this.lastTime || now)) / 1000);
        this.lastTime = now;
        this._update(dt, now);
        this._render(now);
        this.rafId = requestAnimationFrame(tick);
      };
      this.rafId = requestAnimationFrame(tick);
    }

    _update(dt, now) {
      if (this.settings.autoRotate && !this.interaction.dragging) {
        this.camera.targetRotY += dt * 0.085;
      }

      const ease = Math.min(1, dt * 8);
      this.camera.rotY += (this.camera.targetRotY - this.camera.rotY) * ease;
      this.camera.rotX += (this.camera.targetRotX - this.camera.rotX) * ease;
      this.camera.zoom += (this.camera.targetZoom - this.camera.zoom) * ease;

      if (this.settings.showPulses && Math.random() < dt * (this.settings.mode === 'tracts' ? 3.2 : 1.5)) {
        if (this.settings.mode === 'tracts' && this.tractsGeo.filaments.length > 0) {
          this._spawnPulseForNode(null, false);
        } else if (this.neuronGeo.spines.length > 0) {
          const pick = this.neuronGeo.spines[Math.floor(Math.random() * this.neuronGeo.spines.length)];
          if (pick && this.visibleSegments.has(pick.segment)) {
            this._spawnPulseForNode(pick.id, false);
          }
        }
      }

      for (let i = this.state.pulses.length - 1; i >= 0; i--) {
        const p = this.state.pulses[i];
        p.t -= p.speed * dt;
        if (p.t <= 0 || p.t >= 1) {
          this.state.pulses.splice(i, 1);
        }
      }

      for (const [id, start] of this.state.sproutMap.entries()) {
        if (now - start > 1800) {
          this.state.sproutMap.delete(id);
        }
      }
    }

    _render(now) {
      const ctx = this.ctx;
      const pal = this._getPalette();

      // Deep midnight-navy / obsidian background
      ctx.fillStyle = pal.bg;
      ctx.fillRect(0, 0, this.width, this.height);

      const cx = this.width * 0.5;
      const cy = this.height * 0.5;
      const bgGrad = ctx.createRadialGradient(cx, cy, 10, cx, cy, Math.max(this.width, this.height) * 0.62);
      bgGrad.addColorStop(0, pal.bgCenter);
      bgGrad.addColorStop(1, pal.bg);
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, this.width, this.height);

      if (this.settings.mode === 'tracts') {
        this._renderTracts(ctx, pal, now);
      } else {
        this._renderNeuron(ctx, pal, now);
      }
    }

    _drawRetrievedTrail(ctx, pal, now, spinesList) {
      if (!this.retrievedMemoryOrder.length) return;
      const byId = new Map();
      for (const s of spinesList) {
        if (this.visibleSegments.has(s.segment)) byId.set(s.id, s);
      }
      const orderedSpines = this.retrievedMemoryOrder
        .map((id) => byId.get(id))
        .filter(Boolean);
      if (!orderedSpines.length) return;

      const projected = orderedSpines.map((s) => this._project(s));

      ctx.save();
      ctx.globalCompositeOperation = 'lighter';

      // Glowing synaptic retrieval arcs connecting matched memories in chronological order
      if (projected.length >= 2) {
        const pulsePhase = (now * 0.00055) % 1;
        for (let i = 0; i < projected.length - 1; i++) {
          const a = projected[i];
          const b = projected[i + 1];
          const mx = (a.x + b.x) * 0.5;
          const my = (a.y + b.y) * 0.5;
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const dist = Math.hypot(dx, dy) || 1;
          const bend = Math.min(48, dist * 0.22);
          const cx = mx - (dy / dist) * bend;
          const cy = my + (dx / dist) * bend;

          // Soft outer glow
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.quadraticCurveTo(cx, cy, b.x, b.y);
          ctx.strokeStyle = hexToRgba(pal.openPlan, 0.22);
          ctx.lineWidth = 4.2;
          ctx.lineCap = 'round';
          ctx.stroke();

          // Crisp core filament
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.quadraticCurveTo(cx, cy, b.x, b.y);
          ctx.strokeStyle = hexToRgba('#bae6fd', 0.72);
          ctx.lineWidth = 1.25;
          ctx.setLineDash([5, 4]);
          ctx.lineDashOffset = -(now * 0.018);
          ctx.stroke();
          ctx.setLineDash([]);

          // Traveling retrieval impulse along segment
          const segT = (pulsePhase * (projected.length - 1)) - i;
          if (segT >= 0 && segT <= 1) {
            const u = 1 - segT;
            const px = u * u * a.x + 2 * u * segT * cx + segT * segT * b.x;
            const py = u * u * a.y + 2 * u * segT * cy + segT * segT * b.y;
            const pg = ctx.createRadialGradient(px, py, 0, px, py, 10);
            pg.addColorStop(0, hexToRgba('#ffffff', 0.9));
            pg.addColorStop(0.45, hexToRgba(pal.openPlan, 0.55));
            pg.addColorStop(1, hexToRgba(pal.openPlan, 0));
            ctx.fillStyle = pg;
            ctx.beginPath();
            ctx.arc(px, py, 10, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }

      // Focus halo rings on each retrieved node
      const breathe = 0.5 + 0.5 * Math.sin(now * 0.004);
      for (let i = 0; i < projected.length; i++) {
        const p = projected[i];
        const ringR = (9 + breathe * 2.5) * Math.max(0.75, p.scale);
        ctx.strokeStyle = hexToRgba(pal.openPlan, 0.75);
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(p.x, p.y, ringR, 0, Math.PI * 2);
        ctx.stroke();
      }

      ctx.restore();
    }

    _renderTracts(ctx, pal, now) {
      const glow = this.settings.glow;
      const opacityBoost = this.settings.branchOpacity / 0.45;
      const hasSearch = this._hasActiveFilter();

      ctx.save();
      ctx.globalCompositeOperation = 'lighter';

      // 1. White-matter fiber bundles
      for (const fil of this.tractsGeo.filaments) {
        if (!this.visibleSegments.has(fil.segA) || !this.visibleSegments.has(fil.segB)) continue;
        const pts = fil.points.map((p) => this._project(p));
        const midAlpha = pts[Math.floor(pts.length / 2)].depthAlpha;
        const baseColor =
          fil.tint === 'violet'
            ? pal.filamentViolet
            : fil.tint === 'secondary'
              ? pal.filamentSecondary
              : pal.filamentPrimary;

        const searchDim = hasSearch ? 0.35 : 1;
        ctx.beginPath();
        ctx.moveTo(pts[0].x, pts[0].y);
        for (let i = 1; i < pts.length; i++) {
          ctx.lineTo(pts[i].x, pts[i].y);
        }
        ctx.strokeStyle = hexToRgba(baseColor, fil.alpha * opacityBoost * midAlpha * (0.55 + glow * 0.7) * searchDim);
        ctx.lineWidth = Math.max(0.35, fil.width * pts[0].scale);
        ctx.lineCap = 'round';
        ctx.stroke();
      }

      // 2. Outward dendritic tendrils
      for (const tend of this.tractsGeo.tendrils) {
        if (!this.visibleSegments.has(tend.segment)) continue;
        const pts = tend.points.map((p) => this._project(p));
        const alpha = pts[0].depthAlpha * tend.alpha * opacityBoost * (hasSearch ? 0.35 : 1);
        ctx.beginPath();
        ctx.moveTo(pts[0].x, pts[0].y);
        for (let i = 1; i < pts.length; i++) {
          ctx.lineTo(pts[i].x, pts[i].y);
        }
        ctx.strokeStyle = hexToRgba(pal.tendril, alpha);
        ctx.lineWidth = Math.max(0.35, 0.7 * pts[0].scale);
        ctx.stroke();
      }

      // 3. Synaptic pulses traveling along tracts
      if (this.settings.showPulses) {
        for (const pulse of this.state.pulses) {
          const pt = this._samplePath(pulse.path, Math.max(0, Math.min(1, pulse.t)));
          const pp = this._project(pt);
          const r = pulse.size * pp.scale;
          const grad = ctx.createRadialGradient(pp.x, pp.y, 0, pp.x, pp.y, r * 3.8);
          grad.addColorStop(0, hexToRgba(pulse.color, 0.75 * pp.depthAlpha));
          grad.addColorStop(1, hexToRgba(pulse.color, 0));
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(pp.x, pp.y, r * 3.8, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // 4. Hub luminous knots
      for (const hub of this.tractsGeo.hubs) {
        if (!this.visibleSegments.has(hub.segment)) continue;
        const hp = this._project(hub);
        const r = (5 + Math.min(6, hub.count * 0.9)) * hp.scale;
        const grad = ctx.createRadialGradient(hp.x, hp.y, 0, hp.x, hp.y, r * 3.2);
        grad.addColorStop(0, hexToRgba(pal.filamentPrimary, 0.55 * glow * hp.depthAlpha));
        grad.addColorStop(0.45, hexToRgba(pal.filamentSecondary, 0.18 * glow * hp.depthAlpha));
        grad.addColorStop(1, hexToRgba(pal.filamentSecondary, 0));
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(hp.x, hp.y, r * 3.2, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.restore();

      // 4b. Semantic retrieval trail (if active)
      if (this.retrievedMemoryOrder.length) {
        this._drawRetrievedTrail(ctx, pal, now, this.tractsGeo.spines);
      }

      // 5. Interactive spines & open plans
      const drawList = [];
      for (const spine of this.tractsGeo.spines) {
        if (!this.visibleSegments.has(spine.segment)) continue;
        const p = this._project(spine);
        drawList.push({ kind: 'spine', node: spine, p, z: p.z });
      }
      if (this.settings.showOpenPlans) {
        for (const term of this.tractsGeo.terminals) {
          if (!this.visibleSegments.has(term.segment)) continue;
          const p = this._project(term);
          drawList.push({ kind: 'terminal', node: term, p, z: p.z });
        }
      }
      drawList.sort((a, b) => b.z - a.z);
      this.projectedInteractive = [];

      let closestHit = null;
      let closestDist = 16;

      for (const item of drawList) {
        const { kind, node, p } = item;
        const matched = this._matchesSearch(node);
        const dim = hasSearch ? (matched ? 1.0 : 0.14) : 1.0;
        const isSelected = this.interaction.selectedId === node.id;
        const sproutStart = this.state.sproutMap.get(node.id);
        const sproutFactor = sproutStart ? Math.min(1, (now - sproutStart) / 900) : 1;
        const sproutPulse = sproutStart ? Math.sin(sproutFactor * Math.PI) * 1.5 : 0;

        if (kind === 'spine') {
          const segColor = pal.segments[node.segment] || pal.filamentPrimary;
          const baseR = node.radius * this.settings.spineSize * p.scale * (matched && hasSearch ? 1.45 : 1);
          const alpha = node.recency * p.depthAlpha * dim;

          if (glow > 0.05 || (hasSearch && matched) || sproutPulse > 0) {
            const haloR = baseR * (2.8 + sproutPulse * 2.4);
            const grad = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, haloR);
            grad.addColorStop(0, hexToRgba(segColor, (0.45 + sproutPulse * 0.25) * Math.max(0.3, glow) * alpha));
            grad.addColorStop(1, hexToRgba(segColor, 0));
            ctx.fillStyle = grad;
            ctx.beginPath();
            ctx.arc(p.x, p.y, haloR, 0, Math.PI * 2);
            ctx.fill();
          }

          ctx.fillStyle = isSelected ? '#ffffff' : hexToRgba(segColor, Math.min(1, alpha + 0.15));
          ctx.beginPath();
          ctx.arc(p.x, p.y, isSelected ? baseR * 1.4 : baseR, 0, Math.PI * 2);
          ctx.fill();

          if (isSelected) {
            ctx.strokeStyle = pal.openPlan;
            ctx.lineWidth = 1.1;
            ctx.beginPath();
            ctx.arc(p.x, p.y, baseR * 2.5, 0, Math.PI * 2);
            ctx.stroke();
          }

          const dist = Math.hypot(this.interaction.mouseX - p.x, this.interaction.mouseY - p.y);
          if (dist < closestDist) {
            closestDist = dist;
            closestHit = node;
          }
          this.projectedInteractive.push({ node, x: p.x, y: p.y, r: baseR });
        } else {
          const pulseWave = 0.9 + Math.sin(now * 0.0026 + hashString(node.id)) * 0.1;
          const baseR = node.radius * this.settings.spineSize * p.scale * pulseWave;
          const alpha = p.depthAlpha * dim;

          const haloR = baseR * (3.2 + sproutPulse * 2);
          const grad = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, haloR);
          grad.addColorStop(0, hexToRgba(pal.openPlan, 0.55 * Math.max(0.35, glow) * alpha));
          grad.addColorStop(1, hexToRgba(pal.openPlan, 0));
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(p.x, p.y, haloR, 0, Math.PI * 2);
          ctx.fill();

          ctx.fillStyle = isSelected ? '#ffffff' : hexToRgba(pal.openPlan, 0.92 * alpha);
          ctx.beginPath();
          ctx.arc(p.x, p.y, isSelected ? baseR * 1.35 : baseR, 0, Math.PI * 2);
          ctx.fill();

          const dist = Math.hypot(this.interaction.mouseX - p.x, this.interaction.mouseY - p.y);
          if (dist < closestDist + 2) {
            closestDist = dist;
            closestHit = node;
          }
          this.projectedInteractive.push({ node, x: p.x, y: p.y, r: baseR });
        }
      }

      // 6. Hub labels
      if (this.settings.showLabels) {
        ctx.font = `400 ${this.settings.labelSize}px "JetBrains Mono", ui-monospace, monospace`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        for (const hub of this.tractsGeo.hubs) {
          if (!this.visibleSegments.has(hub.segment)) continue;
          const len = Math.hypot(hub.x, hub.y, hub.z) || 1;
          const lp = this._project({
            x: hub.x + (hub.x / len) * 28,
            y: hub.y + (hub.y / len) * 24,
            z: hub.z + (hub.z / len) * 28
          });
          ctx.fillStyle = hexToRgba('#cbd5e1', 0.62 * lp.depthAlpha);
          ctx.fillText(`${hub.segment.toLowerCase()} ${hub.count}`, lp.x, lp.y);
        }
      }

      // Recording / encoding ring at center
      if (this.state.recording || this.state.encoding) {
        const cp = this._project({ x: 0, y: 0, z: 0 });
        const ringR = 28 + ((now * 0.045) % 95);
        const ringAlpha = Math.max(0, 0.45 - ((now * 0.045) % 95) / 210);
        ctx.strokeStyle = hexToRgba(pal.openPlan, ringAlpha);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(cp.x, cp.y, ringR, 0, Math.PI * 2);
        ctx.stroke();
      }

      this._finalizeHoverAndTooltip(closestHit);
    }

    _renderNeuron(ctx, pal, now) {
      const glow = this.settings.glow;
      const hasSearch = this._hasActiveFilter();

      for (const branch of this.neuronGeo.branches) {
        if (!this.visibleSegments.has(branch.segment)) continue;
        const segColor = pal.segments[branch.segment] || pal.filamentPrimary;
        const pts = branch.points.map((p) => this._project(p));
        if (pts.length < 2) continue;

        ctx.beginPath();
        ctx.moveTo(pts[0].x, pts[0].y);
        for (let i = 1; i < pts.length; i++) {
          ctx.lineTo(pts[i].x, pts[i].y);
        }
        const avgAlpha = pts.reduce((acc, p) => acc + p.depthAlpha, 0) / pts.length;
        ctx.strokeStyle = hexToRgba(segColor, this.settings.branchOpacity * avgAlpha * (hasSearch ? 0.35 : 1));
        ctx.lineWidth = Math.max(0.5, branch.thickness * pts[0].scale);
        ctx.lineCap = 'round';
        ctx.stroke();
      }

      if (this.settings.showOpenPlans && this.neuronGeo.axonPath.length > 1) {
        const aPts = this.neuronGeo.axonPath.map((p) => this._project(p));
        ctx.beginPath();
        ctx.moveTo(aPts[0].x, aPts[0].y);
        for (let i = 1; i < aPts.length; i++) {
          ctx.lineTo(aPts[i].x, aPts[i].y);
        }
        ctx.strokeStyle = hexToRgba(pal.openPlanHalo, 0.3);
        ctx.lineWidth = Math.max(0.75, 1.35 * aPts[0].scale);
        ctx.stroke();

        for (const term of this.neuronGeo.terminals) {
          const tPts = term.path.map((p) => this._project(p));
          ctx.beginPath();
          ctx.moveTo(tPts[0].x, tPts[0].y);
          ctx.quadraticCurveTo(tPts[1].x, tPts[1].y, tPts[2].x, tPts[2].y);
          ctx.strokeStyle = hexToRgba(pal.openPlan, 0.25 * tPts[2].depthAlpha);
          ctx.lineWidth = Math.max(0.5, 0.85 * tPts[2].scale);
          ctx.stroke();
        }
      }

      if (this.retrievedMemoryOrder.length) {
        this._drawRetrievedTrail(ctx, pal, now, this.neuronGeo.spines);
      }

      const drawList = [];
      for (const spine of this.neuronGeo.spines) {
        if (!this.visibleSegments.has(spine.segment)) continue;
        const p = this._project(spine);
        const bp = this._project(spine.base);
        drawList.push({ kind: 'spine', node: spine, p, bp, z: p.z });
      }
      if (this.settings.showOpenPlans) {
        for (const term of this.neuronGeo.terminals) {
          const p = this._project(term);
          drawList.push({ kind: 'terminal', node: term, p, z: p.z });
        }
      }
      drawList.sort((a, b) => b.z - a.z);
      this.projectedInteractive = [];

      let closestHit = null;
      let closestDist = 16;

      for (const item of drawList) {
        const { kind, node, p, bp } = item;
        const matched = this._matchesSearch(node);
        const dim = hasSearch ? (matched ? 1.0 : 0.14) : 1.0;
        const isSelected = this.interaction.selectedId === node.id;
        const sproutStart = this.state.sproutMap.get(node.id);
        const sproutFactor = sproutStart ? Math.min(1, (now - sproutStart) / 900) : 1;
        const sproutPulse = sproutStart ? Math.sin(sproutFactor * Math.PI) * 1.4 : 0;

        if (kind === 'spine') {
          const segColor = pal.segments[node.segment] || pal.filamentPrimary;
          const sx = bp.x + (p.x - bp.x) * sproutFactor;
          const sy = bp.y + (p.y - bp.y) * sproutFactor;

          ctx.beginPath();
          ctx.moveTo(bp.x, bp.y);
          ctx.lineTo(sx, sy);
          ctx.strokeStyle = hexToRgba(segColor, 0.4 * p.depthAlpha * dim);
          ctx.lineWidth = Math.max(0.45, 0.7 * p.scale);
          ctx.stroke();

          const baseR = node.radius * this.settings.spineSize * p.scale * (0.4 + 0.6 * sproutFactor);
          const alpha = node.recency * p.depthAlpha * dim;

          if (glow > 0.05) {
            const haloR = baseR * (2.8 + sproutPulse * 2.2);
            const grad = ctx.createRadialGradient(sx, sy, 0, sx, sy, haloR);
            grad.addColorStop(0, hexToRgba(segColor, (0.45 + sproutPulse * 0.25) * glow * alpha));
            grad.addColorStop(1, hexToRgba(segColor, 0));
            ctx.fillStyle = grad;
            ctx.beginPath();
            ctx.arc(sx, sy, haloR, 0, Math.PI * 2);
            ctx.fill();
          }

          ctx.fillStyle = isSelected ? '#ffffff' : hexToRgba(segColor, Math.min(1, alpha + 0.18));
          ctx.beginPath();
          ctx.arc(sx, sy, isSelected ? baseR * 1.4 : baseR, 0, Math.PI * 2);
          ctx.fill();

          const dist = Math.hypot(this.interaction.mouseX - sx, this.interaction.mouseY - sy);
          if (dist < closestDist) {
            closestDist = dist;
            closestHit = node;
          }
          this.projectedInteractive.push({ node, x: sx, y: sy, r: baseR });
        } else {
          const pulseWave = 0.9 + Math.sin(now * 0.0026 + hashString(node.id)) * 0.1;
          const baseR = node.radius * this.settings.spineSize * p.scale * pulseWave;
          const alpha = p.depthAlpha * dim;

          const haloR = baseR * (3.2 + sproutPulse * 2);
          const grad = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, haloR);
          grad.addColorStop(0, hexToRgba(pal.openPlan, 0.52 * Math.max(0.35, glow) * alpha));
          grad.addColorStop(1, hexToRgba(pal.openPlan, 0));
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(p.x, p.y, haloR, 0, Math.PI * 2);
          ctx.fill();

          ctx.fillStyle = isSelected ? '#ffffff' : hexToRgba(pal.openPlan, 0.9 * alpha);
          ctx.beginPath();
          ctx.arc(p.x, p.y, isSelected ? baseR * 1.35 : baseR, 0, Math.PI * 2);
          ctx.fill();

          const dist = Math.hypot(this.interaction.mouseX - p.x, this.interaction.mouseY - p.y);
          if (dist < closestDist + 2) {
            closestDist = dist;
            closestHit = node;
          }
          this.projectedInteractive.push({ node, x: p.x, y: p.y, r: baseR });
        }
      }

      if (this.settings.showPulses) {
        for (const pulse of this.state.pulses) {
          const pt = this._samplePath(pulse.path, Math.max(0, Math.min(1, pulse.t)));
          const pp = this._project(pt);
          const r = pulse.size * pp.scale;
          const grad = ctx.createRadialGradient(pp.x, pp.y, 0, pp.x, pp.y, r * 3.5);
          grad.addColorStop(0, hexToRgba(pulse.color, 0.8 * pp.depthAlpha));
          grad.addColorStop(1, hexToRgba(pulse.color, 0));
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(pp.x, pp.y, r * 3.5, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // Central Soma
      const somaP = this._project(this.neuronGeo.soma);
      const pulseSpeed = this.state.recording ? 0.008 : (this.state.encoding ? 0.012 : 0.002);
      const somaPulse = 1 + Math.sin(now * pulseSpeed) * (this.state.recording || this.state.encoding ? 0.16 : 0.05);
      const somaR = 11 * somaP.scale * somaPulse;

      const outerHalo = ctx.createRadialGradient(somaP.x, somaP.y, somaR * 0.15, somaP.x, somaP.y, somaR * 4.2);
      outerHalo.addColorStop(0, hexToRgba(pal.somaCore, 0.72 * Math.max(0.4, glow)));
      outerHalo.addColorStop(0.3, hexToRgba(pal.somaHalo, 0.28 * glow));
      outerHalo.addColorStop(0.68, hexToRgba(pal.somaOuter, 0.12 * glow));
      outerHalo.addColorStop(1, hexToRgba(pal.somaOuter, 0));
      ctx.fillStyle = outerHalo;
      ctx.beginPath();
      ctx.arc(somaP.x, somaP.y, somaR * 4.2, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = pal.somaCore;
      ctx.beginPath();
      ctx.arc(somaP.x, somaP.y, somaR * 0.44, 0, Math.PI * 2);
      ctx.fill();

      if (this.settings.showLabels) {
        ctx.font = `400 ${this.settings.labelSize}px "JetBrains Mono", ui-monospace, monospace`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        for (const lbl of this.neuronGeo.segmentLabels) {
          if (!this.visibleSegments.has(lbl.segment)) continue;
          const lp = this._project(lbl);
          ctx.fillStyle = hexToRgba('#cbd5e1', 0.6 * lp.depthAlpha);
          ctx.fillText(lbl.segment.toLowerCase(), lp.x, lp.y);
        }
      }

      this._finalizeHoverAndTooltip(closestHit);
    }

    _finalizeHoverAndTooltip(closestHit) {
      if (this.interaction.hoveredNode !== closestHit) {
        this.interaction.hoveredNode = closestHit;
        this.canvas.style.cursor = closestHit ? 'pointer' : (this.interaction.dragging ? 'grabbing' : 'grab');
      }
      if (closestHit) {
        const match = this.projectedInteractive.find((item) => item.node.id === closestHit.id);
        if (match) this._drawTooltip(match.x, match.y, closestHit);
      }
    }

    _drawTooltip(x, y, node) {
      const ctx = this.ctx;
      const isPlan = node.type === 'plan';
      const label = isPlan ? node.data.text : node.data.title;
      const meta = isPlan
        ? `open plan · ${node.segment.toLowerCase()}`
        : `${node.segment.toLowerCase()} · ${(node.data.detected_language || 'en').toUpperCase()}`;

      const maxChars = 48;
      const text = label.length > maxChars ? `${label.slice(0, maxChars - 1)}…` : label;

      ctx.font = '400 11px "Inter", system-ui, sans-serif';
      const textW = ctx.measureText(text).width;
      ctx.font = '400 9.5px "JetBrains Mono", ui-monospace, monospace';
      const metaW = ctx.measureText(meta).width;

      const boxW = Math.max(textW, metaW) + 20;
      const boxH = 38;
      let bx = x + 12;
      let by = y - boxH - 10;
      if (bx + boxW > this.width - 10) bx = x - boxW - 12;
      if (by < 10) by = y + 12;

      ctx.fillStyle = 'rgba(6, 10, 20, 0.94)';
      ctx.strokeStyle = isPlan ? 'rgba(94, 234, 212, 0.42)' : 'rgba(148, 163, 184, 0.28)';
      ctx.lineWidth = 1;
      ctx.fillRect(bx, by, boxW, boxH);
      ctx.strokeRect(bx, by, boxW, boxH);

      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.font = '400 9.5px "JetBrains Mono", ui-monospace, monospace';
      ctx.fillStyle = isPlan ? '#5eead4' : '#93c5fd';
      ctx.fillText(meta, bx + 10, by + 6);

      ctx.font = '400 11px "Inter", system-ui, sans-serif';
      ctx.fillStyle = '#e2e8f0';
      ctx.fillText(text, bx + 10, by + 19);
    }

    destroy() {
      if (this.rafId) cancelAnimationFrame(this.rafId);
      window.removeEventListener('resize', this._onResize);
    }
  }

  global.DefragNeuron = {
    PALETTES,
    NeuronCanvasEngine
  };
})(typeof window !== 'undefined' ? window : globalThis);
