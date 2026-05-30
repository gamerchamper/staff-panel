/** Syntax highlighting for the VS Code–style file editor */

import { highlightYaml, isYamlPath } from './yamlHighlight.js';

export { isYamlPath };

export function detectLanguage(path) {
  if (!path) return 'plaintext';
  const n = path.toLowerCase();
  if (n.endsWith('.yml') || n.endsWith('.yaml')) return 'yaml';
  if (n.endsWith('.json') || n.endsWith('.mcmeta')) return 'json';
  if (n.endsWith('.properties') || n.endsWith('.lang')) return 'properties';
  if (n.endsWith('.md') || n.endsWith('.markdown')) return 'markdown';
  if (n.endsWith('.xml') || n.endsWith('.html') || n.endsWith('.xhtml')) return 'xml';
  if (n.endsWith('.java') || n.endsWith('.kt')) return 'java';
  if (n.endsWith('.js') || n.endsWith('.mjs') || n.endsWith('.cjs')) return 'javascript';
  if (n.endsWith('.ts')) return 'typescript';
  if (n.endsWith('.css') || n.endsWith('.scss')) return 'css';
  if (n.endsWith('.sh') || n.endsWith('.bash')) return 'shell';
  if (n.endsWith('.toml')) return 'toml';
  if (n.endsWith('.cfg') || n.endsWith('.conf') || n.endsWith('.ini')) return 'ini';
  if (n.endsWith('.txt') || n.endsWith('.log')) return 'log';
  if (n.endsWith('.sk')) return 'skript';
  return 'plaintext';
}

function esc(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function highlightCode(text, language) {
  if (text == null) return '';
  switch (language) {
    case 'yaml':
      return highlightYaml(text);
    case 'json':
      return highlightJson(text);
    case 'properties':
    case 'ini':
    case 'toml':
      return highlightProperties(text);
    case 'markdown':
      return highlightMarkdown(text);
    case 'xml':
      return highlightXml(text);
    case 'javascript':
    case 'typescript':
    case 'java':
      return highlightGenericCode(text);
    case 'skript':
      return highlightSkript(text);
    default:
      return esc(text);
  }
}

function highlightJson(text) {
  return esc(text).replace(
    /("(?:\\.|[^"\\])*")(\s*:)?|\b(true|false|null)\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g,
    (m, str, colon, bool) => {
      if (colon) return `<span class="syn-key">${str}</span><span class="syn-punct">:</span>`;
      if (bool) return `<span class="syn-bool">${m}</span>`;
      if (str) return `<span class="syn-string">${m}</span>`;
      return `<span class="syn-num">${m}</span>`;
    }
  );
}

function highlightProperties(text) {
  return String(text)
    .split('\n')
    .map((line) => {
      if (!line.trim() || line.trimStart().startsWith('#')) {
        return `<span class="syn-comment">${esc(line)}</span>`;
      }
      const m = line.match(/^([^#=:]+)(=|:)(.*)$/);
      if (m) {
        return `<span class="syn-key">${esc(m[1])}</span><span class="syn-punct">${esc(m[2])}</span><span class="syn-string">${esc(m[3])}</span>`;
      }
      return esc(line);
    })
    .join('\n');
}

function highlightMarkdown(text) {
  return String(text)
    .split('\n')
    .map((line) => {
      if (/^#{1,6}\s/.test(line)) return `<span class="syn-heading">${esc(line)}</span>`;
      if (/^```/.test(line)) return `<span class="syn-punct">${esc(line)}</span>`;
      if (/^\s*[-*]\s/.test(line)) return `<span class="syn-punct">${esc(line.slice(0, 2))}</span>${esc(line.slice(2))}`;
      return esc(line).replace(/\*\*([^*]+)\*\*/g, '<span class="syn-bold">$1</span>');
    })
    .join('\n');
}

function highlightXml(text) {
  return String(text)
    .split('\n')
    .map((line) =>
      esc(line).replace(
        /(&lt;\/?)([\w:-]+)|(&quot;(?:\\.|[^&])*&quot;)/g,
        (m, bracket, tag, str) => {
          if (tag) return `${bracket}<span class="syn-tag">${tag}</span>`;
          if (str) return `<span class="syn-string">${str}</span>`;
          return m;
        }
      )
    )
    .join('\n');
}

function highlightGenericCode(text) {
  return esc(text)
    .replace(/(\/\/.*$|#.*$)/gm, '<span class="syn-comment">$1</span>')
    .replace(/("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')/g, '<span class="syn-string">$&</span>')
    .replace(/\b(\d+(?:\.\d+)?)\b/g, '<span class="syn-num">$1</span>')
    .replace(
      /\b(function|const|let|var|return|if|else|for|while|class|import|export|public|private|void|int|boolean|true|false|null|new|this)\b/g,
      '<span class="syn-keyword">$1</span>'
    );
}

/** Skript (.sk) — events, effects, variables, expressions */
const SK_KEYWORDS =
  /\b(on|command|function|local|global|loop|if|else|while|stop|cancel event|trigger|wait|set|add|remove|delete|clear|broadcast|send|message|execute|make|open|close|heal|damage|give|kick|ban|teleport|spawn|drop|ignite|extinguish|play sound|play effect|register|import|from|to|parse|return|true|false|and|or|not|is|contains|in|at|with|using|called|named|arg|args|player|players|world|all|any|every|random|between|times|seconds|minutes|ticks|level|exp|experience)\b/gi;

function highlightSkript(text) {
  return String(text).split('\n').map(highlightSkriptLine).join('\n');
}

function highlightSkriptLine(line) {
  const trimmed = line.trimStart();
  if (!trimmed || trimmed.startsWith('#')) {
    return `<span class="syn-sk-comment">${esc(line)}</span>`;
  }
  if (/^on\s+/i.test(trimmed)) {
    const m = line.match(/^(\s*)(on\s+)(.+)$/i);
    if (m) {
      return `${esc(m[1])}<span class="syn-sk-event">${esc(m[2])}</span><span class="syn-sk-event-name">${highlightSkriptTail(m[3])}</span>`;
    }
  }
  return highlightSkriptTail(line);
}

function highlightSkriptTail(text) {
  const placeholders = [];
  const mark = (html) => {
    const id = placeholders.length;
    placeholders.push(html);
    return `\x01${id}\x01`;
  };

  let s = text;
  s = s.replace(/"(?:\\.|[^"\\])*"/g, (m) => mark(`<span class="syn-sk-string">${esc(m)}</span>`));
  s = s.replace(/'(?:\\.|[^'\\])*'/g, (m) => mark(`<span class="syn-sk-string">${esc(m)}</span>`));
  s = s.replace(/\{@[\w.-]+\}/g, (m) => mark(`<span class="syn-sk-var">${esc(m)}</span>`));
  s = s.replace(/\{_[\w.-]*\}/g, (m) => mark(`<span class="syn-sk-var">${esc(m)}</span>`));
  s = s.replace(/\{-[\w.-]*\}/g, (m) => mark(`<span class="syn-sk-var">${esc(m)}</span>`));
  s = s.replace(/\{[^}]*\}/g, (m) => mark(`<span class="syn-sk-expr">${esc(m)}</span>`));
  s = s.replace(/%[^%]+%/g, (m) => mark(`<span class="syn-sk-expr">${esc(m)}</span>`));

  s = esc(s);
  s = s.replace(SK_KEYWORDS, (m) => `<span class="syn-sk-keyword">${m}</span>`);
  s = s.replace(/\b(\d+(?:\.\d+)?)\b/g, (m) => `<span class="syn-sk-num">${m}</span>`);

  return s.replace(/\x01(\d+)\x01/g, (_, i) => placeholders[Number(i)] ?? '');
}
