import { mcTextToHtml } from './mcColors.js';

function esc(s) {
  const d = document.createElement('div');
  d.textContent = s;
  return d.innerHTML;
}

/** Render Minecraft § / hex color codes as colored HTML. */
function mcHtml(text) {
  if (text == null || text === '') return '';
  return mcTextToHtml(text);
}

function fmt(ts) {
  const n = Number(ts);
  if (!n) return '—';
  return new Date(n).toLocaleString();
}

function isImageAtt(a) {
  const ct = String(a.contentType || '').toLowerCase();
  const name = String(a.name || '').toLowerCase();
  return ct.startsWith('image/') || /\.(png|jpe?g|gif|webp)$/i.test(name);
}

function isVideoAtt(a) {
  const ct = String(a.contentType || '').toLowerCase();
  const name = String(a.name || '').toLowerCase();
  return ct.startsWith('video/') || /\.(mp4|webm|mov)$/i.test(name);
}

function renderAttachments(attachments) {
  if (!attachments?.length) return '';
  return `<div class="share-attachments">${attachments
    .map((a) => {
      const url = a.url;
      if (!url) return '';
      const label = esc(a.name || 'attachment');
      if (isImageAtt(a)) {
        return `<button type="button" class="share-attach-img-btn" data-url="${esc(url)}" data-alt="${label}">
          <img class="share-attach-img" src="${esc(url)}" alt="${label}" loading="lazy" />
        </button>`;
      }
      if (isVideoAtt(a)) {
        return `<video class="share-attach-video" src="${esc(url)}" controls playsinline preload="metadata"></video>`;
      }
      return `<a class="share-attach-file" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${label}</a>`;
    })
    .join('')}</div>`;
}

function renderMessage(m) {
  const authorText = m.author || m.authorPlain || 'User';
  const contentText = m.contentFormatted || m.content || '';
  return `<article class="share-msg">
    <header class="share-msg-head">
      <strong class="mc-font">${mcHtml(authorText)}</strong>
      ${m.authorRole ? `<span class="share-pill">${esc(m.authorRole)}</span>` : ''}
      <time>${esc(fmt(m.ts))}</time>
    </header>
    ${contentText ? `<div class="share-msg-content mc-font">${mcHtml(contentText)}</div>` : ''}
    ${renderAttachments(m.attachments)}
  </article>`;
}

function renderPayload(payload) {
  const kind = payload.kind;
  let header = '';
  if (kind === 'punishment' && payload.punishment) {
    const p = payload.punishment;
    header = `<div class="share-meta-grid">
      <div><span class="share-pill">${esc(String(p.type || '').toUpperCase())}</span></div>
      <div><strong>Player:</strong> <span class="mc-font">${mcHtml(p.playerName)}</span></div>
      <div><strong>Reason:</strong> <span class="mc-font">${mcHtml(p.reason || '—')}</span></div>
      <div><strong>Staff:</strong> ${esc(p.staff || 'Staff')}</div>
      <div><strong>When:</strong> ${esc(fmt(p.createdAt))}</div>
      <div><strong>Status:</strong> ${p.active ? 'Active' : 'Inactive'}</div>
    </div>`;
  } else if (payload.ticket) {
    const t = payload.ticket;
    header = `<div class="share-meta-grid">
      <div><strong>Ticket:</strong> ${esc(t.ticketNumber)}</div>
      <div><strong>Subject:</strong> <span class="mc-font">${mcHtml(t.subject)}</span></div>
      <div><strong>Player:</strong> <span class="mc-font">${mcHtml(t.openerDisplay)}</span></div>
      <div><strong>Status:</strong> ${esc(t.status)}</div>
    </div>`;
  } else if (payload.case) {
    const c = payload.case;
    header = `<div class="share-meta-grid">
      <div><span class="share-pill">${esc(String(c.type || '').toUpperCase())}</span> <span class="share-pill">${esc(c.status)}</span></div>
      <div><strong>Player:</strong> <span class="mc-font">${mcHtml(c.playerName)}</span></div>
      <div><strong>Reason:</strong> <span class="mc-font">${mcHtml(c.reason || '—')}</span></div>
      <div><strong>Staff:</strong> ${esc(c.staff || 'Staff')}</div>
    </div>`;
  } else if (payload.chat) {
    const c = payload.chat;
    header = `<div class="share-meta-grid">
      <div><strong>Channel:</strong> ${esc(c.channel)}</div>
      ${c.serverName ? `<div><strong>Server:</strong> ${esc(c.serverName)}</div>` : ''}
    </div>`;
  }

  const msgs = (payload.messages || []).map(renderMessage).join('');
  const titleHtml = mcHtml(payload.title || 'Shared record');
  const subtitlePlain = payload.subtitle || '';

  return `<div class="share-header">
    <h1 class="mc-font">${titleHtml}</h1>
    <p>${esc(subtitlePlain)}</p>
    ${header}
  </div>
  <div class="share-messages">${msgs || '<p class="share-loading">No messages in this share.</p>'}</div>`;
}

async function apiBase() {
  const r = await fetch('/runtime-config.json');
  const c = await r.json();
  return c.apiUrl || '';
}

function bindLightbox(root) {
  let box = document.getElementById('share-lightbox');
  if (!box) {
    box = document.createElement('div');
    box.id = 'share-lightbox';
    box.className = 'share-lightbox hidden';
    box.innerHTML = '<img alt="" />';
    document.body.appendChild(box);
    box.addEventListener('click', () => box.classList.add('hidden'));
  }
  root.querySelectorAll('.share-attach-img-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const url = btn.dataset.url;
      const img = box.querySelector('img');
      img.src = url;
      img.alt = btn.dataset.alt || '';
      box.classList.remove('hidden');
    });
  });
}

async function main() {
  const root = document.getElementById('share-root');
  const token = root?.dataset?.token;
  if (!root || !token) return;

  try {
    const base = await apiBase();
    const res = await fetch(`${base}/api/public/share/${encodeURIComponent(token)}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || res.statusText);
    root.innerHTML = renderPayload(data.payload);
    bindLightbox(root);
  } catch (e) {
    root.innerHTML = `<p class="share-error">${esc(e.message)}</p>`;
  }
}

main();
