/**
 * Fresh-browser smoke test: a short topic becomes a classroom, and a ~6 MB
 * multi-page PDF is read in the browser (the POST is the text, not the file).
 *
 *   DATABASE_URL=postgres://openmaic:<password>@127.0.0.1:5432/openmaic \
 *     node scripts/smoke-classroom.mjs
 *
 * Starts a local OpenAI-compatible stand-in for DeepSeek, then the app on
 * port 3010 with that stand-in as the chat provider. No saved browser
 * settings. Needs Google Chrome and PostgreSQL.
 */
import { randomBytes } from 'node:crypto';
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
const DATABASE_URL = process.env.DATABASE_URL;
if (!DATABASE_URL) {
  console.error('Set DATABASE_URL to the local PostgreSQL connection string.');
  process.exit(1);
}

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
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    for (let pageNumber = 1; pageNumber <= 8; pageNumber += 1) {
      const slide = pdf.addPage();
      slide.drawText(`Photosynthesis turns light into sugar. Page ${pageNumber}.`, {
        x: 48,
        y: 700,
        size: 16,
        font,
      });
    }
    // Random bytes stay large after PDF compression. Eight text pages plus
    // this attachment is the multi-megabyte file the hosted proxy stalls on.
    await pdf.attach(randomBytes(6 * 1024 * 1024), 'figures.bin', {
      mimeType: 'application/octet-stream',
      description: 'embedded figures',
      creationDate: new Date(),
      modificationDate: new Date(),
    });
    const pdfBytes = await pdf.save();
    if (pdfBytes.byteLength < 5.5 * 1024 * 1024) {
      throw new Error(`expected a ~6MB PDF, got ${pdfBytes.byteLength} bytes`);
    }
    const pdfPath = path.join(dir, 'slides.pdf');
    await writeFile(pdfPath, pdfBytes);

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

    let postedBytes = 0;
    let postedType = '';
    page.on('response', async (response) => {
      const request = response.request();
      if (request.method() !== 'POST' || !response.url().includes('/api/materials')) return;
      if (response.status() !== 201) return;
      postedType = request.headers()['content-type'] ?? '';
      try {
        const body = await response.json();
        if (typeof body.bytes === 'number') postedBytes = body.bytes;
      } catch {
        postedBytes = 0;
      }
    });
    await page.getByTestId('course-material-button').click();
    await page.locator('input[type="file"][multiple]').setInputFiles(pdfPath);
    const chip = page.getByTestId('course-material-chip');
    await chip.waitFor({ timeout: 20_000 });
    const deadline = Date.now() + 60_000;
    let status = await chip.getAttribute('data-status');
    while (status !== 'ready' && Date.now() < deadline) {
      if (status === 'failed') {
        throw new Error(`PDF chip failed: ${await chip.innerText()}`);
      }
      await page.waitForTimeout(400);
      status = await chip.getAttribute('data-status');
    }
    if (status !== 'ready') throw new Error(`PDF stayed ${status}: ${await chip.innerText()}`);
    const postDeadline = Date.now() + 5_000;
    while (postedBytes === 0 && Date.now() < postDeadline) await page.waitForTimeout(100);
    if (postedType !== 'text/plain') {
      throw new Error(`PDF was posted as ${postedType || '(no content-type)'}, not text/plain`);
    }
    if (postedBytes === 0 || postedBytes > 512 * 1024) {
      throw new Error(
        `PDF POST was ${postedBytes} bytes; a ${pdfBytes.byteLength} byte file must not go through the proxy`,
      );
    }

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
    console.log(
      `ok run=${runId} stage=${snapshot.stageId} pdf=${pdfBytes.byteLength} posted=${postedBytes} calls=${calls.length}`,
    );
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
