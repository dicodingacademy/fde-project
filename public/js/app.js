(() => {
  const toasts = document.getElementById('toasts');
  const expire = (n) => {
    if (n.nodeType !== 1) return;
    const kill = () => (n.matches(':hover, :focus-within') ? setTimeout(kill, 1500) : n.remove());
    setTimeout(kill, Number(n.dataset.ttl) || 6000);
  };

  toasts.childNodes.forEach(expire);
  new MutationObserver((muts) => muts.forEach((m) => m.addedNodes.forEach(expire))).observe(toasts, { childList: true });
  if (location.search.includes('flash=')) {
    const u = new URL(location.href); u.searchParams.delete('flash'); history.replaceState(null, '', u);
  }

  document.addEventListener('htmx:sseBeforeMessage', (e) => {
    const el = e.target;
    if (el.classList?.contains('htmx-request') || el.querySelector?.('.htmx-request')) e.preventDefault();
  });

  const countdown = () => document.querySelectorAll('[data-countdown]').forEach((el) => {
    const mins = Math.ceil((Date.parse(el.dataset.countdown) - Date.now()) / 60000);
    const hh = Math.floor(mins / 60), mm = mins % 60;
    el.textContent = mins <= 0 ? 'Waktu habis' : hh ? `${hh} jam${mm ? ` ${mm} menit` : ''}` : `${mm} menit`;
  });

  countdown(); setInterval(countdown, 20000);
  document.addEventListener('htmx:afterSettle', countdown);
  const skew = Date.parse(document.querySelector('meta[name="server-now"]')?.content || '') - Date.now() || 0;
  const now = () => Date.now() + skew;

  const fmtLeft = (s) => {
    if (s >= 3600) { const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60); return `${h} jam${m ? ` ${m} menit` : ''}`; }
    return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  };

  const fallbackDone = new Set();
  const releaseTick = () => {
    document.querySelectorAll('[data-release]').forEach((el) => {
      const s = Math.ceil((Date.parse(el.dataset.release) - now()) / 1000);
      const within = Number(el.dataset.releaseWithin || Infinity);
      el.hidden = s > within;
      el.toggleAttribute('data-released', s <= 0);
      if (s > 0) { el.textContent = (el.dataset.releasePrefix || '') + fmtLeft(s); return; }
      el.textContent = el.dataset.releaseDone || 'Membuka…';
      const iso = el.dataset.release;
      if (el.closest('.project-card') && !fallbackDone.has(iso) && document.getElementById('project-filters')) {
        fallbackDone.add(iso);
        setTimeout(() => {
          if (document.querySelector(`.project-card [data-release="${iso}"]`)) htmx.trigger(document.body, 'board-refresh');
        }, 8000 + Math.random() * 4000);
      }
    });
  };

  releaseTick(); setInterval(releaseTick, 1000);
  document.addEventListener('htmx:afterSettle', releaseTick);
  let sseSeen = false;
  document.addEventListener('htmx:sseOpen', () => {
    if (sseSeen && document.getElementById('project-filters')) setTimeout(() => htmx.trigger(document.body, 'board-refresh'), Math.random() * 3000);
    sseSeen = true;
  });

  const ARM_MS = 6000;
  const armed = new Map(); // id tiket → batas waktu (ms)
  const cardOf = (el) => el.closest('.project-card');

  const disarm = (card) => {
    if (!card) return;
    clearTimeout(card._armTimer);
    armed.delete(card.id);
    delete card.dataset.armed;
    const conf = card.querySelector('[data-claim-confirm]'), arm = card.querySelector('[data-claim-arm]');
    if (conf) conf.hidden = true;
    if (arm) { arm.hidden = false; arm.setAttribute('aria-expanded', 'false'); }
  };

  const armCard = (card, until, fresh) => {
    const conf = card.querySelector('[data-claim-confirm]'), arm = card.querySelector('[data-claim-arm]');
    const go = card.querySelector('[data-claim-go]');
    if (!conf || !arm || !go) return armed.delete(card.id);
    const left = until - Date.now();
    if (left <= 0) return disarm(card);
    armed.set(card.id, until);
    card.dataset.armed = '';
    card.style.setProperty('--arm-ms', ARM_MS + 'ms');
    card.style.setProperty('--arm-delay', -(ARM_MS - left) + 'ms');
    arm.hidden = true; arm.setAttribute('aria-expanded', 'true');
    conf.hidden = false;
    if (fresh) { go.disabled = true; setTimeout(() => (go.disabled = false), 350); }
    go.focus({ preventScroll: true });
    clearTimeout(card._armTimer);
    card._armTimer = setTimeout(() => disarm(card), left);
  };

  document.addEventListener('click', (e) => {
    const armBtn = e.target.closest('[data-claim-arm]');
    if (armBtn) {
      document.querySelectorAll('.project-card[data-armed]').forEach(disarm); // satu konfirmasi saja
      return armCard(cardOf(armBtn), Date.now() + ARM_MS, true);
    }
    const cancel = e.target.closest('[data-claim-cancel]');
    if (cancel) { const card = cardOf(cancel); disarm(card); card?.querySelector('[data-claim-arm]')?.focus(); }
  });

  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') document.querySelectorAll('.project-card[data-armed]').forEach(disarm); });
  document.addEventListener('htmx:beforeRequest', (e) => { if (e.target.matches?.('[data-claim-go]')) armed.delete(cardOf(e.target)?.id); });
  document.addEventListener('htmx:load', (e) => {
    const card = e.detail.elt?.classList?.contains('project-card') ? e.detail.elt : null;
    if (card && armed.has(card.id)) armCard(card, armed.get(card.id), false);
  });

  const DRAFT_FIELDS = ['docUrl', 'summary'];
  const draftKey = (form) => 'fde-draft:' + form.dataset.draftKey;
  const draftNote = (form, text, withDiscard) => {
    const note = form.querySelector('[data-draft-note]');
    if (!note) return;
    note.hidden = !text;
    note.textContent = text || '';
    if (withDiscard) {
      const btn = document.createElement('button');
      btn.type = 'button'; btn.className = 'draft-note__discard'; btn.textContent = 'Buang draft';
      btn.addEventListener('click', () => {
        localStorage.removeItem(draftKey(form));
        DRAFT_FIELDS.forEach((n) => { const el = form.elements[n]; if (el) el.value = el.defaultValue; });
        draftNote(form, '');
      });
      note.append(' ', btn);
    }
  };

  const restoreDrafts = (root) => root.querySelectorAll?.('form[data-draft-key]').forEach((form) => {
    let d; try { d = JSON.parse(localStorage.getItem(draftKey(form)) || 'null'); } catch { d = null; }
    if (!d) return;
    const differs = DRAFT_FIELDS.some((n) => form.elements[n] && (d[n] ?? '') !== form.elements[n].value);
    if (!differs) return;
    DRAFT_FIELDS.forEach((n) => { if (form.elements[n] && typeof d[n] === 'string') form.elements[n].value = d[n]; });
    // Panel "Perbarui proposal" yang terlipat dibuka agar draft terlihat.
    const det = form.closest('details'); if (det) det.open = true;
    const t = new Date(d.at);
    draftNote(form, `Draft dari ${t.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })} dipulihkan dari perangkat ini.`, true);
  });

  let draftTimer;
  document.addEventListener('input', (e) => {
    const form = e.target.closest?.('form[data-draft-key]');
    if (!form) return;
    clearTimeout(draftTimer);
    draftTimer = setTimeout(() => {
      const d = { at: Date.now() };
      DRAFT_FIELDS.forEach((n) => (d[n] = form.elements[n]?.value ?? ''));
      try { localStorage.setItem(draftKey(form), JSON.stringify(d)); draftNote(form, 'Draft tersimpan di perangkat ini.'); } catch { }
    }, 400);
  });

  document.addEventListener('htmx:beforeSwap', (e) => {
    const form = e.detail.requestConfig?.elt;
    if (!form?.matches?.('form[data-draft-key]') || e.detail.xhr.status >= 400) return;
    if ((e.detail.xhr.getResponseHeader('HX-Reswap') || '') === 'none') return;
    localStorage.removeItem(draftKey(form));
  });

  restoreDrafts(document);
  document.addEventListener('htmx:load', (e) => restoreDrafts(e.detail.elt));

  document.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-copy]');
    if (!btn) return;
    navigator.clipboard?.writeText(btn.dataset.copy).catch(() => { });
    const label = btn.querySelector('[data-copy-label]');
    if (label) label.textContent = btn.dataset.copiedLabel || 'Tersalin';
  });

  document.addEventListener('submit', (e) => {
    const msg = e.target.dataset?.confirm;
    if (msg && !confirm(msg)) e.preventDefault();
  }, true);

  const useFallback = (img) => {
    const alt = img.dataset.fallback;
    if (!alt) return;
    delete img.dataset.fallback; // sekali saja, cegah loop bila cadangan ikut gagal
    img.src = alt;
  };
  document.addEventListener('error', (e) => { if (e.target.tagName === 'IMG') useFallback(e.target); }, true);
  document.querySelectorAll('img[data-fallback]').forEach((img) => { if (img.complete && img.naturalWidth === 0) useFallback(img); });

  document.addEventListener('htmx:beforeRequest', (e) => {
    if (e.detail.elt?.id === 'notif-bell' && document.visibilityState !== 'visible') e.preventDefault();
  });

  document.querySelectorAll('[data-all-events]').forEach((all) => {
    const sync = () => all.form.querySelectorAll('[data-event]').forEach((c) => (c.disabled = all.checked));
    all.addEventListener('change', sync); sync();
  });
})();
