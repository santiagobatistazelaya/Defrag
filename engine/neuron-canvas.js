// engine/neuron-canvas.js — Defrag 2.0 3D Bioluminescent Cortical Neuron Engine
(function (global) {
  'use strict';

  const PALETTES = {
    'altered-carbon': {
      name: 'Altered Carbon',
      bg: '#04060c',
      somaCore: '#99f6e4',
      somaHalo: '#38bdf8',
      somaOuter: '#3b1d7a',
      axonLine: '#4c1d95',
      openPlan: '#5eead4',
      openPlanHalo: '#0ea5e9',
      segments: {
        Work: '#4f7cff',
        Ideas: '#8b5cf6',
        People: '#60a5fa',
        Learning: '#5eead4',
        Health: '#34d399',
        Appointments: '#818cf8',
        Finance: '#6366f1',
        Personal: '#7dd3fc'
      }
    },
    'deep-violet': {
      name: 'Deep Violet',
      bg: '#05040b',
      somaCore: '#c4b5fd',
      somaHalo: '#7c3aed',
      somaOuter: '#1e3a8a',
      axonLine: '#312e81',
      openPlan: '#7dd3fc',
      openPlanHalo: '#6366f1',
      segments: {
        Work: '#6366f1',
        Ideas: '#a78bfa',
        People: '#7dd3fc',
        Learning: '#5eead4',
        Health: '#6ee7b7',
        Appointments: '#818cf8',
        Finance: '#4f46e5',
        Personal: '#93c5fd'
      }
    },
    'glacial-amber': {
      name: 'Glacial Stack',
      bg: '#03070d',
      somaCore: '#bae6fd',
      somaHalo: '#0284c7',
      somaOuter: '#1e1b4b',
      axonLine: '#1e3a8a',
      openPlan: '#fbbf24',
      openPlanHalo: '#d97706',
      segments: {
        Work: '#38bdf8',
        Ideas: '#818cf8',
        People: '#7dd3fc',
        Learning: '#5eead4',
        Health: '#34d399',
        Appointments: '#a78bfa',
        Finance: '#60a5fa',
        Personal: '#67e8f9'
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
    const clean = (hex || '#7dd3fc').replace('#', '');
    const full = clean.length === 3
      ? clean.split('').map((c) => c + c).join('')
      : clean;
    const num = parseInt(full, 16);
    const r = (num >> 16) & 255;
    const g = (num >> 8) & 255;
    const b = num & 255;
    return `rgba(${r}, ${g}, ${b}, ${Math.max(0, Math.min(1, alpha)).toFixed(3)})`;
  }

  class NeuronCanvasEngine {
    constructor(canvas, callbacks = {}) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.callbacks = callbacks;

      this.memories = [];
      this.plans = [];
      this.visibleSegments = new Set([
        'Work', 'Ideas', 'People', 'Learning', 'Health', 'Appointments', 'Finance', 'Personal'
      ]);

      this.settings = {
        palette: 'altered-carbon',
        glow: 0.62,
        spineSize: 1.0,
        branchOpacity: 0.42,
        perspective: 720,
        depthFade: 0.55,
        autoRotate: true,
        showLabels: true,
        showOpenPlans: true,
        showPulses: true,
        labelSize: 11
      };

      this.camera = {
        rotY: 0.18,
        rotX: 0.08,
        zoom: 1.0,
        targetRotY: 0.18,
        targetRotX: 0.08,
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
        sproutMap: new Map(),
        pulses: []
      };

      this.geometry = {
        soma: { x: 0, y: 18, z: 0 },
        branches: [],
        spines: [],
        axonPath: [],
        terminals: [],
        segmentLabels: []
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
          this.camera.targetRotY += dx * 0.0065;
          this.camera.targetRotX = Math.max(-1.1, Math.min(1.1, this.camera.targetRotX + dy * 0.0055));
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
        this.camera.targetZoom = Math.max(0.55, Math.min(2.4, this.camera.targetZoom * factor));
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

      this._rebuildGeometry();

      if (newlyAddedIds.length) {
        for (const id of newlyAddedIds) {
          this._spawnPulseForNode(id, true);
        }
      }
    }

    setVisibleSegments(segmentSet) {
      this.visibleSegments = new Set(segmentSet);
    }

    updateSettings(partial) {
      Object.assign(this.settings, partial);
    }

    setActivityState({ recording, encoding }) {
      if (typeof recording === 'boolean') this.state.recording = recording;
      if (typeof encoding === 'boolean') this.state.encoding = encoding;
    }

    resetCamera() {
      this.camera.targetRotY = 0.18;
      this.camera.targetRotX = 0.08;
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
      return PALETTES[this.settings.palette] || PALETTES['altered-carbon'];
    }

    _rebuildGeometry() {
      const soma = { x: 0, y: 18, z: 0 };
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

      segmentNames.forEach((segName, segIdx) => {
        const items = grouped.get(segName).slice().sort((a, b) => a.createdAt - b.createdAt);
        const rng = seededRandom(hashString(`seg:${segName}`));

        const angleStep = (Math.PI * 2) / totalSegs;
        const azimuth = segIdx * angleStep + (rng() - 0.5) * 0.35;
        const elevation = 0.35 + (segIdx % 3) * 0.28 + rng() * 0.18;

        const dirX = Math.cos(azimuth) * Math.cos(elevation);
        const dirY = -Math.sin(elevation) - 0.25;
        const dirZ = Math.sin(azimuth) * Math.cos(elevation);
        const len = Math.hypot(dirX, dirY, dirZ) || 1;
        const ux = dirX / len;
        const uy = dirY / len;
        const uz = dirZ / len;

        const trunkLength = 120 + Math.min(95, items.length * 14);
        const trunkPoints = [];
        const steps = 6;
        for (let s = 0; s <= steps; s++) {
          const t = s / steps;
          const curveX = Math.sin(t * Math.PI * 1.4 + segIdx) * 18 * t;
          const curveZ = Math.cos(t * Math.PI * 1.2 + segIdx) * 18 * t;
          trunkPoints.push({
            x: soma.x + ux * trunkLength * t + curveX,
            y: soma.y + uy * trunkLength * t - Math.sin(t * Math.PI) * 12,
            z: soma.z + uz * trunkLength * t + curveZ
          });
        }

        branches.push({
          segment: segName,
          points: trunkPoints,
          thickness: 1.9
        });

        const tip = trunkPoints[trunkPoints.length - 1];
        segmentLabels.push({
          segment: segName,
          count: items.length,
          x: tip.x + ux * 26,
          y: tip.y + uy * 20,
          z: tip.z + uz * 26
        });

        const twigs = [trunkPoints];
        const twigCount = Math.min(3, Math.max(1, Math.ceil(items.length / 2)));
        for (let tw = 0; tw < twigCount; tw++) {
          const anchorIdx = Math.min(steps - 1, 2 + tw);
          const anchor = trunkPoints[anchorIdx];
          const twRng = seededRandom(hashString(`twig:${segName}:${tw}`));
          const sideSign = tw % 2 === 0 ? 1 : -1;
          const twDirX = ux + sideSign * (-uz * 0.75 + (twRng() - 0.5) * 0.45);
          const twDirY = uy - 0.15 + (twRng() - 0.5) * 0.4;
          const twDirZ = uz + sideSign * (ux * 0.75 + (twRng() - 0.5) * 0.45);
          const twLen = Math.hypot(twDirX, twDirY, twDirZ) || 1;
          const twigLength = 58 + twRng() * 48;

          const twigPts = [];
          for (let k = 0; k <= 4; k++) {
            const kt = k / 4;
            twigPts.push({
              x: anchor.x + (twDirX / twLen) * twigLength * kt + Math.sin(kt * Math.PI) * 8 * sideSign,
              y: anchor.y + (twDirY / twLen) * twigLength * kt,
              z: anchor.z + (twDirZ / twLen) * twigLength * kt
            });
          }
          branches.push({
            segment: segName,
            points: twigPts,
            thickness: 1.15
          });
          twigs.push(twigPts);
        }

        items.forEach((mem, mIdx) => {
          const mRng = seededRandom(hashString(`mem:${mem.id}`));
          const chosenBranch = twigs[mIdx % twigs.length];
          const tPos = 0.25 + ((mIdx + 0.5) / Math.max(items.length, 1)) * 0.72;
          const clampedT = Math.max(0.18, Math.min(0.96, tPos));
          const basePt = this._samplePath(chosenBranch, clampedT);

          const angle = mRng() * Math.PI * 2;
          const stemLen = 11 + mRng() * 14;
          const ox = Math.cos(angle) * stemLen;
          const oy = (mRng() - 0.5) * stemLen * 0.9;
          const oz = Math.sin(angle) * stemLen;

          let overlapScore = 0;
          for (const c of mem.concepts || []) {
            if ((conceptCounts.get(c.toLowerCase()) || 0) > 1) overlapScore += 1;
          }

          const ageDays = Math.max(0, (Date.now() - mem.createdAt) / 86400000);
          const recency = Math.max(0.55, 1 - ageDays * 0.028);

          spines.push({
            type: 'memory',
            id: mem.id,
            segment: segName,
            data: mem,
            base: basePt,
            x: basePt.x + ox,
            y: basePt.y + oy,
            z: basePt.z + oz,
            radius: 3.1 + Math.min(2.2, overlapScore * 0.7),
            recency,
            branchPath: chosenBranch,
            branchT: clampedT
          });
        });
      });

      const axonPath = [];
      const axonSteps = 8;
      const axonLength = 152;
      for (let i = 0; i <= axonSteps; i++) {
        const t = i / axonSteps;
        axonPath.push({
          x: soma.x + Math.sin(t * Math.PI * 1.15) * 14,
          y: soma.y + axonLength * t,
          z: soma.z + Math.cos(t * Math.PI * 0.8) * 10 - 10
        });
      }

      const openPlans = this.plans.filter((p) => p.status === 'open');
      const terminals = [];
      const axonBase = axonPath[axonPath.length - 1];

      openPlans.forEach((plan, idx) => {
        const pRng = seededRandom(hashString(`plan:${plan.id}`));
        const spreadAngle = (idx / Math.max(1, openPlans.length)) * Math.PI * 2 + 0.4;
        const spreadRadius = 34 + (idx % 3) * 20 + pRng() * 14;
        const dropY = 26 + (idx % 2) * 22 + pRng() * 18;

        const mid = {
          x: axonBase.x + Math.cos(spreadAngle) * spreadRadius * 0.55,
          y: axonBase.y + dropY * 0.48,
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
          radius: 4.5
        });
      });

      this.geometry = {
        soma,
        branches,
        spines,
        axonPath,
        terminals,
        segmentLabels
      };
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

      const persp = Math.max(260, this.settings.perspective);
      const scale = (persp / Math.max(120, persp + rz)) * this.camera.zoom;

      const cx = this.width * 0.5;
      const cy = this.height * 0.48;

      const depthNorm = Math.max(0, Math.min(1, (rz + 220) / 440));
      const depthAlpha = 1 - depthNorm * this.settings.depthFade;

      return {
        x: cx + rx * scale,
        y: cy + ry * scale,
        z: rz,
        scale,
        depthAlpha: Math.max(0.22, Math.min(1, depthAlpha))
      };
    }

    _spawnPulseForNode(id, bright = false) {
      const spine = this.geometry.spines.find((s) => s.id === id);
      if (spine) {
        this.state.pulses.push({
          path: spine.branchPath,
          t: spine.branchT,
          speed: bright ? 0.65 : 0.35,
          color: this._getPalette().somaCore,
          size: bright ? 3.2 : 2.0
        });
        return;
      }
      const term = this.geometry.terminals.find((tr) => tr.id === id);
      if (term) {
        this.state.pulses.push({
          path: term.path,
          t: 0,
          speed: -0.55,
          color: this._getPalette().openPlan,
          size: 3.0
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
        this.camera.targetRotY += dt * 0.11;
      }

      const ease = Math.min(1, dt * 8);
      this.camera.rotY += (this.camera.targetRotY - this.camera.rotY) * ease;
      this.camera.rotX += (this.camera.targetRotX - this.camera.rotX) * ease;
      this.camera.zoom += (this.camera.targetZoom - this.camera.zoom) * ease;

      if (this.settings.showPulses && this.geometry.spines.length > 0 && Math.random() < dt * 1.4) {
        const pick = this.geometry.spines[Math.floor(Math.random() * this.geometry.spines.length)];
        if (pick && this.visibleSegments.has(pick.segment)) {
          this._spawnPulseForNode(pick.id, false);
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
        if (now - start > 1600) {
          this.state.sproutMap.delete(id);
        }
      }
    }

    _render(now) {
      const ctx = this.ctx;
      const pal = this._getPalette();
      const glow = this.settings.glow;

      ctx.fillStyle = pal.bg;
      ctx.fillRect(0, 0, this.width, this.height);

      const somaP = this._project(this.geometry.soma);
      const bgGrad = ctx.createRadialGradient(
        somaP.x, somaP.y, 12,
        somaP.x, somaP.y, Math.max(this.width, this.height) * 0.58
      );
      bgGrad.addColorStop(0, hexToRgba(pal.somaOuter, 0.22 * glow));
      bgGrad.addColorStop(0.45, 'rgba(10, 16, 36, 0.14)');
      bgGrad.addColorStop(1, 'rgba(4, 6, 12, 0)');
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, this.width, this.height);

      for (const branch of this.geometry.branches) {
        if (!this.visibleSegments.has(branch.segment)) continue;
        const segColor = pal.segments[branch.segment] || '#60a5fa';
        const pts = branch.points.map((p) => this._project(p));
        if (pts.length < 2) continue;

        ctx.beginPath();
        ctx.moveTo(pts[0].x, pts[0].y);
        for (let i = 1; i < pts.length; i++) {
          ctx.lineTo(pts[i].x, pts[i].y);
        }
        const avgAlpha = pts.reduce((acc, p) => acc + p.depthAlpha, 0) / pts.length;
        ctx.strokeStyle = hexToRgba(segColor, this.settings.branchOpacity * avgAlpha);
        ctx.lineWidth = Math.max(0.6, branch.thickness * pts[0].scale);
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.stroke();
      }

      if (this.settings.showOpenPlans && this.geometry.axonPath.length > 1) {
        const aPts = this.geometry.axonPath.map((p) => this._project(p));
        ctx.beginPath();
        ctx.moveTo(aPts[0].x, aPts[0].y);
        for (let i = 1; i < aPts.length; i++) {
          ctx.lineTo(aPts[i].x, aPts[i].y);
        }
        ctx.strokeStyle = hexToRgba(pal.openPlanHalo, 0.32);
        ctx.lineWidth = Math.max(0.9, 1.8 * aPts[0].scale);
        ctx.stroke();

        for (const term of this.geometry.terminals) {
          const tPts = term.path.map((p) => this._project(p));
          ctx.beginPath();
          ctx.moveTo(tPts[0].x, tPts[0].y);
          ctx.quadraticCurveTo(tPts[1].x, tPts[1].y, tPts[2].x, tPts[2].y);
          ctx.strokeStyle = hexToRgba(pal.openPlan, 0.28 * tPts[2].depthAlpha);
          ctx.lineWidth = Math.max(0.6, 1.05 * tPts[2].scale);
          ctx.stroke();
        }
      }

      const drawList = [];

      for (const spine of this.geometry.spines) {
        if (!this.visibleSegments.has(spine.segment)) continue;
        const p = this._project(spine);
        const bp = this._project(spine.base);
        drawList.push({
          kind: 'spine',
          node: spine,
          p,
          bp,
          z: p.z
        });
      }

      if (this.settings.showOpenPlans) {
        for (const term of this.geometry.terminals) {
          const p = this._project(term);
          drawList.push({
            kind: 'terminal',
            node: term,
            p,
            z: p.z
          });
        }
      }

      drawList.sort((a, b) => b.z - a.z);
      this.projectedInteractive = [];

      let closestHit = null;
      let closestDist = 18;

      for (const item of drawList) {
        const { kind, node, p, bp } = item;
        const isSelected = this.interaction.selectedId === node.id;
        const sproutStart = this.state.sproutMap.get(node.id);
        const sproutFactor = sproutStart
          ? Math.min(1, (now - sproutStart) / 900)
          : 1;
        const sproutPulse = sproutStart ? Math.sin(sproutFactor * Math.PI) * 1.4 : 0;

        if (kind === 'spine') {
          const segColor = pal.segments[node.segment] || '#7dd3fc';
          ctx.beginPath();
          ctx.moveTo(bp.x, bp.y);
          ctx.lineTo(
            bp.x + (p.x - bp.x) * sproutFactor,
            bp.y + (p.y - bp.y) * sproutFactor
          );
          ctx.strokeStyle = hexToRgba(segColor, 0.45 * p.depthAlpha);
          ctx.lineWidth = Math.max(0.5, 0.85 * p.scale);
          ctx.stroke();

          const sx = bp.x + (p.x - bp.x) * sproutFactor;
          const sy = bp.y + (p.y - bp.y) * sproutFactor;
          const baseR = node.radius * this.settings.spineSize * p.scale * (0.4 + 0.6 * sproutFactor);
          const alpha = node.recency * p.depthAlpha;

          if (glow > 0.05) {
            const haloR = baseR * (3.2 + sproutPulse * 2.5);
            const grad = ctx.createRadialGradient(sx, sy, 0, sx, sy, haloR);
            grad.addColorStop(0, hexToRgba(segColor, (0.48 + sproutPulse * 0.25) * glow * alpha));
            grad.addColorStop(1, hexToRgba(segColor, 0));
            ctx.fillStyle = grad;
            ctx.beginPath();
            ctx.arc(sx, sy, haloR, 0, Math.PI * 2);
            ctx.fill();
          }

          ctx.fillStyle = isSelected ? '#e0f2fe' : hexToRgba(segColor, Math.min(1, alpha + 0.2));
          ctx.beginPath();
          ctx.arc(sx, sy, isSelected ? baseR * 1.45 : baseR, 0, Math.PI * 2);
          ctx.fill();

          if (isSelected) {
            ctx.strokeStyle = pal.somaCore;
            ctx.lineWidth = 1.3;
            ctx.beginPath();
            ctx.arc(sx, sy, baseR * 2.6, 0, Math.PI * 2);
            ctx.stroke();
          }

          const dist = Math.hypot(this.interaction.mouseX - sx, this.interaction.mouseY - sy);
          if (dist < closestDist) {
            closestDist = dist;
            closestHit = node;
          }
          this.projectedInteractive.push({ node, x: sx, y: sy, r: baseR });
        } else {
          const pulseWave = 0.88 + Math.sin(now * 0.0028 + hashString(node.id)) * 0.12;
          const baseR = node.radius * this.settings.spineSize * p.scale * pulseWave * (0.4 + 0.6 * sproutFactor);
          const alpha = p.depthAlpha;

          const haloR = baseR * (3.8 + sproutPulse * 2.2);
          const grad = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, haloR);
          grad.addColorStop(0, hexToRgba(pal.openPlan, (0.58 + sproutPulse * 0.25) * Math.max(0.35, glow) * alpha));
          grad.addColorStop(0.55, hexToRgba(pal.openPlanHalo, 0.18 * glow * alpha));
          grad.addColorStop(1, hexToRgba(pal.openPlan, 0));
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(p.x, p.y, haloR, 0, Math.PI * 2);
          ctx.fill();

          ctx.fillStyle = isSelected ? '#ffffff' : hexToRgba(pal.openPlan, 0.92 * alpha);
          ctx.beginPath();
          ctx.arc(p.x, p.y, isSelected ? baseR * 1.35 : baseR, 0, Math.PI * 2);
          ctx.fill();

          if (isSelected) {
            ctx.strokeStyle = '#ffffff';
            ctx.lineWidth = 1.2;
            ctx.beginPath();
            ctx.arc(p.x, p.y, baseR * 2.4, 0, Math.PI * 2);
            ctx.stroke();
          }

          const dist = Math.hypot(this.interaction.mouseX - p.x, this.interaction.mouseY - p.y);
          if (dist < closestDist + 3) {
            closestDist = dist;
            closestHit = node;
          }
          this.projectedInteractive.push({ node, x: p.x, y: p.y, r: baseR });
        }
      }

      if (this.interaction.hoveredNode !== closestHit) {
        this.interaction.hoveredNode = closestHit;
        this.canvas.style.cursor = closestHit ? 'pointer' : (this.interaction.dragging ? 'grabbing' : 'grab');
      }

      if (this.settings.showPulses) {
        for (const pulse of this.state.pulses) {
          const pt = this._samplePath(pulse.path, Math.max(0, Math.min(1, pulse.t)));
          const pp = this._project(pt);
          const r = pulse.size * pp.scale;
          const grad = ctx.createRadialGradient(pp.x, pp.y, 0, pp.x, pp.y, r * 3.5);
          grad.addColorStop(0, hexToRgba(pulse.color, 0.85 * pp.depthAlpha));
          grad.addColorStop(1, hexToRgba(pulse.color, 0));
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(pp.x, pp.y, r * 3.5, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      const pulseSpeed = this.state.recording ? 0.008 : (this.state.encoding ? 0.012 : 0.0022);
      const somaPulse = 1 + Math.sin(now * pulseSpeed) * (this.state.recording || this.state.encoding ? 0.18 : 0.06);
      const somaR = 13 * somaP.scale * somaPulse;

      const outerHalo = ctx.createRadialGradient(somaP.x, somaP.y, somaR * 0.2, somaP.x, somaP.y, somaR * 4.8);
      outerHalo.addColorStop(0, hexToRgba(pal.somaCore, 0.72 * Math.max(0.4, glow)));
      outerHalo.addColorStop(0.28, hexToRgba(pal.somaHalo, 0.34 * glow));
      outerHalo.addColorStop(0.65, hexToRgba(pal.somaOuter, 0.14 * glow));
      outerHalo.addColorStop(1, hexToRgba(pal.somaOuter, 0));
      ctx.fillStyle = outerHalo;
      ctx.beginPath();
      ctx.arc(somaP.x, somaP.y, somaR * 4.8, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = pal.somaCore;
      ctx.beginPath();
      ctx.arc(somaP.x, somaP.y, somaR * 0.48, 0, Math.PI * 2);
      ctx.fill();

      if (this.state.recording || this.state.encoding) {
        const ringR = somaR * (1.8 + ((now * 0.002) % 1.8));
        const ringAlpha = Math.max(0, 0.55 - ((now * 0.002) % 1.8) * 0.3);
        ctx.strokeStyle = hexToRgba(pal.somaCore, ringAlpha);
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(somaP.x, somaP.y, ringR, 0, Math.PI * 2);
        ctx.stroke();
      }

      if (this.settings.showLabels) {
        ctx.font = `500 ${this.settings.labelSize}px "JetBrains Mono", ui-monospace, monospace`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        for (const lbl of this.geometry.segmentLabels) {
          if (!this.visibleSegments.has(lbl.segment)) continue;
          const lp = this._project(lbl);
          ctx.fillStyle = hexToRgba('#cbd5e1', 0.62 * lp.depthAlpha);
          ctx.fillText(lbl.segment, lp.x, lp.y);
        }
      }

      if (closestHit) {
        const match = this.projectedInteractive.find((item) => item.node.id === closestHit.id);
        if (match) {
          this._drawTooltip(match.x, match.y, closestHit);
        }
      }
    }

    _drawTooltip(x, y, node) {
      const ctx = this.ctx;
      const isPlan = node.type === 'plan';
      const label = isPlan ? node.data.text : node.data.title;
      const meta = isPlan
        ? `OPEN PLAN · ${node.segment.toUpperCase()}`
        : `${node.segment.toUpperCase()} · ${(node.data.detected_language || 'en').toUpperCase()}`;

      const maxChars = 46;
      const text = label.length > maxChars ? `${label.slice(0, maxChars - 1)}…` : label;

      ctx.font = '500 11px "JetBrains Mono", ui-monospace, monospace';
      const textW = ctx.measureText(text).width;
      ctx.font = '500 9px "JetBrains Mono", ui-monospace, monospace';
      const metaW = ctx.measureText(meta).width;

      const boxW = Math.max(textW, metaW) + 22;
      const boxH = 42;
      let bx = x + 14;
      let by = y - boxH - 10;
      if (bx + boxW > this.width - 12) bx = x - boxW - 14;
      if (by < 12) by = y + 14;

      ctx.fillStyle = 'rgba(7, 11, 22, 0.92)';
      ctx.strokeStyle = isPlan ? 'rgba(94, 234, 212, 0.45)' : 'rgba(125, 211, 252, 0.35)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(bx, by, boxW, boxH, 6);
      ctx.fill();
      ctx.stroke();

      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.font = '600 9px "JetBrains Mono", ui-monospace, monospace';
      ctx.fillStyle = isPlan ? '#5eead4' : '#7dd3fc';
      ctx.fillText(meta, bx + 11, by + 7);

      ctx.font = '500 11px "Inter", system-ui, sans-serif';
      ctx.fillStyle = '#e2e8f0';
      ctx.fillText(text, bx + 11, by + 21);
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
