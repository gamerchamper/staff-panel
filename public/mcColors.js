/** Client-side Minecraft color codes → HTML (mirrors server util). */

const LEGACY = {
  '0': '#000000', '1': '#0000AA', '2': '#00AA00', '3': '#00AAAA',
  '4': '#AA0000', '5': '#AA00AA', '6': '#FFAA00', '7': '#AAAAAA',
  '8': '#555555', '9': '#5555FF', a: '#55FF55', b: '#55FFFF',
  c: '#FF5555', d: '#FF55FF', e: '#FFFF55', f: '#FFFFFF',
};

const FORMAT = { k: 'obfuscated', l: 'bold', m: 'strikethrough', n: 'underline', o: 'italic' };

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function isCodeChar(ch) {
  return ch === '§' || ch === '&';
}

function styleAttr(color, fmt) {
  const styles = [`color:${color}`];
  if (fmt.has('bold')) styles.push('font-weight:700');
  if (fmt.has('italic')) styles.push('font-style:italic');
  const deco = [];
  if (fmt.has('underline')) deco.push('underline');
  if (fmt.has('strikethrough')) deco.push('line-through');
  if (deco.length) styles.push(`text-decoration:${deco.join(' ')}`);
  if (fmt.has('obfuscated')) styles.push('opacity:0.85');
  return styles.join(';');
}

function tryParseHexSequence(raw, i, codeChar) {
  if (raw[i + 1]?.toLowerCase() !== 'x') return null;
  const hex = [];
  let pos = i + 2;
  for (let h = 0; h < 6 && pos + 1 < raw.length; h++) {
    if (isCodeChar(raw[pos])) {
      hex.push(raw[pos + 1]);
      pos += 2;
    } else break;
  }
  if (hex.length !== 6) return null;
  return { color: `#${hex.join('')}`, next: pos };
}

export function mcTextToHtml(text) {
  if (text == null || text === '') return '';
  let raw = String(text);
  raw = raw.replace(/\\x([0-9a-fA-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
  raw = raw.replace(/\\u00a7/gi, '§');

  const spans = [];
  let color = '#FFFFFF';
  const fmt = new Set();
  let out = '';
  let i = 0;

  const openSpan = () => `<span class="mc-seg" style="${styleAttr(color, fmt)}">`;

  const closeSpans = () => {
    while (spans.length) {
      out += '</span>';
      spans.pop();
    }
  };

  const reopen = () => {
    closeSpans();
    out += openSpan();
    spans.push(1);
  };

  reopen();

  while (i < raw.length) {
    const ch = raw[i];
    if (isCodeChar(ch) && i + 1 < raw.length) {
      const code = raw[i + 1];
      const lower = code.toLowerCase();

      if (lower === 'r') {
        color = '#FFFFFF';
        fmt.clear();
        closeSpans();
        reopen();
        i += 2;
        continue;
      }

      const hexSeq = tryParseHexSequence(raw, i, ch);
      if (hexSeq) {
        color = hexSeq.color;
        closeSpans();
        reopen();
        i = hexSeq.next;
        continue;
      }

      if (LEGACY[lower]) {
        color = LEGACY[lower];
        closeSpans();
        reopen();
        i += 2;
        continue;
      }

      if (FORMAT[lower]) {
        fmt.add(FORMAT[lower]);
        closeSpans();
        reopen();
        i += 2;
        continue;
      }

      if (ch === '&' && lower === '#') {
        const slice = raw.slice(i, i + 8);
        if (/^&#[0-9a-fA-F]{6}/i.test(slice)) {
          color = `#${slice.slice(2, 8)}`;
          closeSpans();
          reopen();
          i += 8;
          continue;
        }
      }
    }

    if (ch === '#' && /^#[0-9a-fA-F]{6}/.test(raw.slice(i, i + 7))) {
      color = raw.slice(i, i + 7);
      closeSpans();
      reopen();
      i += 7;
      continue;
    }

    out += escapeHtml(ch);
    i += 1;
  }

  closeSpans();
  return out;
}

/** Log4j / terminal ANSI SGR → HTML (truecolor + basic). */
export function ansiToHtml(text) {
  if (text == null || text === '') return '';
  let raw = String(text).replace(/\u001b/g, '\x1b');
  if (!raw.includes('\x1b[') && /\[\d+(?:;\d+)*m/.test(raw)) {
    raw = raw.replace(/(?<!\x1b)\[(\d+(?:;\d+)*m)/g, '\x1b[$1');
  }

  let color = '#d4d4d4';
  const fmt = new Set();
  let out = '';
  const spans = [];

  const openSpan = () => `<span class="mc-seg" style="${styleAttr(color, fmt)}">`;

  const closeSpans = () => {
    while (spans.length) {
      out += '</span>';
      spans.pop();
    }
  };

  const reopen = () => {
    closeSpans();
    out += openSpan();
    spans.push(1);
  };

  reopen();

  const re = /\x1b\[([0-9;]*)m/g;
  let last = 0;
  let m;
  while ((m = re.exec(raw)) !== null) {
    out += escapeHtml(raw.slice(last, m.index));
    last = re.lastIndex;
    const codes = m[1].split(';').filter(Boolean).map(Number);
    if (!codes.length) {
      color = '#d4d4d4';
      fmt.clear();
      closeSpans();
      reopen();
      continue;
    }
    for (let i = 0; i < codes.length; i++) {
      const c = codes[i];
      if (c === 0) {
        color = '#d4d4d4';
        fmt.clear();
      } else if (c === 1) fmt.add('bold');
      else if (c === 3) fmt.add('italic');
      else if (c === 4) fmt.add('underline');
      else if (c >= 30 && c <= 37) {
        color = ['#000', '#c00', '#0a0', '#aa0', '#00a', '#a0a', '#fa0', '#aaa'][c - 30];
      } else if (c === 38 && codes[i + 1] === 2 && i + 4 < codes.length) {
        const r = codes[i + 2];
        const g = codes[i + 3];
        const b = codes[i + 4];
        color = `rgb(${r},${g},${b})`;
        i += 4;
      } else if (c === 38 && codes[i + 1] === 5 && i + 2 < codes.length) {
        const n = codes[i + 2];
        color = ansi256(n);
        i += 2;
      }
    }
    closeSpans();
    reopen();
  }
  out += escapeHtml(raw.slice(last));
  closeSpans();
  return out;
}

function ansi256(n) {
  if (n < 16) {
    const base = ['#000', '#800', '#080', '#880', '#008', '#808', '#f80', '#ccc'];
    return base[n] || '#ccc';
  }
  if (n < 232) {
    const i = n - 16;
    const r = Math.floor(i / 36) * 51;
    const g = Math.floor((i % 36) / 6) * 51;
    const b = (i % 6) * 51;
    return `rgb(${r},${g},${b})`;
  }
  const g = (n - 232) * 10 + 8;
  return `rgb(${g},${g},${g})`;
}
