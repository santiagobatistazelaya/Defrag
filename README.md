# DEFRAG — Cortical Memory & Intent Graph (v2.0)

**DEFRAG** is a local-first cognitive memory interface inspired by human memory mechanisms (**encoding, consolidation, and retrieval**). It turns spoken or written thoughts in any language into a structured, time-indexed 3D biological neuron where every thought becomes a dendritic spine and open commitments glow as axon terminals until resolved.

## Core Architecture
- **Multilingual Voice & Text Encoding (`/api/encode.js`):** Accepts raw audio or text in any language via Gemini Flash (dynamic model discovery + strict JSON schema), transcribes in the original language, extracts concepts and open plans, and **discards raw audio immediately without storage**.
- **3D Bioluminescent Neuron Engine (`engine/neuron-canvas.js`):** Interactive HTML5 Canvas 3D-projected neuron with orbit/zoom camera, depth fade, semantic dendritic clusters, consolidation weights, synaptic pulses, and live sprouting animations.
- **Local-First Memory Vault (`engine/memory-store.js`):** Persists traces and open plans locally in `IndexedDB` with JSON export/import and a preloaded 14-day sample dataset.
- **Selectable UI Language:** English by default (`EN | ES | FR`), independent of the spoken/written input language.

## Deployment (Vercel)
1. Import this repository into Vercel (`Framework Preset: Other`).
2. Add `GEMINI_API_KEY` under **Settings → Environment Variables**.
3. Deploy.
