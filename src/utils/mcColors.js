/** Minecraft legacy (§/&) and hex (#RRGGBB) color codes → HTML. */

const LEGACY = {
  '0': '#000000', '1': '#0000AA', '2': '#00AA00', '3': '#00AAAA',
  '4': '#AA0000', '5': '#AA00AA', '6': '#FFAA00', '7': '#AAAAAA',
  '8': '#555555', '9': '#5555FF', a: '#55FF55', b: '#55FFFF',
  c: '#FF5555', d: '#FF55FF', e: '#FFFF55', f: '#FFFFFF',
};

const FORMAT = {
  k: 'obfuscated', l: 'bold', m: 'strikethrough', n: 'underline', o: 'italic',
};

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * @param {string} text
 * @returns {string} safe HTML
 */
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

  const openSpan = () => {
    const styles = [`color:${color}`];
    if (fmt.has('bold')) styles.push('font-weight:700');
    if (fmt.has('italic')) styles.push('font-style:italic');
    if (fmt.has('underline')) styles.push('text-decoration:underline');
    if (fmt.has('strikethrough')) styles.push('text-decoration:line-through');
    if (fmt.has('obfuscated')) styles.push('opacity:0.85');
    return `<span style="${styles.join(';')}">`;
  };

  const flush = () => {
    while (spans.length) {
      out += '</span>';
      spans.pop();
    }
    out += openSpan();
    spans.push(1);
  };

  flush();

  while (i < raw.length) {
    const ch = raw[i];
    if ((ch === '§' || ch === '&') && i + 1 < raw.length) {
      const code = raw[i + 1];
      const lower = code.toLowerCase();

      if (lower === 'r') {
        color = '#FFFFFF';
        fmt.clear();
        while (spans.length) {
          out += '</span>';
          spans.pop();
        }
        flush();
        i += 2;
        continue;
      }

      if (lower === 'x' && (ch === '§' || ch === '&')) {
        const hex = [];
        for (let h = 0; h < 6 && i + 2 + h * 2 < raw.length; h++) {
          if (raw[i + 2 + h * 2] === '§' || raw[i + 2 + h * 2] === '&') {
            hex.push(raw[i + 3 + h * 2]);
          }
        }
        if (hex.length === 6) {
          color = `#${hex.join('')}`;
          while (spans.length) {
            out += '</span>';
            spans.pop();
          }
          flush();
          i += 2 + 12;
          continue;
        }
      }

      if (LEGACY[lower]) {
        color = LEGACY[lower];
        while (spans.length) {
          out += '</span>';
          spans.pop();
        }
        flush();
        i += 2;
        continue;
      }

      if (FORMAT[lower]) {
        fmt.add(FORMAT[lower]);
        while (spans.length) {
          out += '</span>';
          spans.pop();
        }
        flush();
        i += 2;
        continue;
      }

      if (/[0-9a-f]/i.test(code) && ch === '&') {
        color = LEGACY[lower] || color;
        while (spans.length) {
          out += '</span>';
          spans.pop();
        }
        flush();
        i += 2;
        continue;
      }
    }

    if (ch === '#' && /^#[0-9a-fA-F]{6}/.test(raw.slice(i, i + 7))) {
      color = raw.slice(i, i + 7);
      while (spans.length) {
        out += '</span>';
        spans.pop();
      }
      flush();
      i += 7;
      continue;
    }

    out += escapeHtml(ch);
    i += 1;
  }

  while (spans.length) out += '</span>';
  return out;
}
