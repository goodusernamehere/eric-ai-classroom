# Eric's OpenMAIC classroom

Fork of [OpenMAIC](https://github.com/THU-MAIC/OpenMAIC) (MIT, Copyright (c) 2026 THU-MAIC). Keep `LICENSE` and that attribution.

The hosted app is https://openmaic-fb1c.apps.grok.bot (private, Grok Bot sign-in). It is not updated by a git push. Do not publish a change that has not been built, and do not edit `cursor/identity.ts` or add a password gate. `DATABASE_URL` and `DEEPSEEK_API_KEY` are injected by the host; never commit them. `next.config` must keep `output: 'standalone'` except on Vercel. Chat is DeepSeek (`config/openmaic.deepseek.yml`, `deepseek-flash`). Image and video providers stay off.

## Run locally

Node 22.19 or newer. From the repo root:

```bash
pnpm install
cp .env.example .env.local
```

Set `PERSISTENCE_POSTGRES_PASSWORD` in the shell or in a `.env` file next to `docker-compose.yml` (Compose does not read `.env.local`). There is no default password.

```bash
pnpm db:up
```

Uncomment `DATABASE_URL` in `.env.local` and use that same password. Put `DEEPSEEK_API_KEY` in `.env.local` only when you need a real model call. Then `pnpm dev` and open http://localhost:3000.

## Whiteboard DSML bug (not fixed)

In a classroom, asking the teacher to draw or explain visually leaves the Interactive Whiteboard blank. The chat bubble shows raw DeepSeek tool markup, such as `<|DSML|invoke name="action">`, `<|DSML|parameter name="name">wb_draw_shape`, and `function_calls`. DeepSeek also uses fullwidth `｜` bars.

What we know, and did not change:

- The live teacher is the legacy Pi child. `OPENMAIC_ENABLE_PI_NATIVE_CHILD_RUNTIME` is unset.
- `lib/chat/pi/tools/call-agent.ts` builds the whiteboard tools, then starts the agent with `tools: []` and an empty allow-list. The prompt (`lib/chat/pi/prompts.ts`, schemas in `lib/chat/pi/tool-schemas.ts`) asks for a JSON action array. Tests require that wording; do not turn the prompt into tool-call instructions.
- `lib/agent/runtime/stream-fn.ts` sends OpenAI `tools` only for tools the agent actually has. With none, DeepSeek writes DSML into the text stream instead of `tool_calls`.
- `lib/chat/structured-output.ts` parses JSON actions only, so the markup is shown and no whiteboard action runs.
- Thinking is already disabled for this host. Do not force `tool_choice: required`.

Suspected files: `lib/chat/pi/tools/call-agent.ts`, `lib/chat/pi/prompts.ts`, `lib/chat/pi/tool-schemas.ts`, `lib/chat/structured-output.ts`, `lib/agent/runtime/stream-fn.ts`, `lib/chat/pi/tools/classroom-actions.ts`, `lib/ai/providers.ts`.

No parser or test was written. A passing check is a mocked stream (see `tests/lib/chat/pi/call-agent-json-actions.test.ts`) where "draw a titration curve" emits whiteboard actions, including a line chart, and the visible chat has no DSML. This VM has no DeepSeek key, so do not depend on a live model call. There was no whiteboard code in progress, so there is no `wip/whiteboard-dsml` branch.
