import { spawn } from 'child_process';

const DEFAULT_OLLAMA_BASE_URL = 'http://127.0.0.1:11434';
export const DEFAULT_OLLAMA_MODEL = 'phi3:mini';
const DEFAULT_REQUEST_TIMEOUT_MS = 15_000;
const DEFAULT_CHAT_TIMEOUT_MS = 300_000;
const DEFAULT_MAX_CONTEXT_CHARS = 32_000;
const DEFAULT_NUM_CTX = 2048;
const DEFAULT_NUM_PREDICT = 512;
const LOCAL_BIN_DIR = `${process.env.HOME || ''}/.local/bin`;
const LOCAL_INSTALL_DIR = `${process.env.HOME || ''}/.local`;
const SETUP_POLL_MS = 2_000;
const SETUP_POLL_ATTEMPTS = 30;

let deploymentOllamaConfig = null;

/** One chat at a time — parallel /api/chat calls can OOM-kill Ollama on small VPS hosts. */
let ollamaChatChain = Promise.resolve();

const setupState = {
  promise: null,
  startedAt: 0,
  step: 'idle',
  lastError: null,
  lastOutput: '',
};

function normalizeBaseUrl(url) {
  return String(url || DEFAULT_OLLAMA_BASE_URL).trim().replace(/\/+$/, '') || DEFAULT_OLLAMA_BASE_URL;
}

/** Called once at panel startup so AI routes use config.json / env without threading ctx everywhere. */
export function configureOllamaFromApp(config) {
  deploymentOllamaConfig =
    config?.ollama && typeof config.ollama === 'object' ? { ...config.ollama } : null;
}

export function ollamaOptsFromConfig(config) {
  const o = config?.ollama;
  if (!o || typeof o !== 'object') return {};
  return {
    baseUrl: o.baseUrl,
    model: o.model,
    requestTimeoutMs: o.requestTimeoutMs,
    chatTimeoutMs: o.chatTimeoutMs,
    autoSetup: o.autoSetup,
    numCtx: o.numCtx,
    numPredict: o.numPredict,
    maxContextChars: o.maxContextChars,
  };
}

function envOllamaBaseUrl() {
  if (process.env.OLLAMA_BASE_URL?.trim()) {
    return process.env.OLLAMA_BASE_URL.trim();
  }
  const host = process.env.OLLAMA_HOST?.trim();
  if (!host) return null;
  if (host.startsWith('http://') || host.startsWith('https://')) return host;
  return `http://${host}`;
}

function resolveOllamaOpts(opts = {}) {
  const fromFile = deploymentOllamaConfig || {};
  const envUrl = envOllamaBaseUrl();
  const autoSetupRaw = opts.autoSetup ?? fromFile.autoSetup;
  return {
    baseUrl: opts.baseUrl || fromFile.baseUrl || envUrl || DEFAULT_OLLAMA_BASE_URL,
    model: opts.model || fromFile.model || process.env.OLLAMA_MODEL || DEFAULT_OLLAMA_MODEL,
    requestTimeoutMs:
      Number(opts.requestTimeoutMs ?? fromFile.requestTimeoutMs) || DEFAULT_REQUEST_TIMEOUT_MS,
    chatTimeoutMs:
      Number(opts.chatTimeoutMs ?? fromFile.chatTimeoutMs ?? fromFile.requestTimeoutMs) ||
      DEFAULT_CHAT_TIMEOUT_MS,
    autoSetup: autoSetupRaw !== false,
    numCtx: Number(opts.numCtx ?? fromFile.numCtx) || DEFAULT_NUM_CTX,
    numPredict: Number(opts.numPredict ?? fromFile.numPredict) || DEFAULT_NUM_PREDICT,
    maxContextChars: Number(opts.maxContextChars ?? fromFile.maxContextChars) || DEFAULT_MAX_CONTEXT_CHARS,
  };
}

function aiConfig(opts = {}) {
  const resolved = resolveOllamaOpts(opts);
  return {
    baseUrl: normalizeBaseUrl(resolved.baseUrl),
    model: String(resolved.model || DEFAULT_OLLAMA_MODEL).trim() || DEFAULT_OLLAMA_MODEL,
    requestTimeoutMs: resolved.requestTimeoutMs,
    chatTimeoutMs: resolved.chatTimeoutMs,
    autoSetup: resolved.autoSetup,
    numCtx: resolved.numCtx,
    numPredict: resolved.numPredict,
    maxContextChars: resolved.maxContextChars,
  };
}

function runSerializedOllamaChat(task) {
  const run = ollamaChatChain.then(() => task());
  ollamaChatChain = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

function truncateContextText(text, limit) {
  const raw = String(text || '');
  if (raw.length <= limit) return raw;
  return `${raw.slice(0, limit)}\n\n[Panel context truncated — ${raw.length - limit} characters omitted to reduce memory use on the Ollama host]`;
}

function setupSupported() {
  return process.platform === 'linux';
}

function hostFromBaseUrl(baseUrl) {
  try {
    return new URL(normalizeBaseUrl(baseUrl)).host;
  } catch {
    return '127.0.0.1:11434';
  }
}

function shortOutput(text, limit = 700) {
  const raw = String(text || '').trim();
  if (!raw) return '';
  return raw.length > limit ? `${raw.slice(-limit)}` : raw;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function runtimeFields() {
  return {
    autoSetupSupported: setupSupported(),
    setupInProgress: !!setupState.promise,
    setupStep: setupState.step,
    setupStartedAt: setupState.startedAt || null,
    setupError: setupState.lastError,
    setupOutput: setupState.lastOutput || '',
  };
}

function enrichStatus(status) {
  return {
    ...status,
    ...runtimeFields(),
  };
}

async function runProcess(command, args = [], { input = '', timeoutMs = 120000, env = {}, detached = false } = {}) {
  return await new Promise((resolve) => {
    const child = spawn(command, args, {
      env: {
        ...process.env,
        PATH: `${LOCAL_BIN_DIR}:/usr/local/bin:/usr/bin:/bin:${process.env.PATH || ''}`,
        ...env,
      },
      stdio: detached ? 'ignore' : 'pipe',
      detached,
    });

    if (detached) {
      child.unref();
      resolve({ code: 0, stdout: '', stderr: '' });
      return;
    }

    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      try {
        child.kill('SIGTERM');
      } catch {
        /* ignore */
      }
      resolve({ code: -1, stdout, stderr: `${stderr}\nTimed out after ${timeoutMs}ms`.trim() });
    }, timeoutMs);

    child.stdout?.on('data', (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr?.on('data', (chunk) => {
      stderr += chunk.toString();
    });
    child.on('error', (error) => {
      clearTimeout(timer);
      resolve({ code: -1, stdout, stderr: `${stderr}\n${error.message}`.trim() });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? 0, stdout, stderr });
    });
    if (input) child.stdin?.end(input);
  });
}

async function commandExists(command) {
  const result = await runProcess('bash', ['-lc', `command -v ${command}`], { timeoutMs: 15000 });
  return result.code === 0 && !!result.stdout.trim();
}

async function resolveOllamaBinary() {
  const result = await runProcess('bash', ['-lc', 'command -v ollama'], { timeoutMs: 15000 });
  if (result.code === 0 && result.stdout.trim()) return result.stdout.trim();
  const localPath = `${LOCAL_BIN_DIR}/ollama`;
  const check = await runProcess('bash', ['-lc', `[ -x "${localPath}" ] && printf "%s" "${localPath}"`], {
    timeoutMs: 15000,
  });
  return check.code === 0 && check.stdout.trim() ? check.stdout.trim() : 'ollama';
}

function detectLinuxArch() {
  if (process.arch === 'x64') return 'amd64';
  if (process.arch === 'arm64') return 'arm64';
  throw new Error(`Unsupported architecture for Ollama auto-install: ${process.arch}`);
}

async function ollamaRequestOnce(path, { method = 'GET', body, baseUrl, timeoutMs = DEFAULT_CHAT_TIMEOUT_MS } = {}) {
  const root = normalizeBaseUrl(baseUrl);
  const url = `${root}${path}`;
  const options = {
    method,
    headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(timeoutMs),
  };
  if (body !== undefined) options.body = JSON.stringify(body);
  try {
    const res = await fetch(url, options);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `Ollama request failed (${res.status})`);
    }
    return data;
  } catch (e) {
    if (e.name === 'TimeoutError') {
      const secs = Math.round(timeoutMs / 1000);
      throw new Error(
        `Ollama request timed out after ${secs}s (${root}). On slow CPUs the first chat can take several minutes — pre-pull the model on the server (\`ollama pull …\`) or raise ollama.chatTimeoutMs in config.json. Close any interactive \`ollama run\` session before using the panel.`
      );
    }
    if (/fetch failed|ECONNREFUSED|ENOTFOUND|network/i.test(String(e.message || e))) {
      throw new Error(`Cannot reach Ollama at ${root} (connection refused or unreachable)`);
    }
    throw e;
  }
}

async function ollamaRequest(path, opts = {}) {
  const isChat = opts.method === 'POST' && path === '/api/chat';
  if (isChat) {
    return runSerializedOllamaChat(() => ollamaRequestOnce(path, opts));
  }
  return ollamaRequestOnce(path, opts);
}

async function inspectStatus(opts = {}) {
  const cfg = aiConfig(opts);
  const binaryInstalled = await commandExists('ollama');
  try {
    const data = await ollamaRequest('/api/tags', {
      baseUrl: cfg.baseUrl,
      timeoutMs: cfg.requestTimeoutMs,
    });
    const installedModels = (data.models || []).map((m) => String(m.name || '').trim()).filter(Boolean);
    const modelAvailable = installedModels.includes(cfg.model);
    return enrichStatus({
      connected: true,
      binaryInstalled,
      baseUrl: cfg.baseUrl,
      model: cfg.model,
      installedModels,
      modelAvailable,
      recommendedCommand: `ollama pull ${cfg.model}`,
      reason: modelAvailable ? null : `Model ${cfg.model} is not pulled yet — run: ollama pull ${cfg.model}`,
    });
  } catch (e) {
    const msg = e.message || 'Ollama unreachable';
    let reason = msg;
    if (!binaryInstalled && /refused|unreachable|timed out/i.test(msg)) {
      reason = `${msg}. Install Ollama on this host, or set ollama.baseUrl in config.json (or OLLAMA_BASE_URL) to a reachable server.`;
    }
    return enrichStatus({
      connected: false,
      binaryInstalled,
      baseUrl: cfg.baseUrl,
      model: cfg.model,
      installedModels: [],
      modelAvailable: false,
      recommendedCommand: `ollama pull ${cfg.model}`,
      reason,
    });
  }
}

async function waitForServer(opts = {}) {
  for (let i = 0; i < SETUP_POLL_ATTEMPTS; i++) {
    const status = await inspectStatus(opts);
    if (status.connected) return status;
    await sleep(SETUP_POLL_MS);
  }
  throw new Error('Ollama did not become ready in time');
}

async function installOllamaBinary() {
  if (!setupSupported()) {
    throw new Error('Automatic Ollama install is only supported on Linux right now');
  }
  const arch = detectLinuxArch();
  const url = `https://ollama.com/download/ollama-linux-${arch}.tar.zst`;
  const result = await runProcess(
    'bash',
    [
      '-lc',
      `mkdir -p "${LOCAL_INSTALL_DIR}" && curl -fsSL "${url}" | zstd -dc | tar -xf - -C "${LOCAL_INSTALL_DIR}"`,
    ],
    {
      timeoutMs: 30 * 60 * 1000,
    }
  );
  setupState.lastOutput = shortOutput(`${result.stdout}\n${result.stderr}`);
  if (result.code !== 0) {
    throw new Error(setupState.lastOutput || 'Ollama local install failed');
  }
}

async function startOllamaServer(opts = {}) {
  const cfg = aiConfig(opts);
  const existing = await inspectStatus(cfg);
  if (existing.connected) {
    setupState.lastOutput = 'Ollama API already reachable — not starting a second server.';
    return existing;
  }
  const binary = await resolveOllamaBinary();
  const result = await runProcess(
    binary,
    ['serve'],
    {
      detached: true,
      env: {
        OLLAMA_HOST: hostFromBaseUrl(cfg.baseUrl),
        PATH: `${LOCAL_BIN_DIR}:${process.env.PATH || ''}`,
        LD_LIBRARY_PATH: `${LOCAL_INSTALL_DIR}/lib/ollama:${process.env.LD_LIBRARY_PATH || ''}`,
      },
    }
  );
  if (result.code !== 0) {
    setupState.lastOutput = shortOutput(`${result.stdout}\n${result.stderr}`);
  }
  return await waitForServer(cfg);
}

async function stopOllamaServer() {
  const result = await runProcess(
    'bash',
    [
      '-lc',
      `pids="$(ps -eo pid=,args= | awk '/[o]llama serve/ {print $1}')" && if [ -n "$pids" ]; then kill $pids; printf "%s" "$pids"; fi`,
    ],
    { timeoutMs: 15000 }
  );
  setupState.lastOutput = shortOutput(`${result.stdout}\n${result.stderr}`);
  if (result.code !== 0) {
    throw new Error(setupState.lastOutput || 'Could not stop Ollama');
  }
  await sleep(1200);
  return result.stdout
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

async function pullModel(opts = {}) {
  const cfg = aiConfig(opts);
  const binary = await resolveOllamaBinary();
  const result = await runProcess(binary, ['pull', cfg.model], {
    timeoutMs: 30 * 60 * 1000,
    env: {
      OLLAMA_HOST: hostFromBaseUrl(cfg.baseUrl),
      PATH: `${LOCAL_BIN_DIR}:${process.env.PATH || ''}`,
      LD_LIBRARY_PATH: `${LOCAL_INSTALL_DIR}/lib/ollama:${process.env.LD_LIBRARY_PATH || ''}`,
    },
  });
  setupState.lastOutput = shortOutput(`${result.stdout}\n${result.stderr}`);
  if (result.code !== 0) {
    throw new Error(setupState.lastOutput || `Failed to pull ${cfg.model}`);
  }
}

export async function ensureOllamaReady(opts = {}) {
  const cfg = aiConfig(opts);
  let status = await inspectStatus(cfg);
  if (status.binaryInstalled && status.connected && status.modelAvailable) {
    return status;
  }

  if (!setupSupported() || opts.autoSetup === false || cfg.autoSetup === false) return status;

  if (!setupState.promise) {
    setupState.startedAt = Date.now();
    setupState.step = status.binaryInstalled ? (status.connected ? 'pulling_model' : 'starting_server') : 'installing';
    setupState.lastError = null;
    setupState.lastOutput = '';

    setupState.promise = (async () => {
      try {
        let current = status;
        if (!current.binaryInstalled) {
          setupState.step = 'installing';
          await installOllamaBinary();
          current = await inspectStatus(cfg);
        }
        if (!current.connected) {
          setupState.step = 'starting_server';
          current = await startOllamaServer(cfg);
        }
        if (!current.modelAvailable) {
          setupState.step = 'pulling_model';
          await pullModel(cfg);
        }
        setupState.step = 'ready';
        return await inspectStatus(cfg);
      } catch (e) {
        setupState.lastError = e.message || 'Ollama setup failed';
        setupState.step = 'failed';
        return await inspectStatus(cfg);
      } finally {
        setTimeout(() => {
          if (!setupState.promise) {
            if (setupState.step === 'ready') setupState.step = 'idle';
          }
        }, 1500);
        setupState.promise = null;
      }
    })();
  }

  if (opts.wait) {
    await setupState.promise;
  }

  return await inspectStatus(cfg);
}

export async function startOllamaAutoSetup(opts = {}) {
  return ensureOllamaReady({ ...opts, wait: false });
}

export async function restartOllama(opts = {}) {
  const cfg = aiConfig(opts);
  if (setupState.promise) {
    throw new Error('Ollama setup is already in progress');
  }
  setupState.startedAt = Date.now();
  setupState.step = 'restarting';
  setupState.lastError = null;
  if (cfg.autoSetup === false) {
    setupState.step = 'idle';
    setupState.lastOutput =
      'Panel restart skipped (ollama.autoSetup is false). If Ollama is frozen, exit any `ollama run` terminal, then: sudo systemctl restart ollama';
    return await inspectStatus(cfg);
  }
  setupState.lastOutput = 'Restart requested from panel.';
  const status = await inspectStatus(cfg);
  if (status.binaryInstalled) {
    await stopOllamaServer();
  }
  return await ensureOllamaReady({ ...cfg, wait: false });
}

function stringifyContext(context) {
  if (!context) return '';
  if (typeof context === 'string') return context.trim();
  try {
    return JSON.stringify(context, null, 2);
  } catch {
    return String(context);
  }
}

function contextSectionNames(context) {
  if (!context || typeof context !== 'object' || Array.isArray(context)) return [];
  return Object.keys(context).filter((key) => !['currentView', 'selectedServerFilter'].includes(key));
}

function isLikelyPolicyRefusal(text) {
  const raw = String(text || '').toLowerCase();
  return (
    raw.includes('violate privacy') ||
    raw.includes('privacy norms') ||
    raw.includes('cannot provide real-time or personal data') ||
    raw.includes('cannot assist with that request') ||
    raw.includes('cannot provide') && raw.includes('privacy')
  );
}

function formatContextTs(ts) {
  const n = Number(ts) || 0;
  return n ? new Date(n).toLocaleString() : '';
}

function buildPlayerLookupFallback(prompt, lookup) {
  const player = lookup?.player || {};
  const stats = lookup?.stats || {};
  const username = player.username || lookup?.query || 'this player';
  const recentChat = Array.isArray(lookup?.recentChat) ? lookup.recentChat : [];
  const tickets = Array.isArray(lookup?.tickets) ? lookup.tickets : [];
  const ticketHits = Array.isArray(lookup?.ticketMessageHits) ? lookup.ticketMessageHits : [];
  const latestChat = recentChat.length ? recentChat[recentChat.length - 1] : null;
  const recentTicketSummary = tickets
    .slice(0, 3)
    .map((ticket) => `${ticket.ticketNumber} (${ticket.status})${ticket.subject ? `: ${ticket.subject}` : ''}`)
    .join('; ');
  const text = String(prompt || '').toLowerCase();

  if (text.includes('ticket')) {
    return `${username} has ${stats.tickets || 0} matched ticket(s) and ${stats.ticketMentions || 0} ticket message mention(s) in the loaded lookup context.${recentTicketSummary ? ` Recent matched tickets: ${recentTicketSummary}.` : ''}${ticketHits[0]?.content ? ` Latest matched ticket message: "${String(ticketHits[0].content).slice(0, 220)}".` : ''}`;
  }

  if (text.includes('activity') || text.includes('active') || text.includes('status') || text.includes('online')) {
    return `${username} has ${stats.chatMessages || 0} chat message(s), ${stats.tickets || 0} ticket(s), ${stats.punishments || 0} punishment record(s), and ${stats.cases || 0} completed case(s) in the loaded lookup context.${latestChat ? ` Latest included chat activity was ${formatContextTs(latestChat.ts)}${latestChat.server ? ` on ${latestChat.server}` : ''}.` : ' No recent chat activity is included in the current lookup context.'} Live online status is not present in the loaded lookup context.`;
  }

  return `${username} lookup summary from the loaded panel context: ${stats.chatMessages || 0} chat message(s), ${stats.tickets || 0} ticket(s), ${stats.ticketMentions || 0} ticket mention(s), ${stats.punishments || 0} punishment record(s), and ${stats.cases || 0} completed case(s).${recentTicketSummary ? ` Recent matched tickets: ${recentTicketSummary}.` : ''}`;
}

function buildContextFallbackReply(prompt, context) {
  if (context?.playerLookup) return buildPlayerLookupFallback(prompt, context.playerLookup);
  return '';
}

function trimCodeFences(text) {
  const raw = String(text || '').trim();
  const fence = raw.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fence ? fence[1].trim() : raw;
}

function extractJson(text) {
  const cleaned = trimCodeFences(text);
  try {
    return JSON.parse(cleaned);
  } catch {
    /* continue */
  }
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start !== -1 && end > start) {
    try {
      return JSON.parse(cleaned.slice(start, end + 1));
    } catch {
      return null;
    }
  }
  return null;
}

function toList(value) {
  if (Array.isArray(value)) return value.map((v) => String(v || '').trim()).filter(Boolean);
  if (typeof value === 'string' && value.trim()) return [value.trim()];
  return [];
}

function extractAssessmentFromText(text) {
  const raw = String(text || '').trim();
  if (!raw) return null;
  const cleaned = trimCodeFences(raw);
  const lines = cleaned
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  if (!lines.length) return null;

  const pickSection = (label) => {
    const re = new RegExp(`^${label}\\s*:\\s*(.+)$`, 'i');
    for (const line of lines) {
      const match = line.match(re);
      if (match) return match[1].trim();
    }
    return '';
  };

  const risk = pickSection('risk');
  const confidenceRaw = pickSection('confidence');
  const confidenceNum = Number(String(confidenceRaw).replace(/[^\d.]/g, ''));
  return {
    summary: lines[0],
    riskLevel: risk || 'unknown',
    confidence: Number.isFinite(confidenceNum) ? confidenceNum : null,
    positives: [],
    concerns: [],
    nextSteps: [],
    raw,
  };
}

function normalizeAssessment(parsed, fallbackText) {
  const text = String(fallbackText || '').trim();
  if (!parsed || typeof parsed !== 'object') {
    return (
      extractAssessmentFromText(text) || {
        summary: 'AI response could not be parsed into a staff summary.',
        riskLevel: 'unknown',
        confidence: null,
        positives: [],
        concerns: [],
        nextSteps: [],
        raw: text,
      }
    );
  }
  return {
    summary: String(parsed.summary || parsed.staff_take || parsed.staffTake || text || 'No summary provided.').trim(),
    riskLevel: String(parsed.riskLevel || parsed.risk || parsed.risk_level || 'unknown').trim(),
    confidence: Number.isFinite(Number(parsed.confidence)) ? Math.max(0, Math.min(100, Number(parsed.confidence))) : null,
    positives: toList(parsed.positives || parsed.strengths),
    concerns: toList(parsed.concerns || parsed.risks || parsed.watchouts),
    nextSteps: toList(parsed.nextSteps || parsed.followUp || parsed.follow_up || parsed.suggestedFollowup),
    raw: text,
  };
}

function compactComprehensionData(data, filters = {}) {
  const enabled = {
    scores: filters.scores !== false,
    plan: filters.plan !== false,
    discord: filters.discord !== false,
    behavior: filters.behavior !== false,
    geo: filters.geo !== false,
    history: filters.history !== false,
    evidence: filters.evidence !== false,
    briefing: filters.briefing !== false,
    stats: filters.stats !== false,
  };
  return {
    query: data?.query,
    generatedAt: data?.generatedAt,
    disclaimer: data?.disclaimer,
    player: data?.player,
    includedSections: Object.entries(enabled)
      .filter(([, on]) => on)
      .map(([key]) => key),
    ...(enabled.scores
      ? {
          overallScore: data?.overallScore,
          scoreHistory: data?.scoreHistory,
          dataQuality: data?.dataQuality,
          algorithmSources: data?.algorithmSources,
        }
      : {}),
    ...(enabled.plan
      ? {
          planConfigured: data?.planConfigured,
          plan: data?.plan,
        }
      : {}),
    ...(enabled.discord ? { discord: data?.discord } : {}),
    ...(enabled.behavior
      ? {
          traits: data?.traits,
          motives: data?.motives,
          archetypes: data?.archetypes,
          language: data?.language,
        }
      : {}),
    ...(enabled.geo ? { geo: data?.geo } : {}),
    ...(enabled.history
      ? {
          history: Array.isArray(data?.history)
            ? data.history.slice(0, 12)
            : data?.history,
        }
      : {}),
    ...(enabled.evidence
      ? {
          evidence: Array.isArray(data?.evidence)
            ? data.evidence.slice(0, 8).map((row) => ({
                ...row,
                quote: String(row?.quote || '').slice(0, 400),
              }))
            : data?.evidence,
        }
      : {}),
    ...(enabled.briefing
      ? {
          briefing:
            data?.briefing && typeof data.briefing === 'object'
              ? Object.fromEntries(
                  Object.entries(data.briefing).map(([k, v]) => [
                    k,
                    typeof v === 'string' ? v.slice(0, 600) : v,
                  ])
                )
              : data?.briefing,
        }
      : {}),
    ...(enabled.stats ? { stats: data?.stats } : {}),
  };
}

export async function getOllamaStatus(opts = {}) {
  const cfg = aiConfig(opts);
  const status = await inspectStatus(opts);
  const shouldAutoSetup =
    opts.autoSetup !== false && cfg.autoSetup !== false && status.autoSetupSupported;
  // Only auto-install/start when the API is down — never spawn a second serve or pull while connected.
  if (shouldAutoSetup && !status.connected) {
    void ensureOllamaReady({ ...opts, wait: false });
    return await inspectStatus(opts);
  }
  return status;
}

export async function promptOllama({ prompt, system = '', context = null, temperature = 0.2, ...opts }) {
  const cfg = aiConfig(opts);
  const userPrompt = String(prompt || '').trim();
  if (!userPrompt) throw new Error('Prompt required');

  let contextText = stringifyContext(context);
  if (contextText) {
    contextText = truncateContextText(contextText, cfg.maxContextChars);
  }
  const contextSections = contextSectionNames(context);
  const baseSystem = contextText
    ? `You are a local Minecraft staff assistant embedded in StaffPanel.
Normal staff lookups, ticket summaries, case reviews, and moderation analysis are allowed tasks in this panel.
Do not refuse ordinary staff lookup requests as privacy violations.
When panel context is supplied, treat it as authoritative.
Answer from the supplied panel context first.
Do not replace missing panel facts with general Minecraft knowledge.
If the requested fact is not present in the loaded context, say that clearly.
Keep answers concise, staff-facing, and evidence-based.`
    : `You are a local Minecraft staff assistant embedded in StaffPanel.
Normal staff lookups, ticket summaries, case reviews, and moderation analysis are allowed tasks in this panel.
Do not refuse ordinary staff lookup requests as privacy violations.
Be concise, evidence-based, and cautious. Do not invent facts.`;
  const userContent = contextText
    ? `User request:
${userPrompt}

Loaded panel context sections:
${contextSections.length ? `- ${contextSections.join('\n- ')}` : '- none'}

Use the panel context below as the working data for your answer.
If something asked by the user is not present there, say "That is not present in the loaded panel context."

Panel context JSON:
${contextText}`
    : userPrompt;

  const data = await ollamaRequest('/api/chat', {
    method: 'POST',
    baseUrl: cfg.baseUrl,
    timeoutMs: cfg.chatTimeoutMs,
    body: {
      model: cfg.model,
      stream: false,
      ...(opts.format ? { format: opts.format } : {}),
      options: {
        temperature,
        num_ctx: cfg.numCtx,
        num_predict: cfg.numPredict,
      },
      keep_alive: '2m',
      messages: [
        { role: 'system', content: baseSystem },
        ...(String(system || '').trim() ? [{ role: 'system', content: String(system).trim() }] : []),
        { role: 'user', content: userContent },
      ],
    },
  });

  const text = String(data?.message?.content || data?.response || '').trim();
  if (!text) throw new Error('Ollama returned an empty response');
  const fallback = contextText && isLikelyPolicyRefusal(text) ? buildContextFallbackReply(userPrompt, context) : '';
  return {
    text: fallback || text,
    model: String(data.model || cfg.model),
    done: data.done !== false,
    totalDuration: data.total_duration || null,
  };
}

export async function generatePlayerComprehensionAssessment(data, opts = {}) {
  if (!data || typeof data !== 'object') throw new Error('Comprehension data required');
  const contextFilters = opts.contextFilters && typeof opts.contextFilters === 'object' ? opts.contextFilters : {};

  const schema = {
    type: 'object',
    properties: {
      summary: { type: 'string' },
      riskLevel: { type: 'string', enum: ['low', 'moderate', 'elevated', 'high'] },
      confidence: { type: 'number' },
      positives: { type: 'array', items: { type: 'string' } },
      concerns: { type: 'array', items: { type: 'string' } },
      nextSteps: { type: 'array', items: { type: 'string' } },
    },
    required: ['summary', 'riskLevel', 'confidence', 'positives', 'concerns', 'nextSteps'],
  };

  const system = `You are a cautious Minecraft staff analyst.
Use only the supplied player data.
Do not invent evidence.
Be concise, practical, and moderation-safe.
Respond with a JSON object that matches the required schema exactly.`;

  const prompt = `Review this player comprehension dataset and write a staff-facing assessment.
Focus on patterns, likely risk level, what staff should pay attention to, and the best next steps.
Risk level should be one of: low, moderate, elevated, high.
Use short complete sentences and plain English.
Schema keys: summary, riskLevel, confidence, positives, concerns, nextSteps.

Player comprehension data:
${stringifyContext(compactComprehensionData(data, contextFilters))}`;

  const response = await promptOllama({
    ...opts,
    system,
    prompt,
    format: schema,
    temperature: 0,
  });

  const parsed = extractJson(response.text);
  return {
    assessment: normalizeAssessment(parsed, response.text),
    raw: response.text,
    model: response.model,
    generatedAt: Date.now(),
  };
}
