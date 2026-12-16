# ev-claw — Personal Persistent AI Agent (Claude Agent SDK)

**Note:** this doc is being restructured — the milestone tracker that used to live here is gone. What follows is a description of what's actually built (architecture, schema, tools, deviations from the original design), not a forward-looking plan.

**Notes from the last implementation pass, not yet re-verified live:**
- Autonomous task runner (task CRUD tools, contextBuilder active-tasks section, seeded `task_runner` scheduled job) is code-complete but `create_task`/`list_tasks`/`update_task_status` haven't been confirmed working end-to-end via a real chat message since a timeout bug fix (see below).
- Safety/confirmation rails (gating risky built-in tools like Bash/Write/Edit behind a Discord approve/deny flow) haven't been started.
- Packaging as a `launchd` background service (so it survives reboots without a terminal open) hasn't been started.

**Deviations from the original design, discovered during implementation:**
- `better-sqlite3` failed to compile against this machine's Node version (v26.8.1 — no prebuilt binary, native build breaks against its updated V8 API). Switched to Node's built-in `node:sqlite` module instead (zero native compilation). This only affects the DB layer; the schema design is unchanged.
- Discord replies aren't DM-only as originally scoped. It answers every owner message in DMs **and in server channels, with no `@mention` needed** (optionally narrowed to an allowlist via `EV_CLAW_CHANNEL_IDS`; an `@mention` still works anywhere). Non-owner messages are still ignored.
- **Per-channel conversations.** Each server channel and thread has its own history (`messages.conversation_id` = Discord channel id, added in migration `0002`). The channel's name and topic go into the prompt, with the topic treated as standing instructions for that channel. DMs are the "home" conversation (`conversation_id = 'dm'`), and they also include background turns (cron/watchdog/task_step, stored with `NULL`) because those are delivered by DM. Tasks stay global across channels. Chat has one serial lane per conversation, so a slow reply in one channel doesn't block another. Migrations now run every numbered `migrations/NNNN_*.sql` file once, in order, tracked in `schema_migrations`.
- **Per-channel durable notes.** `memory_notes` (in the original schema but unwired) now has `save_note`/`list_notes` tools (migration `0003` adds `conversation_id`), scoped to the calling channel via closure — the model never specifies a channel id itself. `contextBuilder` surfaces a channel's notes every turn, so a fact saved once stays available long after it scrolls out of the ~25-turn recent-message window. Lets a channel build dedicated knowledge over time (e.g. a trading channel's watchlist/strategy, a code channel's conventions) — set the channel's Discord topic to tell the model what to track there.
- Watchdog alerting isn't "alert on every failure" as originally scoped — live testing surfaced that this spams the owner (48 duplicate DMs in ~95 minutes during one test). Fixed to alert only on a state transition (healthy→failing, failing→recovered); see `scheduler/watchdogAlert.ts`.
- `schedule_type: 'cron'` isn't implemented yet — only `'interval'` jobs work for now (`scheduler/schedule.ts` throws a clear error for `'cron'`). Real cron-string parsing (e.g. via the `cron-parser` package) is deferred until an actual need for it shows up, per YAGNI; the watchdog/prompt use cases built so far only needed interval scheduling.
- No chat-driven way to create scheduled jobs yet — `scripts/add-job.ts` is a stopgap CLI for creating `scheduled_jobs` rows directly.
- **Cross-channel "overview" digest.** A channel in `EV_CLAW_OVERVIEW_CHANNEL_IDS` (e.g. a "general" channel for recaps) gets recent messages and notes from every *other* server channel merged into its context, labeled by channel name (migration `0004` adds `conversation_name` to both `messages` and `memory_notes`), on top of its own normal history. Never includes DMs. Unlike the other channel lists, this requires config to work at all — Sean added `general`/`trading`/`code`/`misc` channels and wanted `general` specifically to be able to recap the others.
- **Robinhood integration — read-only, explicit opt-in, no order placement.** Sean wants the trading channel to research and (eventually) trade on his real Robinhood account. This is a meaningfully different risk category from everything else built so far:
  - Robinhood has **no official API**. `src/integrations/robinhood/client.ts` talks to the same private/undocumented endpoints the mobile app uses (the same approach long-standing open-source projects like Python's `robin_stocks` take) — this **violates Robinhood's Terms of Service** (real account-suspension risk) and endpoint shapes can change without notice. The field names/paths in that file are based on public reverse-engineering writeups, **not verified against a live account** — there are no real credentials available to test with in this environment; expect to debug against real responses once Sean actually logs in.
  - **Scoped to read-only** for now (portfolio summary, positions, watchlist, quotes) — no buy/sell tool exists at all. Real order execution is deliberately deferred: every custom tool built so far auto-executes with zero human approval (fine for local SQLite writes; not fine for real money), and the confirmation-gate infrastructure (`canUseTool`, Discord approve/deny, default-deny-on-timeout) was never built. Trade execution needs at least a basic version of that gate first.
  - **Explicit allowlist, default-off.** `EV_CLAW_TRADING_CHANNEL_IDS` works opposite to the other channel-list env vars: empty means Robinhood tools exist *nowhere*, not everywhere — gated via `isTradingChannel()` in `agent/tools/index.ts`, checked fresh every turn in `brain.ts` before the tools are even registered in that turn's MCP server (not just hidden from an otherwise-universal tool set).
  - **Login stays out of Discord.** `scripts/robinhood-login.ts` is a manual CLI the user runs themselves (never the bot process) specifically so an MFA code never travels through a chat message. Resulting tokens persist in SQLite (migration `0005`, `robinhood_session` singleton row) and auto-refresh; the bot picks up the session with no further action until the refresh token itself eventually expires.

---

## Context

Sean wants a personal, always-on AI agent — the kind of thing he referred to as "OpenClaw" — that lives on his Mac, is reachable via chat, remembers things across restarts, and can both react to him and act on its own (scheduled checks, autonomous task progress, monitoring/alerts). His `ev-claw` GitHub repo (`github.com/seansylee/ev-claw`) started out empty (just a README) — this plan builds the project from scratch inside it.

Confirmed requirements from Sean:
- **Purpose**: combine personal assistant/chat, autonomous task/goal runner, scheduled automation, and monitoring/watchdog in one system.
- **Interface**: Discord (DMs, plus server channels with a separate conversation per channel, no @mention needed), single-user (Sean only).
- **Deployment**: Mac background service, survives terminal close, restarts on crash/login.
- **Runtime**: TypeScript/Node.js with `@anthropic-ai/claude-agent-sdk`.
- **Memory**: SQLite (single local `.db` file, via `node:sqlite`) — conversation history, preferences, task state, monitoring history.
- **Scheduling**: both an interval/cron-style loop and event-driven (Discord messages, future webhooks).

## Verified SDK facts (checked against current docs, not memory)

- Package: `@anthropic-ai/claude-agent-sdk`. Core call: `query({ prompt, options })`, an async generator; `prompt` can be a plain string for single-shot turns.
- Custom tools: `tool(name, description, zodSchema, handler)` + `createSdkMcpServer({ name, version, tools })` passed via `options.mcpServers`.
- `options.tools`/`allowedTools`/`disallowedTools` gate which tools exist/auto-run; `options.canUseTool` is an async callback that can stay pending indefinitely — this is the primitive for a Discord approve/deny gate. **Never use `permissionMode: "bypassPermissions"`** — it defeats `canUseTool` entirely.
- SDK session resume (JSONL under `~/.claude/projects/...`) is built for one linear conversation tied to a cwd. Since ev-claw has multiple concurrent trigger types (chat/cron/watchdog/task-step), **we deliberately skip SDK session resume** and do fresh single-shot `query()` calls per turn, reconstructing context manually from SQLite each time. This matches the "recency + explicit state, no embeddings" requirement directly.
- `ANTHROPIC_API_KEY` is read automatically from `process.env` (confirmed via installed package types — no need to pass it through `options.env`).
- The final assistant reply text is `message.result` on the stream message where `type === "result"` and `subtype === "success"`.

**To verify during implementation (not blocking, but check first):**
1. ~~How `query()` picks up `ANTHROPIC_API_KEY`~~ — confirmed, see above.
2. Whether the SDK needs a `claude` CLI binary on `$PATH` or is fully self-contained via `npm install` — matters because launchd's `$PATH` is minimal. (Docs say self-contained via a bundled per-platform binary; not yet re-verified under launchd specifically.)
3. Exact `hooks` (`PreToolUse`) shape if adding a hard-deny floor alongside `canUseTool`.
4. Pick an explicit `options.model` rather than relying on the default — done (`config.model`, defaults to `claude-sonnet-5`).

## Architecture

Single Node.js process, single SQLite file, one Discord bot connection. No microservices, no external queue/broker.

```
Discord layer (discord.js, DMs from OWNER_DISCORD_ID only)
        │                              Scheduler (60s tick over scheduled_jobs)
        ▼                                       │
┌─────────────── Two-lane FIFO queue ───────────┴──────────────┐
│  interactive lane (chat, serial)   background lane (cron/watchdog/task-step, serial) │
└───────────────────────────┬───────────────────────────────────┘
                             ▼
                 Agent/brain layer: buildContext() from SQLite
                 → query() one-shot call → canUseTool safety gate
                 → custom tools (task/memory/schedule/notify)
                             ▼
                 SQLite (node:sqlite, one file)
```

**Why two lanes, not one:** a `canUseTool` confirmation can stay pending for minutes waiting on a Discord button. One global lane would let a slow background approval freeze chat responsiveness. Two independent serial lanes bound the blast radius: background work never blocks chat, and each lane's own serialization prevents two jobs racing on the same DB rows or double-firing a tool.

**Cost control:** the scheduler tick itself is cheap local SQL ("which jobs are due"); it only enqueues a job when due, and simple watchdog checks (e.g. "is this URL up") run in plain code, only invoking the LLM when something is actually noteworthy.

## SQLite schema (`node:sqlite`, ~7 tables)

- `messages` — append-only conversation log (`role`, `content`, `trigger_type`, timestamps).
- `tasks` — autonomous backlog (`title`, `status: pending|in_progress|blocked|done|cancelled`, `notes` scratchpad).
- `scheduled_jobs` — both cron and interval jobs, `job_type: watchdog|reminder|task_runner|custom_prompt` (a watchdog is just a job type, no separate table).
- `job_runs` — execution history per job; doubles as monitoring/watchdog history (`status: success|failure|alert|skipped`).
- `user_prefs` — simple KV.
- `memory_notes` — free-form facts the agent chose to remember, scoped per conversation (`conversation_id`, migration `0003`) so each channel builds its own durable knowledge.
- `pending_confirmations` — persists in-flight `canUseTool` approvals to disk so a crash/restart mid-approval doesn't leave a dangling promise; on boot, expire stale pending rows.
- `robinhood_session` — singleton row (OAuth tokens + a stable device id) for the unofficial Robinhood integration (migration `0005`); see Deviations.
- `messages`/`memory_notes` also carry `conversation_name` (migration `0004`) — the human-readable channel name, used to label cross-channel digests in "overview" channels.

## Memory → context feed

One `buildContext()` function runs before every `query()` call and assembles a flat text block: last ~25 conversation turns, active tasks, known preferences/facts, upcoming jobs and recent alerts, then the current trigger's content. This whole block is the `prompt` string — no system-prompt caching tricks needed since we're not using session resume. After the turn, persist the exchange to `messages`; task/schedule/note mutations happen as side effects of tool handlers writing to SQLite during the call.

## Tools & safety rails (the most important part of this design)

**Built-ins** (`options.tools`): `Read`/`Grep`/`Glob`/`WebSearch`/`WebFetch` auto-allow (read-only or no local side effects). `Write`/`Edit` auto-allow only inside a dedicated `~/ev-claw-workspace` scratch dir. `Bash` — small hardcoded read-only allowlist (`ls`, `cat`, `df`, `ps`, `date`, `whoami`) auto-runs; everything else requires confirmation. Add explicit `disallowedTools` hard-deny patterns for catastrophic commands (`rm -rf /*`, disk-erase commands) as a floor even a `canUseTool` bug can't bypass.

**Custom tools** (one in-process MCP server via `createSdkMcpServer`, built fresh each turn — `agent/tools/index.ts`): task CRUD (global across channels), `save_note`/`list_notes` (scoped to the calling channel via closure, no channel id param needed — `agent/tools/memoryTools.ts`), and `discord_notify` for proactive DMs from background jobs. Preferences and job scheduling (create/list auto-allow; `cancel_job` requires confirmation since silently losing a watchdog is a real mistake) aren't wired up as tools yet.

**Robinhood tools** (`agent/tools/robinhoodTools.ts`): `get_portfolio`/`get_positions`/`get_watchlist`/`get_quote` — all read-only, real brokerage data. Unlike every other tool here, these are gated at the tool-*registration* level, not just by model judgment: `isTradingChannel()` decides per turn whether they're even included in that turn's MCP server and `allowedTools`, based on the explicit `EV_CLAW_TRADING_CHANNEL_IDS` allowlist (empty = nowhere, opposite default from the other channel lists). No order-placement tool exists — see Deviations for why.

**`canUseTool` confirmation gate**: for anything not auto-safe, insert a `pending_confirmations` row, send Discord Approve/Deny buttons (`discord.js` `ButtonBuilder` + `createMessageComponentCollector` filtered to `OWNER_DISCORD_ID`), await resolution with a 10-minute timeout, **default-deny on timeout**. This default-deny-on-timeout plus disk-persisted pending state plus the hard `disallowedTools` floor is the core safety design for an unattended agent with real capability.

## Discord setup (pointer-level)

Create an application + bot in the Discord Developer Portal, enable the Message Content privileged intent plus `Guilds`/`GuildMessages`/`DirectMessages` gateway intents. Bots need to share a server with the user to DM — simplest path is a private server with just Sean and the bot. Hardcode/env `OWNER_DISCORD_ID` and silently ignore any other sender — this is what makes it single-user with no separate auth system.

## Background service: launchd (recommended over pm2)

Native to macOS, no extra always-running supervisor to maintain, restarts on crash (`KeepAlive`) and login (`RunAtLoad`). Plist at `~/Library/LaunchAgents/com.seanlee.ev-claw.plist` pointing at the absolute `node` path (resolve via `which node` — launchd's `$PATH` is minimal) and `dist/index.js`, with `StandardOutPath`/`StandardErrorPath` under `~/Library/Logs/ev-claw/`. Secrets stay in `.env`, loaded via `dotenv` at app startup, not in the plist. Control via `launchctl bootstrap gui/$UID <plist>`, `launchctl kickstart`, `launchctl list | grep ev-claw`.

## Config/secrets

`.env` at repo root (gitignored): `ANTHROPIC_API_KEY`, `DISCORD_BOT_TOKEN`, `OWNER_DISCORD_ID`, `DB_PATH`, `EV_CLAW_WORKSPACE_DIR`, `EV_CLAW_MODEL`, `EV_CLAW_CHANNEL_IDS`, `EV_CLAW_OVERVIEW_CHANNEL_IDS`, `ROBINHOOD_USERNAME`/`ROBINHOOD_PASSWORD`, `EV_CLAW_TRADING_CHANNEL_IDS`. Commit a `.env.example` with placeholders. `.gitignore`: `.env`, `*.db`, `dist/`, `node_modules/`, logs. Real keys must never be committed — if a secret is ever pasted into a chat/conversation rather than typed directly into `.env`, rotate it afterward (this has happened — the Anthropic key and Discord token were both pasted into chat during initial setup and should eventually be rotated).

## Project structure

```
ev-claw/
  package.json, tsconfig.json, tsconfig.build.json, .env.example, .gitignore, PLAN.md
  src/
    index.ts                  # boot: db, discord client + handlers + notify, cron loop
    config.ts                 # env loading + validation
    agent/
      brain.ts                 # runTurn(): buildContext() + query() + persist
      contextBuilder.ts         # per-channel history/notes + cross-channel overview digest
      tools/
        index.ts                # createEvClawTools(conversationId, name, opts) — fresh MCP server per turn
        taskTools.ts             # create_task/list_tasks/get_task/update_task_status (global)
        memoryTools.ts           # save_note/list_notes (scoped to the calling channel)
        robinhoodTools.ts        # get_portfolio/get_positions/get_watchlist/get_quote (read-only, gated)
    integrations/
      robinhood/client.ts       # unofficial Robinhood API client — see Deviations for the full disclosure
    db/
      client.ts, migrations/{0001_init,0002_conversations,0003_memory_notes_conversation,0004_channel_names,0005_robinhood_session}.sql
      repositories/{messages,tasks,scheduledJobs,jobRuns,memoryNotes,robinhoodSession}.ts
    discord/
      client.ts, handlers.ts    # owner-only auth, DM + per-channel routing, one interactive lane per conversation
      notify.ts                 # notifyOwner() — proactive DMs from background jobs
    scheduler/
      queue.ts                  # two-lane FIFO worker (interactive / background)
      cron.ts                   # tick loop over scheduled_jobs
      schedule.ts                # computeNextRunAt() — interval only so far, see Deviations
      watchdog.ts                # pure watchdog checks (url_reachability)
      watchdogAlert.ts            # state-transition alert decision (no-spam logic)
      runner.ts                  # dispatches a due job by job_type
    # not yet built:
    agent/permissions.ts       # canUseTool + auto-safe classification + hard deny rules
    discord/confirm.ts
    taskRunner/runner.ts
  scripts/
    add-job.ts                  # stopgap CLI for creating scheduled_jobs rows (until a chat-driven schedule_job tool exists)
    robinhood-login.ts           # manual, interactive login (incl. MFA) — never run by the bot itself
    launchd/com.seanlee.ev-claw.plist.example
  data/                          # sqlite file (gitignored)
```

## Testing approach

Vitest for the DB repository layer and pure scheduler/permission logic — cheap and deterministic. The live Discord/LLM integration isn't automated; that gets verified manually (send a real message, check the DB, confirm the Discord reply), optionally with a thin smoke test that mocks `query()` to exercise queue/DB wiring without real API calls.

## Critical files

- `src/agent/permissions.ts` — the `canUseTool` safety gate; the highest-stakes file given real, unattended capability.
- `src/agent/contextBuilder.ts` — defines what memory/state actually reaches the model each turn.
- `src/scheduler/queue.ts` — two-lane concurrency model preventing races/double tool calls.
- `src/db/migrations/0001_init.sql` — schema for tasks/jobs/messages/confirmations.
- `src/discord/confirm.ts` — Discord button approval flow tied to `canUseTool`.
- `scripts/launchd/com.seanlee.ev-claw.plist.example` — background service definition.
