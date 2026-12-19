# ev-claw — Personal Persistent AI Agent (Claude Agent SDK)

**Note:** this doc is being restructured — the milestone tracker that used to live here is gone. What follows is a description of what's actually built (architecture, schema, tools, deviations from the original design), not a forward-looking plan.

**Notes from the last implementation pass, not yet re-verified live:**
- **MTTP v4.0 options engine is PAUSED (2026-12-18), not in progress.** It is code-complete through the replay/performance harness but has five independently-sufficient blockers that guarantee zero trades, and is shipped signal-only with both flags off. Picking it back up means starting at B1/B3 (small, well-understood) then B2 (the risky one). Full detail in the Deviations section below — read that before touching `trading/mttp/`.
- Autonomous task runner (task CRUD tools, contextBuilder active-tasks section, seeded `task_runner` scheduled job) is code-complete but `create_task`/`list_tasks`/`update_task_status` haven't been confirmed working end-to-end via a real chat message since a timeout bug fix (see below).
- Safety/confirmation rails (gating risky built-in tools like Bash/Write/Edit behind a Discord approve/deny flow) haven't been started.
- Packaging as a `launchd` background service is done and verified live (2026-12-15): bootstrapped via `launchctl`, confirmed `state = running`, confirmed logs clean at `~/Library/Logs/ev-claw/`, and confirmed crash recovery directly — `kill -9`'d the process and a fresh PID came up within 3 seconds with a clean second boot in the logs. It now survives login/reboot (`RunAtLoad`) and crashes (`KeepAlive`) without anyone needing to keep a terminal open running `npm run dev`.

**Deviations from the original design, discovered during implementation:**
- `better-sqlite3` failed to compile against this machine's Node version (v26.8.1 — no prebuilt binary, native build breaks against its updated V8 API). Switched to Node's built-in `node:sqlite` module instead (zero native compilation). This only affects the DB layer; the schema design is unchanged.
- Discord replies aren't DM-only as originally scoped. It answers every owner message in DMs **and in server channels, with no `@mention` needed** (optionally narrowed to an allowlist via `EV_CLAW_CHANNEL_IDS`; an `@mention` still works anywhere). Non-owner messages are still ignored.
- **Per-channel conversations.** Each server channel and thread has its own history (`messages.conversation_id` = Discord channel id, added in migration `0002`). The channel's name and topic go into the prompt, with the topic treated as standing instructions for that channel. DMs are the "home" conversation (`conversation_id = 'dm'`), and they also include background turns (cron/watchdog/task_step, stored with `NULL`) because those are delivered by DM. Tasks stay global across channels. Chat has one serial lane per conversation, so a slow reply in one channel doesn't block another. Migrations now run every numbered `migrations/NNNN_*.sql` file once, in order, tracked in `schema_migrations`.
- **Per-channel durable notes.** `memory_notes` (in the original schema but unwired) now has `save_note`/`list_notes` tools (migration `0003` adds `conversation_id`), scoped to the calling channel via closure — the model never specifies a channel id itself. `contextBuilder` surfaces a channel's notes every turn, so a fact saved once stays available long after it scrolls out of the ~25-turn recent-message window. Lets a channel build dedicated knowledge over time (e.g. a trading channel's watchlist/strategy, a code channel's conventions) — set the channel's Discord topic to tell the model what to track there.
- Watchdog alerting isn't "alert on every failure" as originally scoped — live testing surfaced that this spams the owner (48 duplicate DMs in ~95 minutes during one test). Fixed to alert only on a state transition (healthy→failing, failing→recovered); see `scheduler/watchdogAlert.ts`.
- `schedule_type: 'cron'` isn't implemented yet — only `'interval'` jobs work for now (`scheduler/schedule.ts` throws a clear error for `'cron'`). Real cron-string parsing (e.g. via the `cron-parser` package) is deferred until an actual need for it shows up, per YAGNI; the watchdog/prompt use cases built so far only needed interval scheduling.
- No chat-driven way to create scheduled jobs yet — `scripts/add-job.ts` is a stopgap CLI for creating `scheduled_jobs` rows directly.
- **Per-channel model override.** `config.model` was global until Sean wanted `#trading` on Opus specifically. `EV_CLAW_TRADING_MODEL` (falls back to `EV_CLAW_MODEL` if unset) only applies to chat turns in a trading-allowlisted channel — background jobs (watchdogs, the task runner) always use the global model, so enabling this doesn't raise the cost of anything that fires automatically.
- **Cross-channel "overview" digest.** A channel in `EV_CLAW_OVERVIEW_CHANNEL_IDS` (e.g. a "general" channel for recaps) gets recent messages and notes from every *other* server channel merged into its context, labeled by channel name (migration `0004` adds `conversation_name` to both `messages` and `memory_notes`), on top of its own normal history. Never includes DMs. Unlike the other channel lists, this requires config to work at all — Sean added `general`/`trading`/`code`/`misc` channels and wanted `general` specifically to be able to recap the others.
- **Robinhood integration — official OAuth MCP, explicit opt-in, no trading enabled yet.** Sean wants the trading channel to research and (eventually) trade on his real Robinhood account. First attempt was an unofficial reverse-engineered client (password + MFA); mid-build, Sean found `https://agent.robinhood.com/mcp/trading` — a real, **official** Robinhood product (per `robinhood.com/us/en/support/articles/agentic-trading-overview/`), so the unofficial approach was scrapped entirely in favor of this:
  - **OAuth 2.1 + PKCE + Dynamic Client Registration (RFC 7591)**, confirmed live by probing the real endpoints (see `integrations/robinhood/oauth.ts` header comment for the exact probe responses): `agent.robinhood.com/mcp/trading` 401s with a `WWW-Authenticate` challenge → protected-resource metadata → authorization-server metadata (`authorization_endpoint`, `token_endpoint`, `registration_endpoint`, `token_endpoint_auth_methods_supported: ["none"]`) → dynamic client registration with a loopback redirect. **The full flow, including the authorization-code token exchange, has now been run live and works** — Sean completed a real login via `scripts/robinhood-oauth-login.ts` on 2026-12-15, and a follow-up `get_accounts` call against the authenticated server returned his actual two Robinhood accounts (confirming the separate Agentic-trading account from the point below is real on his account).
  - **Trading happens in a separate "Robinhood Agentic" account**, not Sean's main brokerage account — a safety boundary Robinhood built in themselves (he'd have to explicitly open that account). But Robinhood's own docs are explicit that they **do not enforce a confirmation step**: *"if you've asked your agent to take action without asking your approval, it can place trades without your confirmation."* So the M5 concern (no `canUseTool` gate exists in ev-claw yet) still fully applies — it just moved from "our own tool" to "this remote server's tools."
  - **Two independent gates, both still enforced.** (1) `isTradingChannel()` in `agent/tools/index.ts` — `EV_CLAW_TRADING_CHANNEL_IDS` is empty by default, meaning no channel even attempts to connect; Sean set it to `#trading`'s id only. (2) `ROBINHOOD_READONLY_TOOL_NAMES` in `integrations/robinhood/tools.ts` — was deliberately empty until a real login happened; now populated with 69 of the server's real 104 tools, hand-classified (only `get_*`/`search`/`preview_*`/`review_*`/`run_scan` made the cut — every `place_*`/`cancel_*`/`create_*`/`update_*`/`delete_*`/`add_*`/`remove_*`/`follow_*`/`unfollow_*`/`exercise_*`/`mark_*`/`decline_*` tool excluded, including harmless-looking mutations). `getRobinhoodMcpServerConfig()` still returns `undefined` for any channel not on the allowlist or before this list existed — the two gates compose, neither alone is sufficient.
  - **Login stays out of Discord and out of ev-claw entirely.** `scripts/robinhood-oauth-login.ts` is a manual CLI (never the bot process): it registers an OAuth client once (reused after), opens `robinhood.com/oauth` in a browser, and runs a one-shot local HTTP server on `EV_CLAW_ROBINHOOD_CALLBACK_PORT` to catch the redirect. Sean's password never touches any of our code at any point. Tokens persist in SQLite (migration `0005`, `robinhood_oauth` singleton row) and auto-refresh thereafter.
- **MTTP playbook automated trading — Sean's own `MTTP_1K_PLAYBOOK.md`, Mode A (SPY, CALL/long only) — autonomous detection AND execution, no per-trade approval, by Sean's explicit, twice-confirmed choice after I raised the risk directly** (see conversation: he was shown that this contradicted his own earlier "I will give the permission" wording, and confirmed fully autonomous anyway). Key design decisions:
  - **Fully deterministic — no LLM anywhere in the decide-or-execute path.** `trading/indicators.ts` (Wilder EMA/RSI/ATR/ADX-DMI, session VWAP, volume SMA — all unit-tested against hand-computed reference values) and `trading/mttpStrategy.ts` (playbook sections 6A-6D as exact arithmetic on bars, plus section 8 exits) decide entries/exits; `scheduler/tradingScanJob.ts` executes directly via `mcpClient.ts`, never through `query()`. The model never judges the chart — it would misjudge the same ambiguous conditions the playbook itself calls for human discretion on, especially under real-time pressure. Verified with a real parameter search during development: a single early bug (`findPullback`'s window always ended at the current bar, leaving no room for a separate trigger candle) and a leftover dead code line were both caught by the resulting unit tests, not by inspection.
  - **Section 6E's obstruction check is NOT implemented** — "no prior-day high/low, opening-range level, or 5-min swing high between entry and target" needs prior-day daily bars and opening-range tracking this module doesn't have. Entries don't check for this. R-multiple stop/target sizing (6E's other half) IS implemented.
  - **Mode A only, CALL/long only.** No PUT/short setups (shorting isn't safely assumable on the account) and no Mode B options spreads. Fixed $300 market-order position size per entry, per the playbook's own "default for the first 30 trades."
  - **The -$300 daily stop-loss is enforced via one shared function**, reading Robinhood's real `get_realized_pnl` (not a local ledger that could drift from reality): `integrations/robinhood/tradingGuard.ts::checkDailyLossLimit()`, used by both the now-dormant chat-facing `place_guarded_equity_order` tool and the scan job's entry path. Fails safe (blocks) on any error, missing field, or unresolvable account — see tradingGuard.ts's own header comment. **Exits are never blocked by this check** — closing a position is how risk gets reduced, not increased, so a hit stop-loss shouldn't trap Sean in an open position.
  - **Separate state in `trading_state` (migration `0006`)**: today's trade count (reset on ET date rollover, capped at 3/day) and the open position's own stop/target levels (Robinhood's position data has no notion of our calculated risk levels). `scheduled_jobs.job_type` gained `'trading_scan'` (migration `0007`, a full table rebuild since SQLite can't ALTER a CHECK constraint) and is seeded automatically whenever a trading channel is configured, ticking every 60s — but the job itself is a no-op (`status: skipped`) unless `config.autoTradingEnabled` is also true, so seeding it doesn't turn anything on.
  - **5m/1m bars are restricted to today's regular session only** (`trading/marketClock.ts::todayMarketOpenUtc()`, DST-aware via `Intl.DateTimeFormat`) since `sessionVwap()` assumes every bar belongs to one session; 30m/15m bars can span many days since section A never uses VWAP.
  - **What's genuinely unverified**: the exit path's `get_equity_positions` call for `shares_available_for_sells` (the field name is confirmed — directly referenced in `place_equity_order`'s own schema description — but never exercised against a real open position, since the account was flat throughout development). The whole scanner has never run against a live market tick. "Exact arithmetic, unit-tested" is not the same claim as "backtested" or "proven to make money" — the playbook's own words: "the edge has not been backtested."
- **MTTP v4.0 — a second, separate engine (`trading/mttp/`), signal-only and PAUSED as of 2026-12-18.** Built from `~/Downloads/strategy.md` (an 809-line spec for a bidirectional SPY+QQQ *options* strategy), it is additive to and entirely independent of the v3.1 SPY-shares scanner above, which is byte-for-byte untouched per the spec's own versioning policy. Two flags, both default false: `EV_CLAW_MTTP_V4_ENABLED` starts the engine; `EV_CLAW_MTTP_V4_SIZING_ENABLED` lets it size positions and simulate fills. With the second unset it runs **signal-only** — every gate evaluated, every candidate journalled in full, no position ever opened.
  - **What's complete**: 18 trend gates, session/portfolio gates, the pullback state machine, T1_COMBINED plus the four research-only triggers (structurally unreachable from the live path, enforced by a static import-graph test), options chain/quote access, contract selection, sizing, the 8-priority exit ladder, order lifecycle, a replay harness sharing the live decision code, and the section 17 performance report. 411 tests, clean typecheck and build.
  - **Why it is paused and NOT merely disabled — five blockers, each independently sufficient to guarantee zero trades.** Four are code defects, all reproduced directly rather than inferred: **(B1)** `fetchInstruments` ignores the API's `next` cursor, and page one of SPY's 290 instruments covers strikes 150-670 while SPY trades near 705 — the engine never sees a single contract it is allowed to buy. **(B2)** 5m bars are fetched today-only, so Wilder ADX needs 29 bars = 11:55 ET while the entry window closes at 11:30; gates S5/S6 are unreachable every single day. This also violates §3.2, which wants continuous cross-day indicator history with only VWAP resetting — the today-only fetch was inherited from v3.1, where it was correct. **(B3)** The one-transition-per-candle rule is unenforced: `last_processed_bar_time` exists in the schema and the row interface but is never read or written, so the 5s poll re-processes the same 1m bar and a pullback self-invalidates in ~35 seconds of wall clock. **(B4)** No 20-session volume store, so RVOL gates always fail. **(B5, not a code defect)** the 0.50% premium cap is always the binding sizing constraint and scales with contract cost, so a compliant 0.65-0.80 delta ITM contract at $400-800 needs **$80k-160k** of equity against the ~$1,000 actually in the agentic account; `computeSizing` returns Q=0 regardless of signal quality. Re-deriving the caps for $1,000 means 50% of equity in one position and a ~6% daily risk budget — a different strategy, not a recalibration.
  - **The 80% win-rate objective was unreachable by construction and has been replaced, not merely missed.** The profit target (measured on the *bid* against the *ask* paid) sits ~2.1x further from entry than the technical stop, which makes wins the minority outcome no matter how good the filter is. `performanceAnalyzer.evaluateAcceptance` now derives break-even from realized win/loss magnitudes via `impliedBreakEvenWinRate()` instead of hardcoding 80%, and returns three states so a measured failure (REJECTED) is never confused with an unmeasurable one (INSUFFICIENT_EVIDENCE).
  - **A correction worth not re-deriving wrongly.** The first version of the audit claimed the strategy needed a 20-40 point edge over a coin flip. That was an error: it compared break-even for a +7.5%/-15% outcome pair against win probability for a +7.5%/-3.9% pair. Because the technical stop fires long before the premium stop, real loss per trade is ~3.9% of premium, not 15%, so break-even is ~42.7% against ~32% for a driftless walk — a **~9 point** requirement. Demanding but not outlandish. It survived review because the number was dramatic and pointed the way the analysis was already leaning, and was caught only by re-deriving the arithmetic from scratch when asked to act on it. Related: §10's `plannedLoss = 100*A*0.15` assumes the premium stop sets the loss and therefore overstates real per-trade risk 2.3x-6.2x; `computeSizing` now accepts `plannedLossPerContract` from the real stop distance.
  - **Deliberately not done**: `portfolioArbiter` is complete and tested but not wired into the scan loop (the portfolio lock already prevents double entry, but SPY/QQQ ties resolve by loop order rather than spread rank); eight §-compliance gaps remain, the sharpest being that `isEventCalendarCurrent()` is never called so the "halt if the calendar cannot be verified" rule is unenforced, and that fees are hardcoded to 0 in sizing. Regular-hours option spreads were **never verified** — testing ran at 04:54 ET against quotes 12.6 hours stale, showing a bid *below* intrinsic value, which cannot occur live. The 5-second freshness gate correctly rejected all of them, which is the one safety confirmed working.
  - **Known exposure, unaddressed by choice:** Sean's real Robinhood account numbers are hardcoded in `integrations/robinhood/tradingGuard.test.ts` and this repo is **public**. They predate the v4.0 work and are already in pushed history, so scrubbing current files is easy but purging history needs a force-push. Flagged and explicitly deferred.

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
- `robinhood_oauth` — singleton row (OAuth client registration + tokens) for the official Robinhood Trading MCP (migration `0005`); see Deviations.
- `messages`/`memory_notes` also carry `conversation_name` (migration `0004`) — the human-readable channel name, used to label cross-channel digests in "overview" channels.

## Memory → context feed

One `buildContext()` function runs before every `query()` call and assembles a flat text block: last ~25 conversation turns, active tasks, known preferences/facts, upcoming jobs and recent alerts, then the current trigger's content. This whole block is the `prompt` string — no system-prompt caching tricks needed since we're not using session resume. After the turn, persist the exchange to `messages`; task/schedule/note mutations happen as side effects of tool handlers writing to SQLite during the call.

## Tools & safety rails (the most important part of this design)

**Built-ins** (`options.tools`): `Read`/`Grep`/`Glob`/`WebSearch`/`WebFetch` auto-allow (read-only or no local side effects). `Write`/`Edit` auto-allow only inside a dedicated `~/ev-claw-workspace` scratch dir. `Bash` — small hardcoded read-only allowlist (`ls`, `cat`, `df`, `ps`, `date`, `whoami`) auto-runs; everything else requires confirmation. Add explicit `disallowedTools` hard-deny patterns for catastrophic commands (`rm -rf /*`, disk-erase commands) as a floor even a `canUseTool` bug can't bypass.

**Custom tools** (one in-process MCP server via `createSdkMcpServer`, built fresh each turn — `agent/tools/index.ts`): task CRUD (global across channels), `save_note`/`list_notes` (scoped to the calling channel via closure, no channel id param needed — `agent/tools/memoryTools.ts`), and `discord_notify` for proactive DMs from background jobs. Preferences and job scheduling (create/list auto-allow; `cancel_job` requires confirmation since silently losing a watchdog is a real mistake) aren't wired up as tools yet.

**Robinhood** is not a local tool at all — `integrations/robinhood/tools.ts`'s `getRobinhoodMcpServerConfig()` returns a remote `McpHttpServerConfig` (`{type: 'http', url, headers}`) pointing at `agent.robinhood.com/mcp/trading`, wired into `brain.ts`'s `mcpServers` alongside the local `ev-claw` server. Two independent gates, both default-closed — see Deviations for the full reasoning: `isTradingChannel()` (channel allowlist) and `ROBINHOOD_READONLY_TOOL_NAMES` (a hardcoded, deliberately-empty tool allowlist that must be populated by hand after a real login).

**`canUseTool` confirmation gate**: for anything not auto-safe, insert a `pending_confirmations` row, send Discord Approve/Deny buttons (`discord.js` `ButtonBuilder` + `createMessageComponentCollector` filtered to `OWNER_DISCORD_ID`), await resolution with a 10-minute timeout, **default-deny on timeout**. This default-deny-on-timeout plus disk-persisted pending state plus the hard `disallowedTools` floor is the core safety design for an unattended agent with real capability.

## Discord setup (pointer-level)

Create an application + bot in the Discord Developer Portal, enable the Message Content privileged intent plus `Guilds`/`GuildMessages`/`DirectMessages` gateway intents. Bots need to share a server with the user to DM — simplest path is a private server with just Sean and the bot. Hardcode/env `OWNER_DISCORD_ID` and silently ignore any other sender — this is what makes it single-user with no separate auth system.

## Background service: launchd (recommended over pm2) — live

Native to macOS, no extra always-running supervisor to maintain, restarts on crash (`KeepAlive`) and login (`RunAtLoad`). The real plist lives at `scripts/launchd/com.seanlee.ev-claw.plist` in the repo (installed as a copy at `~/Library/LaunchAgents/com.seanlee.ev-claw.plist`, since launchd only reads from that exact location) — absolute `node` path (`which node` — launchd's `$PATH` is minimal; it's also set explicitly via `EnvironmentVariables` in the plist as a defensive measure), `WorkingDirectory` set to the repo root (relative paths in `.env`, like `DB_PATH`, resolve against this, not launchd's default cwd), `StandardOutPath`/`StandardErrorPath` under `~/Library/Logs/ev-claw/`. Secrets stay in `.env`, loaded via `dotenv` at app startup, not in the plist.

Control: `launchctl bootstrap gui/$UID ~/Library/LaunchAgents/com.seanlee.ev-claw.plist` (install/start), `launchctl print gui/$UID/com.seanlee.ev-claw` (status — look for `state = running`), `launchctl list | grep ev-claw`. To pick up code changes: rebuild (`npm run build`) then `launchctl kickstart -k gui/$UID/com.seanlee.ev-claw` (the `-k` kills and relaunches). To fully remove: `launchctl bootout gui/$UID/com.seanlee.ev-claw`.

## Config/secrets

`.env` at repo root (gitignored): `ANTHROPIC_API_KEY`, `DISCORD_BOT_TOKEN`, `OWNER_DISCORD_ID`, `DB_PATH`, `EV_CLAW_WORKSPACE_DIR`, `EV_CLAW_MODEL`, `EV_CLAW_CHANNEL_IDS`, `EV_CLAW_OVERVIEW_CHANNEL_IDS`, `EV_CLAW_TRADING_CHANNEL_IDS`, `EV_CLAW_ROBINHOOD_CALLBACK_PORT`. No Robinhood secret belongs here — that login is OAuth, handled entirely by `scripts/robinhood-oauth-login.ts`. Commit a `.env.example` with placeholders. `.gitignore`: `.env`, `*.db`, `dist/`, `node_modules/`, logs. Real keys must never be committed — if a secret is ever pasted into a chat/conversation rather than typed directly into `.env`, rotate it afterward (this has happened — the Anthropic key and Discord token were both pasted into chat during initial setup and should eventually be rotated).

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
        index.ts                # createEvClawTools(conversationId, name) + isTradingChannel() — fresh MCP server per turn
        taskTools.ts             # create_task/list_tasks/get_task/update_task_status (global)
        memoryTools.ts           # save_note/list_notes (scoped to the calling channel)
    integrations/
      robinhood/
        oauth.ts                 # OAuth 2.1 + PKCE + Dynamic Client Registration against the real server
        session.ts                # ensureClientRegistration()/getValidAccessToken(), auto-refresh
        tools.ts                  # getRobinhoodMcpServerConfig() — the two default-closed gates, see Deviations
    db/
      client.ts, migrations/{0001_init,0002_conversations,0003_memory_notes_conversation,0004_channel_names,0005_robinhood_oauth}.sql
      repositories/{messages,tasks,scheduledJobs,jobRuns,memoryNotes,robinhoodOAuth}.ts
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
    robinhood-oauth-login.ts      # manual, interactive OAuth login (browser + local callback) — never run by the bot itself
    launchd/com.seanlee.ev-claw.plist   # installed at ~/Library/LaunchAgents/ — see Background service section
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
- `scripts/launchd/com.seanlee.ev-claw.plist` — background service definition; live and running.
