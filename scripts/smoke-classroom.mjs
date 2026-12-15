/**
 * Fresh-browser smoke test: a short topic becomes a classroom, and a small
 * PDF is parsed on the home page.
 *
 *   DATABASE_URL=postgres://openmaic:openmaic-dev@127.0.0.1:5432/openmaic \
 *     node scripts/smoke-classroom.mjs
 *
 * Starts a local OpenAI-compatible stand-in for DeepSeek, then the app on
 * port 3010 with that stand-in as the chat provider. No saved browser
 * settings. Needs Google Chrome and PostgreSQL.
 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { chromium } from '@playwright/test';
import { PDFDocument, StandardFonts } from 'pdf-lib';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const APP_PORT = 3010;
const MOCK_PORT = 4010;
const BASE = `http://127.0.0.1:${APP_PORT}`;
const DATABASE_URL =
  process.env.DATABASE_URL ?? 'postgres://openmaic:openmaic-dev@127.0.0.1:5432/openmaic';

function answerFor(messages) {
  const text = messages
    .map((message) => (typeof message?.content === 'string' ? message.content : ''))
    .join('\n');
  if (text.includes('"outlines"') || /scene outline/i.test(text)) {
    return JSON.stringify({
      languageDirective: 'Teach in English.',
      courseTitle: 'Leaves',
      outlines: [
        {
          id: 'smoke-1',
          type: 'slide',
          title: 'Leaves',
          description: 'Plants use light to make sugar.',
          keyPoints: ['light', 'sugar'],
          order: 0,
        },
      ],
    });
  }
  if (text.includes('voiceDesign')) {
    const avatar = text.match(/\/avatars\/[A-Za-z0-9._-]+/)?.[0] ?? '/avatars/instructor.png';
    const color = text.match(/#[0-9A-Fa-f]{6}/)?.[0] ?? '#2563eb';
    return JSON.stringify({
      agents: [
        {
          name: 'Ada',
          role: 'teacher',
          persona: 'Clear and kind. She explains one idea at a time.',
          voiceDesign: {
            identity: 'adult female teacher',
            gender: 'female',
            texture: 'warm mid pitch',
            delivery: 'calm steady',
          },
          avatar,
          color,
          priority: 10,
        },
      ],
    });
  }
  if (/"elements"\s*:/.test(text) || text.includes('background')) {
    return JSON.stringify({ elements: [], background: null, remark: 'A short note.' });
  }
  return '[]';
}

function completion(content, stream) {
  if (!stream) {
    return JSON.stringify({
      id: 'chatcmpl-smoke',
      object: 'chat.completion',
      choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
    });
  }
  const chunk = (delta, finish) =>
    `data: ${JSON.stringify({
      id: 'chatcmpl-smoke',
      object: 'chat.completion.chunk',
      choices: [{ index: 0, delta, finish_reason: finish ?? null }],
    })}\n\n`;
  return `${chunk({ role: 'assistant' })}${chunk({ content })}${chunk({}, 'stop')}data: [DONE]\n\n`;
}

function startMock() {
  const calls = [];
  const server = createServer((req, res) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      let body = {};
      try {
        body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
      } catch {
        body = {};
      }
      const messages = Array.isArray(body.messages) ? body.messages : [];
      const content = answerFor(messages);
      const kind = content.startsWith('{') ? content.slice(0, 40).replace(/\s+/g, ' ') : content;
      calls.push(`${req.method} ${req.url} -> ${kind}`);
      const stream = body.stream === true;
      const payload = completion(content, stream);
      res.writeHead(200, {
        'content-type': stream ? 'text/event-stream' : 'application/json',
      });
      res.end(payload);
    });
  });
  return new Promise((resolve) => {
    server.listen(MOCK_PORT, '127.0.0.1', () => resolve({ server, calls }));
  });
}

async function waitFor(url, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let last = 'not up';
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
      last = `HTTP ${response.status}`;
    } catch (error) {
      last = error instanceof Error ? error.message : String(error);
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`${url} did not become ready (${last})`);
}

async function main() {
  const { server: mock, calls } = await startMock();
  const dir = await mkdtemp(path.join(tmpdir(), 'openmaic-smoke-'));
  const configPath = path.join(dir, 'openmaic.yml');
  await writeFile(
    configPath,
    `providers:
  deepseek:
    preset: deepseek-token-plan
    apiKey: sk-smoke
    baseUrl: http://127.0.0.1:${MOCK_PORT}/v1
    models:
      - deepseek-flash
slots:
  llm:
    model: deepseek:deepseek-flash
    thinking:
      mode: disabled
  tts: null
  asr: null
  document: deepseek
  webSearch: null
  webFetch: null
  image: null
  video: null
allowUserKeys: false
lock: [image, video]
`,
  );
  const app = spawn('pnpm', ['dev'], {
    cwd: root,
    detached: true,
    env: {
      ...process.env,
      PORT: String(APP_PORT),
      DATABASE_URL,
      DEEPSEEK_API_KEY: 'sk-smoke',
      OPENMAIC_HOSTED_DEEPSEEK: '1',
      OPENMAIC_CONFIG: configPath,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let appLog = '';
  const takeLog = (chunk) => {
    appLog += chunk.toString();
    if (appLog.length > 80_000) appLog = appLog.slice(-40_000);
  };
  app.stdout.on('data', takeLog);
  app.stderr.on('data', takeLog);
  const stop = () => {
    try {
      process.kill(-app.pid, 'SIGTERM');
    } catch {
      app.kill('SIGTERM');
    }
    mock.close();
  };
  process.on('SIGINT', () => {
    stop();
    process.exit(1);
  });

  let browser;
  try {
    await waitFor(`${BASE}/api/health`, 180_000);
    const pdf = await PDFDocument.create();
    const pagePdf = pdf.addPage();
    pagePdf.drawText('Photosynthesis turns light into sugar.', {
      x: 50,
      y: 700,
      size: 18,
      font: await pdf.embedFont(StandardFonts.Helvetica),
    });
    const pdfPath = path.join(dir, 'notes.pdf');
    await writeFile(pdfPath, await pdf.save());

    browser = await chromium.launch({
      executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome',
      headless: true,
      args: ['--no-sandbox', '--disable-dev-shm-usage'],
    });
    const page = await browser.newPage();
    await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 120_000 });
    await page.waitForResponse((response) => response.url().includes('/api/model-config'), {
      timeout: 30_000,
    });
    const stored = await page.evaluate(() => Object.keys(localStorage));
    if (stored.length) throw new Error(`expected an empty localStorage, found ${stored.join(',')}`);

    await page.getByTestId('course-material-button').click();
    await page.locator('input[type="file"][multiple]').setInputFiles(pdfPath);
    const chip = page.getByTestId('course-material-chip');
    await chip.waitFor({ timeout: 15_000 });
    const deadline = Date.now() + 30_000;
    let status = await chip.getAttribute('data-status');
    while (status !== 'ready' && Date.now() < deadline) {
      if (status === 'failed') {
        throw new Error(`PDF chip failed: ${await chip.innerText()}`);
      }
      await page.waitForTimeout(400);
      status = await chip.getAttribute('data-status');
    }
    if (status !== 'ready') throw new Error(`PDF stayed ${status}: ${await chip.innerText()}`);

    await page.locator('textarea').fill('How a leaf makes sugar');
    await page.getByRole('button', { name: /enter classroom/i }).click();
    await page.waitForURL(/\/generation-preview\?run=/, { timeout: 20_000 });
    const runId = new URL(page.url()).searchParams.get('run');
    if (!runId) throw new Error(`no run id in ${page.url()}`);

    const runDeadline = Date.now() + 90_000;
    let snapshot = null;
    while (Date.now() < runDeadline) {
      const response = await fetch(`${BASE}/api/generation-runs/${runId}`);
      const body = await response.json();
      snapshot = body.run ?? body;
      if (snapshot?.stageId) break;
      if (snapshot?.state === 'paused' || snapshot?.state === 'failed') break;
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    if (!snapshot?.stageId) {
      throw new Error(
        `classroom was not created (state=${snapshot?.state} step=${snapshot?.step} error=${JSON.stringify(snapshot?.error)})\nmodel calls:\n${calls.join('\n')}`,
      );
    }
    console.log(`ok run=${runId} stage=${snapshot.stageId} pdf=ready calls=${calls.length}`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    console.error('--- model calls ---');
    console.error(calls.join('\n') || '(none)');
    console.error('--- app log (tail) ---');
    console.error(appLog.slice(-4000));
    process.exitCode = 1;
  } finally {
    await browser?.close().catch(() => undefined);
    stop();
    setTimeout(() => process.exit(process.exitCode ?? 0), 500).unref();
  }
}

main();
