# Synapse | Async Brainstorm & Execution Engine

An asynchronous team alignment and execution platform built to transform messy brainstorm notes and multi-speaker audio recordings into structured Notion-ready action plans. 

Engineered with a **Zero-Server Architecture (BYO-Key)**, ensuring complete data privacy, client-side execution, and zero operational infrastructure costs.

---

## The Business Problem
Remote-first startups and agencies lose countless hours navigating chaotic Slack voice notes, Loom recordings, and unstructured brainstorming meetings. The friction isn't capturing ideas—it's distilling who agreed to what, assigning task ownership, and identifying unaddressed operational risks before execution starts.

## Core Capabilities
* **Multimodal Meeting Ingestion:** Directly processes text notes or raw audio files (`.mp3`, `.wav`, `.m4a`) in-browser via Base64 binary parsing.
* **Speaker & Idea Clustering:** Detects participants, assigns color-coded identity tags, and categorizes ideas by consensus state (*Approved*, *In Discussion*, *Discarded*).
* **Deterministic Action Matrix:** Compiles tasks with direct assignees, priority scoring, and binary success criteria (*Definition of Done*).
* **Blindspot & Risk Detection:** Audits unaddressed gaps, unanswered questions, and strategic friction points from the session.
* **1-Click Notion/Slack Sync:** Instantly copies cleanly formatted Markdown checklists.

## Technical Architecture
* **Frontend:** Vanilla JavaScript (ES6+), Tailwind CSS, Single-Page Responsive UI.
* **AI Orchestration:** Gemini 2.5 Flash Multimodal API via browser-native `fetch`.
* **Security & Costs:** Client-side BYO-Key pattern (`localStorage`). No intermediary Node/Python server; zero API hosting bills, infinite horizontal scalability.

## Quick Start
1. Clone the repository:
   ```bash
   git clone [https://github.com/YOUR_USERNAME/synapse-engine.git](https://github.com/YOUR_USERNAME/synapse-engine.git)
