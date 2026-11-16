# DESIGN.md — Sentinel: Fast, Fact-Grounded Chat Agent with Web Search

Sentinel is a real-time, fact-grounded chat agent equipped with a single tool: **web search**. It is engineered to excel at conversational memory, temporal grounding ("since Monday", "on 3 November"), and live factual diffing without hallucination or latency bloat.

---

## 1. How It Works

### End-to-End System Topology

```text
┌─────────────────────────────────────────────────────────────────────────────────────────────┐
│                                SENTINEL SYSTEM TOPOLOGY                                     │
└─────────────────────────────────────────────────────────────────────────────────────────────┘

 ┌───────────────────────────┐         ┌─────────────────────────┐         ┌─────────────────────────────────┐
 │       CLIENT LAYER        │         │     STREAMING EDGE      │         │      SENTINEL AGENT ENGINE      │
 │                           │         │                         │         │                                 │
 │  ┌─────────────────────┐  │  HTTP   │  ┌───────────────────┐  │  Handoff│  ┌───────────────────────────┐  │
 │  │   Next.js Chat UI   │──┼─────────┼─►│   API Dispatch    │──┼─────────┼─►│  LangGraph StateGraph     │  │
 │  │  • Optimistic UI    │  │         │  │  • Zod Validation │  │         │  │  • Deterministic Node Plan│  │
 │  │  • Streamed Tokens  │  │         │  └───────────────────┘  │         │  │  • Bounded Replan/Retry   │  │
 │  └──────────▲──────────┘  │         │                         │         │  └─────────────┬─────────────┘  │
 │             │             │   SSE   │  ┌───────────────────┐  │  Stream │                │                │
 │             │             │◄────────┼──│ SSE Event Stream  │◄─┼─────────┼────────────────┤                │
 │             │             │ Events  │  │ • Token Delivery  │  │         │                ▼                │
 │             │             │         │  │ • Tool States     │  │         │   ┌─────────────────────────┐   │
 │             │             │         │  └───────────────────┘  │         │   │  Web Search Tool        │   │
 │             │             │         │                         │         │   │  (Tavily/Google Search) │   │
 │             │             │         │                         │         │   └────────────┬────────────┘   │
 │             │             │         │                         │         │                │                │
 │             │             │         │                         │         │                ▼                │
 │  ┌──────────┴──────────┐  │         │                         │         │   ┌─────────────────────────┐   │
 │  │ User Interaction    │  │         │                         │         │   │  Chronological Memory   │   │
 │  │ • Natural Language  │  │         │                         │         │   │  • Time-Indexed History │   │
 │  │ • Client Timestamp  │  │         │                         │         │   │  • Exact Entity Recall  │   │
 │  └─────────────────────┘  │         │                         │         │   └─────────────────────────┘   │
 └───────────────────────────┘         └─────────────────────────┘         └─────────────────────────────────┘
```

### Agent Execution Lifecycle (State Machine)

```text
┌─────────────────────────────────────────────────────────────────────────────────────────────┐
│                        AGENT EXECUTION LIFECYCLE (STATE MACHINE)                            │
└─────────────────────────────────────────────────────────────────────────────────────────────┘

 [ Incoming User Prompt ]
 (e.g. "Has any pricing changed since Monday on CRM tools?")
             │
             ▼
 ┌────────────────────────────────────────────────┐
 │ 1. INGEST & TEMPORAL NORMALIZATION             │
 │    • Injects current UTC timestamp             │
 │    • Resolves "Monday" -> 2026-11-10           │
 └───────────────────────┬────────────────────────┘
                         │
                         ▼
             /───────────────────────\
            <  Prior Context Needed?  >
             \───────────────────────/
                   │           │
          Yes      │           │  No
     ┌─────────────┘           └───────────────────────┐
     ▼                                                 ▼
 ┌───────────────────────────────┐         ┌───────────────────────────────┐
 │ 2. CHRONOLOGICAL RECALL       │         │ 3. TARGETED SEARCH FORMULATION│
 │    • Query session state      │────────►│    • Inject date window       │
 │    • Retrieve past tools/price│         │    • Query: [Entity] pricing  │
 └───────────────────────────────┘         └───────────────┬───────────────┘
                                                           │
                                                           ▼
 ┌───────────────────────────────┐         ┌───────────────────────────────┐
 │ 5. DETERMINISTIC FACT DIFFING │         │ 4. EXECUTE WEB SEARCH TOOL    │
 │    • Compare Memory vs Live   │◄────────│    • Fetch live web snippets  │
 │    • Calculate exact deltas   │         │    • Parse candidate URLs     │
 └───────────────┬───────────────┘         └───────────────────────────────┘
                 │
                 ▼
 ┌────────────────────────────────────────────────┐
 │ 6. STREAM RESPONSE WITH CITATIONS              │
 │    • Markdown response stream (SSE)            │
 │    • Verifiable inline [Source](url) links     │
 └───────────────────────┬────────────────────────┘
                         │
                         ▼
 ┌────────────────────────────────────────────────┐
 │ 7. PERSIST TIMESTAMPTED STATE                  │
 │    • Save turn Q&A and newly verified facts    │
 │    • Ready for next temporal delta query       │
 └────────────────────────────────────────────────┘
```

1. **Temporal Grounding & Normalization:** When a prompt arrives (e.g. _"What did I ask on 3 November?"_ or _"Has pricing changed since Tuesday?"_), the agent anchors the current UTC timestamp and translates relative expressions into absolute ISO date boundaries before any search occurs.
2. **Chronological Context Retrieval:** The session memory indexes prior user inquiries and agent responses by turn timestamp. Queries asking about past discussions recall the exact entity state (e.g. the 5 CRM tools shortlisted previously).
3. **Targeted Search Query Formulation:** The agent constructs high-signal queries targeting delta indicators (e.g. `"HubSpot CRM pricing changes November 2026"`, `"Supabase Postgres pricing tiers"`).
4. **Fact Diffing & Verification:** Instead of blindly re-summarizing the web, the agent extracts the delta: comparing historical assertions in memory against the newly fetched web snippets.
5. **Low-Latency Streaming:** Tokens and search status events stream to the client via SSE, delivering sub-second perceived latency with direct markdown citations.

---

## 2. Why We Built It This Way

### A. Sub-Second Latency & Conversational Speed

- **Single-Turn Decision Paths:** Naive ReAct agents spend 4–8 seconds in iterative reflection loops. Sentinel uses a structured state graph that decides search parameters deterministically in a single forward pass when possible.
- **SSE Token Streaming:** The UI begins rendering response tokens within **< 1.2s**, streaming web tool invocation indicators (e.g. `Searching: "Supabase pricing updates..."`) so the user never stares at an idle spinner.

### B. High-Precision Temporal Grounding ("Getting Things Right")

The benchmark queries (_"since Monday"_, _"on 3 November"_) trip up generic LLMs because their pre-training has no concept of "today" and vector databases lose chronological sequence.

- Every conversation turn is stamped with immutable UTC time metadata.
- Date expressions are pre-parsed into search filters (`time_range: "week"` or exact published date thresholds), ensuring the search tool retrieves changes made _since_ that event, rather than historical articles from 2023.

### C. Fact Diffing vs. Pure Summarization

When asked _"Has any pricing changed?"_, an average agent simply searches and prints current prices, leaving the user to figure out what changed. Sentinel extracts the past reference value from memory, queries current live values, and formats the **delta** (e.g. _"$12 $\to$ $15/user/month on tier X, others unchanged"_).

### D. Natural, Direct Interaction ("Good to Talk To")

- No robotic preambles (_"Sure, I'll search the web for you"_).
- Inline markdown source links `[Domain](url)` for every factual assertion.
- Honest uncertainty: if a search returns ambiguous or paywalled data, the agent reports the exact variance rather than inventing numbers.

---

## 3. What We Considered and Rejected

| Architecture Considered                                | Why We Rejected It                                                                                                                                                                                    | What We Chose Instead                                                                                                                                                                 |
| :----------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Unbounded Autonomous ReAct Loop**                    | High token consumption, non-deterministic latency spikes (6–12s), and prone to infinite query thrashing when search results are noisy.                                                                | **LangGraph StateGraph:** Deterministic node transitions (`Ingest` $\to$ `Memory` $\to$ `Search` $\to$ `Diff` $\to$ `Stream`) with strict recursion caps.                             |
| **Vector RAG for Conversation Memory**                 | Cosine similarity ignores chronology. Searching for _"Postgres pricing"_ retrieves every Postgres mention in chat history regardless of date, failing queries like _"What did I ask on 3 November?"_. | **Timestamped Chronological Session Index:** Fast exact date-indexed memory retrieval augmented with entity tags.                                                                     |
| **Heavy Headless Browser (Playwright) for all search** | Playwright browser startup and DOM execution takes 3–5 seconds per page—unacceptable for an interactive chat agent.                                                                                   | **API Search Engine with targeted DOM extraction:** Fast API-based search (Tavily/Google) for instant snippets; deep browser extraction reserved solely for high-stakes verification. |
| **Monolithic Serverless Function**                     | Serverless cold starts and short execution timeouts break streaming and stateful multi-step verification.                                                                                             | **Decoupled Architecture:** Reactive Next.js UI frontend + dedicated stateful worker runtime communicating over SSE.                                                                  |

---

## 4. What We'd Do With Another Week

1. **Proactive Background Delta Nudges (Minimi Native Integration):**  
   Extend the agent from _reactive_ chat to _proactive_ background monitoring. If a user shortlists CRM tools or queries Postgres pricing, the agent registers a lightweight background watcher that periodically crawls changelogs and pushes a notification to the Mac menubar only when a meaningful price or feature delta occurs.
2. **Local-First SQLite + BM25 Hybrid Memory:**  
   Store session history and entity memory locally on-device using SQLite with BM25 full-text search and date indices, giving 0ms memory retrieval without remote database round-trips.
3. **Speculative Parallel Query Fan-Out:**  
   When a user asks about 5 distinct entities (e.g. _"5 shortlisted CRM tools"_), execute 5 search queries in parallel via `Promise.all` rather than sequentially, reducing multi-entity audit latency from 6s down to 1.5s.
4. **Confidence Score Badges on Citations:**  
   Tag citations with freshness and authority scores (e.g. official pricing domain vs. third-party blog post) so users can immediately evaluate source credibility.
