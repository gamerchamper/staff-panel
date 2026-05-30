/** Lightweight YAML syntax highlighting → safe HTML */

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function isYamlPath(path) {
  if (!path) return false;
  const lower = path.toLowerCase();
  return lower.endsWith('.yml') || lower.endsWith('.yaml');
}

export function highlightYaml(text) {
  if (text == null) return '';
  const lines = String(text).split('\n');
  return lines
    .map((line) => {
      const trimmed = line.trimStart();
      if (!trimmed || trimmed.startsWith('#')) {
        return `<span class="yaml-comment">${escapeHtml(line)}</span>`;
      }
      if (/^---\s*$/.test(trimmed) || /^\.\.\.\s*$/.test(trimmed)) {
        return `<span class="yaml-doc">${escapeHtml(line)}</span>`;
      }
      const list = line.match(/^(\s*)(-\s+)(.*)$/);
      if (list) {
        return `${escapeHtml(list[1])}<span class="yaml-punct">${escapeHtml(list[2])}</span>${highlightYamlValue(list[3])}`;
      }
      const kv = line.match(/^(\s*)([A-Za-z0-9_.-]+)(\s*:\s*)(.*)$/);
      if (kv) {
        return `${escapeHtml(kv[1])}<span class="yaml-key">${escapeHtml(kv[2])}</span><span class="yaml-punct">${escapeHtml(kv[3])}</span>${highlightYamlValue(kv[4])}`;
      }
      return highlightYamlValue(line);
    })
    .join('\n');
}

function highlightYamlValue(rest) {
  if (!rest) return '';
  const s = rest.trim();
  if (!s) return escapeHtml(rest);
  if (s.startsWith('"') || s.startsWith("'")) {
    return `<span class="yaml-string">${escapeHtml(rest)}</span>`;
  }
  if (/^(true|false|null|yes|no|on|off)$/i.test(s)) {
    return `<span class="yaml-bool">${escapeHtml(rest)}</span>`;
  }
  if (/^-?\d+(\.\d+)?([eE][+-]?\d+)?$/.test(s)) {
    return `<span class="yaml-num">${escapeHtml(rest)}</span>`;
  }
  if (s.startsWith('[') || s.startsWith('{')) {
    return `<span class="yaml-punct">${escapeHtml(rest)}</span>`;
  }
  return `<span class="yaml-plain">${escapeHtml(rest)}</span>`;
}
