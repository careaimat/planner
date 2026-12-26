(() => {
  'use strict';

  const T = window.PlannerText;
  const $ = (id) => document.getElementById(id);
  const query = new URLSearchParams(location.search);

  // "?demo" runs on sample tasks held in memory: no sheet, nothing saved
  if (query.has('demo') && !window.PLANNER_DEMO) {
    const s = document.createElement('script');
    s.src = './demo.js';
    s.onload = start;
    document.head.appendChild(s);
  } else {
    start();
  }

  function start() {
    const demo = window.PLANNER_DEMO || null;

    /* ---------- storage and connection ---------- */

    const memory = new Map();
    const disk = {
      getItem(k) {
        if (demo) return memory.has(k) ? memory.get(k) : null;
        try { return localStorage.getItem(k); } catch { return memory.has(k) ? memory.get(k) : null; }
      },
      setItem(k, v) {
        memory.set(k, v);
        if (!demo) localStorage.setItem(k, v);
      },
      removeItem(k) {
        memory.delete(k);
        if (!demo) try { localStorage.removeItem(k); } catch { /* blocked */ }
      },
    };
    const remember = (k, v) => { try { disk.setItem(k, v); } catch { /* full or blocked */ } };

    const KEYS = {
      url: 'planner.cloud.url', token: 'planner.cloud.token', theme: 'planner.cloud.theme',
      side: 'planner.cloud.sidebarHidden', ticked: 'planner.v2.hideTicked', words: 'planner.v2.heartWords', full: 'planner.v2.fullScreen',
    };
    const conn = { url: disk.getItem(KEYS.url) || '', token: disk.getItem(KEYS.token) || '' };
    const connected = () => Boolean(demo || (conn.url && conn.token));

    // text/plain avoids a preflight request, which Apps Script can't answer
    async function call(action, payload = {}, to = conn) {
      if (demo) return demo.api(action, payload);
      const stop = new AbortController();
      const timer = setTimeout(() => stop.abort(), 30000);
      try {
        const res = await fetch(to.url, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify({ ...payload, token: to.token, action }),
          signal: stop.signal,
        });
        if (!res.ok) throw new Error(`Google answered with error ${res.status}`);
        return await res.json();
      } finally {
        clearTimeout(timer);
      }
    }

    const store = new window.PlannerStore.Store({
      storage: disk,
      send: (action, payload) => call(action, payload),
      onChange: (statusOnly) => (statusOnly ? renderStatus() : renderSoon()),
      onNotice: (text) => toast(text),
    });
    store.onRename = (from, to) => {
      if (drafts.has(from)) { drafts.set(to, drafts.get(from)); drafts.delete(from); }
      if (openId !== from) return;
      openId = to;
      if (edit) edit.id = to;
      syncAddress('replace');
    };
    store.onLanded = (task) => {
      if (edit && edit.id === task.id) edit.base = store.base(task.id);
    };

    store.onStuck = (op) => {
      const t = op.task || store.get(op.id);
      toast(`“${t ? T.bareTitle(t.title) : 'A change'}” isn’t in your sheet yet.`, [['See why', openStuck]], 12000);
    };

    // Words that give a task a heart. Names stay out of this public file: they are typed in Settings.
    let words = [];
    const setWords = (text) => {
      remember(KEYS.words, text);
      words = text.split(',').map((w) => w.trim()).filter(Boolean);
    };
    setWords(disk.getItem(KEYS.words) || 'gf, girlfriend');
    store.onPrefs = (text) => {
      if (!text || text === words.join(', ')) return;
      setWords(text);
      renderSoon();
    };
    const isHeart = (t) => T.hasHeart(t, words);

    /* ---------- state ---------- */

    let openId = null;
    let edit = null; // { id, base, timer, dirty }
    let doneOpen = false;
    let freshId = null;
    let popId = null;
    const leaving = new Map(); // just ticked: stays in place while it is crossed off
    const drafts = new Map(); // half-typed steps and follow-ups, per task
    const calm = matchMedia('(prefers-reduced-motion: reduce)');
    const narrow = matchMedia('(max-width: 800px)');
    let wanted = null; // a linked task this device hasn't downloaded yet
    let hideTicked = disk.getItem(KEYS.ticked) === 'true';
    const task = () => (openId ? store.get(openId) : null);

    const tg = { initData: '', app: null };
    const inHash = new URLSearchParams(location.hash.slice(1));
    if (inHash.get('tgWebAppData')) tg.initData = inHash.get('tgWebAppData');
    const useAddress = !demo && !tg.initData;

    /* ---------- small builders ---------- */

    function el(tag, props = {}, ...kids) {
      const node = document.createElement(tag);
      for (const [k, v] of Object.entries(props)) {
        if (k === 'class') node.className = v;
        else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
        else if (v === true) node.setAttribute(k, '');
        else if (v !== false && v != null) node.setAttribute(k, v);
      }
      node.append(...kids.filter((x) => x != null));
      return node;
    }

    const HEART_LINE = document.querySelector('#i-heart path').getAttribute('d');
    const BOX = '<path class="box" d="M3.4 3.2C7.8 2.7 12.3 2.7 16.7 3.1c.5 4.4.5 9 .1 13.5-4.4.5-9 .5-13.5.1-.4-4.4-.4-9 .1-13.5z"/>' +
      '<path class="mark" pathLength="1" d="M5.2 10.2c1.5 1 2.7 2.4 3.7 4.2C11.300 9.500 15 5 20 1.700"/>';
    const HEART = '<g clip-path="url(#heart-clip)"><path class="liquid" d="M-22 4q5-3.200 10 0t10 0 10 0 10 0 10 0 10 0V34h-60z"/></g>' +
      `<path class="box" d="${HEART_LINE}"/>`;
    const icon = (name) => {
      const holder = document.createElement('template');
      holder.innerHTML = `<svg aria-hidden="true"><use href="#i-${name}"/></svg>`;
      return holder.content.firstChild;
    };

    function tickFor(t) {
      const heart = isHeart(t);
      const b = el('button', {
        type: 'button', role: 'checkbox', 'aria-checked': String(t.done),
        class: `tick${heart ? ' heart' : ''}`,
        'aria-label': `${t.done ? 'Reopen' : 'Mark done'}: ${T.bareTitle(t.title)}`,
        title: t.done ? 'Reopen' : 'Mark done',
        onclick: (e) => { e.stopPropagation(); const now = store.get(t.id); if (now) setDone(now, !now.done); },
      });
      b.innerHTML = `<svg viewBox="0 0 20 20" aria-hidden="true">${heart ? HEART : BOX}</svg>`;
      return b;
    }

    function progress(t) {
      const all = T.steps(t.body);
      return { all: all.length, ticked: all.filter((s) => s.checked).length, next: all.find((s) => !s.checked) };
    }

    const plain = (md) => {
      const d = document.createElement('template');
      d.innerHTML = T.render(md);
      return d.content.textContent.trim();
    };

    function soonLabel(t) {
      if (t.done) return '';
      const days = T.daysUntil(T.dateIn(t.comment, t.created));
      if (days === null || days > 30) return '';
      return days === 0 ? 'today' : days === 1 ? 'tomorrow' : `in ${days} days`;
    }

    function markMatch(node, text, q) {
      const at = q ? text.toLowerCase().indexOf(q) : -1;
      if (at === -1) { node.append(text); return node; }
      node.append(text.slice(0, at), el('mark', {}, text.slice(at, at + q.length)), text.slice(at + q.length));
      return node;
    }

    /** Swaps in only the rows that differ, so a click, a focus or an animation under way survives a save. */
    function patch(host, rows) {
      const old = new Map([...host.children].map((n) => [n.dataset.key, n]));
      const animate = !calm.matches && !document.hidden && old.size < 90;
      const was = new Map(animate ? [...old].map(([k, n]) => [k, n.offsetTop]) : []);
      let next = host.firstElementChild;
      rows.forEach(({ key, node, first }) => {
        const drawn = node.outerHTML;
        let live = old.get(key);
        old.delete(key);
        if (!live || live.drawn !== drawn) {
          node.dataset.key = key;
          node.drawn = drawn;
          if (first) first(node);
          if (live) {
            if (next === live) next = node;
            live.replaceWith(node);
          }
          live = node;
        }
        if (live === next) next = next.nextElementSibling;
        else host.insertBefore(live, next);
      });
      old.forEach((n) => { if (n === next) next = n.nextElementSibling; n.remove(); });
      if (!animate) return;
      [...host.children].forEach((n) => {
        const from = was.get(n.dataset.key);
        const by = from === undefined ? 0 : from - n.offsetTop;
        if (by) n.animate([{ translate: `0 ${by}px` }, { translate: '0 0' }], { duration: 260, easing: 'cubic-bezier(.2, .8, .2, 1)' });
      });
    }

    const rowOf = (t, opts) => ({
      key: t.id,
      node: itemRow(t, opts),
      first: (node) => {
        if (t.id === popId) node.querySelector('.tick').classList.add('pop');
        if (t.id === freshId) node.classList.add('new');
      },
    });

    /** Open tasks, plus any still being crossed off, in the order they already had. */
    const onList = () => store.all().filter((t) => !t.done || leaving.has(t.id))
      .sort((a, b) => (a.pinned !== b.pinned ? (a.pinned ? -1 : 1) : String(b.created).localeCompare(String(a.created))));

    function itemRow(t, { q = '', sub, slip = false } = {}) {
      const p = progress(t);
      const title = el('span', { class: 'item-title' }, markMatch(el('span', { class: 'ink' }), T.bareTitle(t.title), q));
      let below = sub === undefined ? t.comment : sub;
      const inPlan = q && !T.bareTitle(t.title).toLowerCase().includes(q) && !t.comment.toLowerCase().includes(q);
      if (inPlan) {
        const line = t.body.split('\n').find((l) => l.toLowerCase().includes(q)) || '';
        const clean = plain(line) || line.trim();
        const at = clean.toLowerCase().indexOf(q);
        below = at > 40 ? '…' + clean.slice(at - 30) : clean;
      }
      const open = el('button', { type: 'button', class: 'item-open', 'data-open': t.id, 'aria-current': t.id === openId ? 'true' : false }, title);
      if (below) open.append(markMatch(el('span', { class: 'item-sub' }), below, q));

      const side = el('span', { class: 'item-side' });
      const soon = soonLabel(t);
      if (inPlan) side.append(el('span', { class: 'in-plan' }, 'in plan'));
      if (soon) side.append(el('span', { class: 'soon' }, soon));
      const before = !slip && t.parentId && store.get(t.parentId);
      const plan = p.all && !t.done ? `${p.ticked}/${p.all}` : t.body.trim() && !p.all && !inPlan ? 'plan' : '';
      if (before || plan) {
        side.append(el('span', { title: before ? `Follows: ${T.bareTitle(before.title)}` : p.all ? 'Steps ticked' : 'Has a plan' },
          before ? icon('follow') : null, plan));
      }

      const state = leaving.has(t.id) ? ' struck' : t.done ? ' done' : t.pinned ? ' pinned' : '';
      return el('li', {
        class: slip ? `item slip on-paper${state}` : `item${state}${t.id === openId ? ' on on-paper' : ''}`,
      }, tickFor(t), open, side.childNodes.length ? side : null);
    }

    /* ---------- drawing ---------- */

    // A redraw between pressing and releasing the mouse would move what is being clicked
    let pressing = false;
    let owed = false;
    function renderSoon() {
      if (pressing) owed = true;
      else render();
    }
    document.addEventListener('pointerdown', () => { pressing = true; }, true);
    ['pointerup', 'pointercancel'].forEach((type) => document.addEventListener(type, () => {
      pressing = false;
      setTimeout(() => { if (owed && !pressing) render(); });
    }, true));

    function render() {
      owed = false;
      const focused = document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.open : null;
      const inSide = focused && $('side').contains(document.activeElement);
      if (openId && !task() && store.loaded) leaveTask();
      if (wanted && !openId && store.get(wanted)) {
        const id = wanted;
        wanted = null;
        show(id);
        syncAddress('push');
        return;
      }
      renderList();
      renderHome();
      renderTask();
      renderStatus();
      if (focused) {
        const again = (inSide ? $('side') : $('home')).querySelector(`[data-open="${focused}"]`);
        if (again) again.focus({ preventScroll: true });
      }
      freshId = null;
      popId = null;
    }

    function renderList() {
      const q = $('search').value.trim().toLowerCase();
      const hit = (t) => !q || [T.bareTitle(t.title), t.comment, t.body].some((s) => String(s).toLowerCase().includes(q));
      const shown = store.all().filter(hit);
      const active = onList().filter(hit);
      const done = shown.filter((t) => t.done && !leaving.has(t.id));

      const rows = [];
      active.forEach((t, i) => {
        if (i && active[i - 1].pinned && !t.pinned) rows.push({ key: 'gap', node: el('li', { class: 'gap', 'aria-hidden': 'true' }) });
        rows.push(rowOf(t, { q }));
      });
      patch($('active-list'), rows);

      const empty = $('active-empty');
      empty.hidden = active.length > 0;
      empty.textContent = !connected() ? 'Not connected yet. Open Settings to connect your sheet.'
        : !store.loaded ? 'Loading your tasks…'
          : q ? (done.length ? 'Only finished tasks match.' : 'Nothing matches.')
            : 'Nothing on the list.';

      $('done-section').hidden = done.length === 0;
      const open = q ? true : doneOpen;
      $('done-label').textContent = `Done (${done.length})`;
      $('done-toggle').setAttribute('aria-expanded', String(open));
      $('done-list').hidden = !open;
      patch($('done-list'), open ? done.map((t) => rowOf(t, { q })) : []);
    }

    function renderHome() {
      $('home').hidden = Boolean(openId);
      $('shell').classList.toggle('has-task', Boolean(openId));
      drawDate();
      if (openId) return;
      const note = $('home-note');
      if (!connected() || !store.loaded) {
        $('home-sum').replaceChildren();
        patch($('pile'), []);
        note.replaceChildren(...(connected() ? [el('p', {}, 'Loading your tasks…')] : [
          el('p', {}, 'Connect your Google Sheet and your tasks will be waiting here.'),
          el('button', { type: 'button', class: 'btn btn-main', onclick: openSettings }, 'Connect'),
        ]));
        return;
      }
      const pinned = onList().filter((t) => t.pinned);
      // A pile stays a pile up to five; the list beside it has the rest
      const shown = pinned.slice(0, 5);
      patch($('pile'), shown.map((t) => {
        const { next } = progress(t);
        return rowOf(t, { slip: true, sub: next ? `Next: ${plain(next.text)}` : t.comment });
      }));
      [...$('pile').children].forEach((n, i) => n.style.setProperty('--i', i));
      const more = pinned.length - shown.length;
      note.replaceChildren(...(more ? [el('p', {}, `${more} more pinned in the list.`)]
        : pinned.length ? [] : [el('p', {}, store.all().length ? 'Pin a task and it will wait here as a slip.' : 'A clear desk. Add something when it comes to mind.')]));
    }

    function drawDate() {
      const now = new Date();
      const day = now.toLocaleDateString('en-GB', { weekday: 'long' });
      const date = now.toLocaleDateString('en-GB', { day: 'numeric', month: 'long' });
      $('home-date').replaceChildren(el('span', { class: 'day' }, day), el('span', {}, date));
      const all = store.all();
      const count = (n, label) => el('span', {}, el('b', {}, String(n)), ` ${label}`);
      const counts = () => (store.loaded && connected() ? [
        count(all.filter((t) => !t.done).length, 'active'),
        count(all.filter((t) => !t.done && t.pinned).length, 'pinned'),
        count(all.filter((t) => t.done).length, 'done'),
      ] : []);
      $('home-sum').replaceChildren(...counts());
      $('phone-date').replaceChildren(el('strong', {}, day), el('strong', {}, date), el('p', { class: 'counts' }, ...counts()));
    }

    function chip(t, lead) {
      return el('button', {
        type: 'button', class: `chip${t.done ? ' done' : ''}`, onclick: () => openTask(t.id),
      }, icon(lead === 'From' ? 'from' : 'follow'), `${lead}:`, el('b', {}, T.bareTitle(t.title)));
    }

    function renderTask() {
      const t = task();
      $('task').hidden = !openId;
      if (!t) return;
      if (store.conflicts[t.id] && edit && !edit.dirty) stopEditing();
      const editing = Boolean(edit);

      // "was" is what the field showed before any typing, so leaving it untouched never writes it back
      const fill = (field, text) => {
        if (document.activeElement === field && field.value !== field.was) return;
        if (field.value !== text) field.value = text;
        field.was = text;
      };
      fill($('title'), T.bareTitle(t.title));
      fill($('comment'), t.comment);
      fit($('title'));
      patch($('title-tick'), [{
        key: 'tick', node: tickFor(t), first: (n) => { if (t.id === popId) n.classList.add('pop'); },
      }]);
      $('btn-pin').setAttribute('aria-pressed', String(t.pinned));
      $('btn-heart').setAttribute('aria-pressed', String(isHeart(t)));
      $('btn-edit').textContent = editing ? 'Preview' : 'Edit';
      $('btn-edit').classList.toggle('btn-main', editing);

      const before = t.parentId && store.get(t.parentId);
      $('chain').replaceChildren(...(before ? [chip(before, 'From')] : []),
        ...store.all().filter((c) => c.parentId === t.id).map((c) => chip(c, 'Follow-up')));

      const conflict = store.conflicts[t.id];
      $('conflict').hidden = !conflict;
      $('conflict-text').textContent = 'This plan changed somewhere else while you were writing. Below is the newer one. ' +
        (store.modern ? 'Whichever you don’t keep is saved in Earlier versions.' : 'Copy yours first if you might want both.');

      if (edit) {
        // Someone else's change shows up while nothing here is unsaved
        if (!edit.dirty && !store.outbox.some((o) => o.id === t.id) && $('editor').value.trimEnd() !== t.body.trimEnd()) {
          const at = $('editor').selectionStart;
          $('editor').value = t.body;
          $('editor').setSelectionRange(at, at);
          edit.base = store.base(t.id);
          fit($('editor'));
        }
      } else {
        drawPlan(t.body);
      }
      const p = progress(t);
      $('plan').hidden = Boolean(edit);
      $('editor').hidden = !edit;
      $('add-step').hidden = Boolean(edit) || Boolean(conflict);
      $('plan-tools').hidden = Boolean(edit) || p.ticked === 0;
      $('plan-progress').textContent = `${p.ticked} of ${p.all} steps ticked`;
      $('btn-ticked').textContent = hideTicked ? 'Show ticked' : 'Hide ticked';
      $('plan').classList.toggle('hide-ticked', hideTicked);
    }

    /** Ticking a step changes only that step, so its pen stroke can play. */
    function drawPlan(body) {
      const plan = $('plan');
      const list = T.steps(body);
      const shape = body.split('\n');
      list.forEach((s) => { shape[s.line] = shape[s.line].replace(/\[[xX]\]/, '[ ]'); });
      const key = shape.join('\n');
      if (plan.shape !== key) {
        plan.shape = key;
        plan.innerHTML = T.render(body);
      }
      plan.querySelectorAll('input[data-step]').forEach((box) => {
        const { checked } = list[Number(box.dataset.step)];
        box.checked = checked;
        box.closest('.step').classList.toggle('is-ticked', checked);
      });
      plan.querySelectorAll('.step').forEach((li) => {
        li.classList.toggle('is-finished', ![...li.querySelectorAll('input[data-step]')].some((b) => !b.checked));
      });
    }

    function renderStatus() {
      const n = store.waiting;
      const waiting = n ? `, ${n} ${n === 1 ? 'change' : 'changes'} waiting` : '';
      const lost = store.stuck.length;
      const state = !demo && !connected() ? 'none' : lost && store.status !== 'saving' ? 'stuck' : demo ? 'demo' : store.status;
      const text = {
        demo: 'Sample tasks', none: 'Not connected', saving: 'Saving…',
        offline: `Offline${waiting}`, denied: 'Passcode not accepted',
        stuck: `${lost} not saved. See why`,
      }[state] || '';
      $('btn-sync').dataset.state = state;
      $('sync-text').textContent = text;
      $('btn-sync').title = state === 'offline' ? `${store.error}. Click to try again.`
        : state === 'denied' || state === 'none' ? 'Open settings' : 'Up to date. Click to refresh.';
      $('btn-sync').setAttribute('aria-label', text || 'Up to date. Refresh.');
      $('saved').textContent = edit && edit.dirty ? 'Typing…' : text && state !== 'demo' ? text : '';
      $('saved').style.display = ['offline', 'denied', 'stuck'].includes(state) ? 'inline' : '';
    }

    function fit(area) {
      const keep = $('task-scroll').scrollTop;
      area.style.height = 'auto';
      area.style.height = `${area.scrollHeight + 2}px`;
      if (area !== $('new-title')) $('task-scroll').scrollTop = keep;
    }

    /* ---------- toast ---------- */

    let toastTimer;
    function toast(text, actions = [], ms = 6000) {
      clearTimeout(toastTimer);
      const box = $('toast');
      box.replaceChildren(el('span', {}, text), ...actions.map(([label, run]) => el('button', {
        type: 'button', onclick: () => { box.hidden = true; run(); },
      }, label)));
      box.hidden = false;
      toastTimer = setTimeout(() => { box.hidden = true; }, ms);
    }

    async function copy(text, said) {
      try {
        await navigator.clipboard.writeText(text);
      } catch {
        const ta = el('textarea', { style: 'position:fixed;opacity:0' });
        ta.value = text;
        const host = document.querySelector('dialog[open]') || document.body;
        host.append(ta);
        ta.select();
        const ok = document.execCommand('copy');
        ta.remove();
        if (!ok) { toast('This browser blocked copying.'); return; }
      }
      toast(said, [], 3000);
    }

    /* ---------- opening and closing ---------- */

    function syncAddress(how) {
      if (!useAddress) return;
      const base = location.pathname + location.search;
      const url = openId ? `${base}#/t/${openId}` : base;
      if (how === 'push') history.pushState({ fromHome: true }, '', url);
      else history.replaceState(openId ? history.state : null, '', url);
    }

    function keepDrafts() {
      if (!openId) return;
      const d = {
        step: $('step-text').value, title: $('follow-title').value, comment: $('follow-comment').value,
        pin: $('follow-pin').checked, done: $('follow-done').checked,
      };
      if (d.step.trim() || d.title.trim() || d.comment.trim()) drafts.set(openId, d);
      else drafts.delete(openId);
    }

    /** from: the slip or row that was pressed, so the sheet can grow out of it. */
    function show(id, from) {
      keepDrafts();
      stopEditing();
      closeMenu();
      const wasHome = !openId;
      const slip = from && from.closest('.slip');
      const at = slip && slip.getBoundingClientRect();
      openId = id;
      if (tg.app) tg.app.BackButton[id ? 'show' : 'hide']();
      paintTelegram();
      render();
      const d = drafts.get(id) || {};
      $('step-text').value = d.step || '';
      closeFollow();
      if (d.title || d.comment) {
        openFollow(true);
        $('follow-title').value = d.title;
        $('follow-comment').value = d.comment;
        $('follow-pin').checked = d.pin;
        $('follow-done').checked = d.done;
      }
      $('task-scroll').scrollTop = 0;
      if (calm.matches || document.hidden) return;
      if (!id) { deal(); return; }
      if (slip && at.width) {
        const s = $('task').getBoundingClientRect();
        $('task').animate([
          { clipPath: `inset(${Math.max(0, at.top - s.top)}px ${Math.max(0, s.right - at.right)}px ${Math.max(0, s.bottom - at.bottom)}px ${Math.max(0, at.left - s.left)}px round 2px)` },
          { clipPath: 'inset(-30px round 4px)' },
        ], { duration: 300, easing: 'cubic-bezier(.3, .8, .2, 1)' });
      } else if (wasHome) {
        $('task').animate([{ opacity: 0, transform: 'translateX(-22px) rotate(-.4deg)' }, { opacity: 1, transform: 'none' }], { duration: 220, easing: 'cubic-bezier(.2, .8, .2, 1)' });
      } else {
        $('task-scroll').animate([{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], { duration: 170, easing: 'ease-out' });
      }
    }

    let dealt;
    function deal() {
      clearTimeout(dealt);
      $('pile').classList.remove('dealing');
      void $('pile').offsetWidth;
      $('pile').classList.add('dealing');
      dealt = setTimeout(() => $('pile').classList.remove('dealing'), 900);
    }

    function openTask(id, from) {
      wanted = null;
      const wasHome = !openId;
      if (openId === store.real(id)) { closeTask(); return; }
      commitMeta();
      show(store.real(id), from);
      syncAddress(wasHome ? 'push' : 'replace');
    }

    function closeTask() {
      if (!openId) return;
      commitMeta();
      if (useAddress && history.state && history.state.fromHome) { history.back(); return; }
      show(null);
      syncAddress('replace');
    }

    /** The open task no longer exists. */
    function leaveTask() {
      openId = null;
      if (edit) clearTimeout(edit.timer);
      edit = null;
      syncAddress('replace');
    }

    function fromAddress() {
      const m = location.hash.match(/^#\/t\/([a-z0-9]+)$/);
      return m ? m[1] : null;
    }
    window.addEventListener('popstate', () => { commitMeta(); show(fromAddress()); });

    /* ---------- changing tasks ---------- */

    function buzz(kind) {
      try {
        if (tg.app && tg.app.HapticFeedback) tg.app.HapticFeedback[kind === 'done' ? 'notificationOccurred' : 'impactOccurred'](kind === 'done' ? 'success' : 'light');
        else if (navigator.vibrate && matchMedia('(pointer: coarse)').matches) navigator.vibrate(kind === 'done' ? [8, 40, 14] : 8);
      } catch { /* not supported here */ }
    }

    function setDone(t, done) {
      const id = t.id;
      clearTimeout(leaving.get(id));
      leaving.delete(id);
      if (done) {
        popId = id;
        buzz('done');
        // Cross it off where it lies, then let the list close up
        if (!calm.matches) leaving.set(id, setTimeout(() => { leaving.delete(id); leaving.delete(store.real(id)); renderSoon(); }, isHeart(t) ? 1050 : 720));
      }
      store.update(id, { done });
      if (!done) { toast('Back on the list.', [], 2500); return; }
      toast('Done.', [
        ['Add what’s next', () => { if (openId !== store.real(id)) openTask(id); openFollow(); }],
        ['Undo', () => { clearTimeout(leaving.get(id)); leaving.delete(id); store.update(id, { done: false }); }],
      ]);
    }

    function spring(button, frames) {
      if (calm.matches) return;
      button.querySelector('svg').animate(frames, { duration: 380, easing: 'cubic-bezier(.3, 1.6, .5, 1)' });
    }
    function togglePin(t) {
      if (!t.pinned) spring($('btn-pin'), [{ transform: 'translateY(-9px) rotate(-24deg)' }, { transform: 'none' }]);
      buzz('tap');
      store.update(t.id, { pinned: !t.pinned });
    }
    function toggleHeart(t) {
      if (!isHeart(t)) spring($('btn-heart'), [{ transform: 'scale(.5)' }, { transform: 'none' }]);
      buzz('tap');
      store.update(t.id, { title: T.withHeart(t.title, !isHeart(t), t.comment, words) });
    }

    function removeTask(t) {
      const copyOf = { ...t };
      drafts.delete(t.id);
      if (openId === t.id) {
        if (edit) { clearTimeout(edit.timer); edit = null; }
        closeTask();
      }
      store.remove(t.id, 7000);
      toast('Task deleted.', [['Undo', () => store.undoRemove(copyOf)]], 7000);
    }

    function commitMeta() {
      const t = task();
      if (!t) return;
      const title = $('title').value.replace(/\s+/g, ' ').trim();
      const comment = $('comment').value.trim();
      const next = {};
      // Only what was typed here: an untouched field may be showing something older than the sheet
      if (title && title !== $('title').was) next.title = T.withHeart(title, isHeart(t), $('comment').was === comment ? t.comment : comment, words);
      if (comment !== $('comment').was) next.comment = comment;
      $('title').was = title || T.bareTitle(t.title);
      $('comment').was = comment;
      if (next.comment !== undefined && !next.title && /[♥♡]/.test(t.title)) next.title = T.withHeart(t.title, isHeart(t), comment, words);
      if (Object.keys(next).length) store.update(t.id, next);
      else if (!title) $('title').value = T.bareTitle(t.title);
    }

    [$('title'), $('comment')].forEach((field) => {
      field.addEventListener('blur', commitMeta);
      field.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); field.blur(); }
        if (e.key === 'Escape') {
          e.stopPropagation();
          const t = task();
          field.value = field === $('title') ? T.bareTitle(t.title) : t.comment;
          field.blur();
        }
      });
    });
    $('title').addEventListener('input', () => fit($('title')));

    /* ---------- capture ---------- */

    const title = $('new-title');
    function drawCapture() {
      const lines = T.splitCapture(title.value);
      $('capture-more').hidden = lines.length === 0;
      $('new-comment').hidden = lines.length > 1;
      $('btn-add').textContent = lines.length > 1 ? `Add ${lines.length} tasks` : 'Add';
      fit(title);
    }
    title.addEventListener('input', drawCapture);
    title.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('capture').requestSubmit(); }
      if (e.key === 'Escape') { e.stopPropagation(); title.blur(); }
    });
    $('capture').addEventListener('submit', (e) => {
      e.preventDefault();
      const lines = T.splitCapture(title.value);
      if (!lines.length) return;
      if (!connected()) { openSettings(); return; }
      const comment = lines.length === 1 ? $('new-comment').value.trim() : '';
      // Last line first, a second apart, so the list reads in the order it was typed
      const now = Date.now();
      let made;
      lines.slice().reverse().forEach((line, i) => {
        made = store.create({ title: line, comment }, now - (lines.length - 1 - i) * 1000);
      });
      freshId = made.id;
      title.value = '';
      $('new-comment').value = '';
      $('search').value = '';
      drawCapture();
      render();
      title.focus();
    });

    /* ---------- plan ---------- */

    $('plan').addEventListener('change', (e) => {
      const box = e.target.closest('input[data-step]');
      const t = task();
      if (!box || !t) return;
      const step = T.steps(t.body)[Number(box.dataset.step)];
      if (!step) return;
      buzz('tap');
      store.check(t.id, step, box.checked);
    });
    // A link inside a step opens the link and leaves the tick alone
    $('plan').addEventListener('click', (e) => { if (e.target.closest('a')) e.stopPropagation(); });

    $('btn-ticked').addEventListener('click', () => {
      hideTicked = !hideTicked;
      remember(KEYS.ticked, String(hideTicked));
      renderTask();
    });

    $('add-step').addEventListener('submit', (e) => {
      e.preventDefault();
      const t = task();
      const text = $('step-text').value.trim();
      if (!t || !text) return;
      $('step-text').value = '';
      store.update(t.id, { body: T.appendStep(t.body, text) }, { base: store.base(t.id) });
      $('step-text').focus();
    });

    function startEditing() {
      const t = task();
      if (!t || edit || store.conflicts[t.id]) return;
      edit = { id: t.id, base: store.base(t.id), timer: null, dirty: false };
      $('editor').value = t.body;
      renderTask();
      fit($('editor'));
      $('editor').focus({ preventScroll: true });
    }

    function saveEdit() {
      if (!edit) return;
      clearTimeout(edit.timer);
      if (!edit.dirty) return;
      edit.dirty = false;
      const t = store.get(edit.id);
      const body = $('editor').value;
      if (t && t.body !== body) store.update(edit.id, { body }, { base: edit.base });
      else renderStatus();
    }

    function stopEditing() {
      if (!edit) return;
      saveEdit();
      edit = null;
    }

    function toggleEdit() {
      if (edit) { stopEditing(); renderTask(); renderStatus(); } else startEditing();
    }

    const editor = $('editor');
    editor.addEventListener('input', () => {
      if (!edit) return;
      edit.dirty = true;
      clearTimeout(edit.timer);
      edit.timer = setTimeout(saveEdit, 900);
      fit(editor);
      renderStatus();
    });
    editor.addEventListener('blur', saveEdit);

    // insertText keeps the browser's own undo working
    function typeOver(from, to, text) {
      editor.setSelectionRange(from, to);
      const ok = text ? document.execCommand('insertText', false, text) : document.execCommand('delete');
      if (!ok) {
        editor.setRangeText(text, from, to, 'end');
        editor.dispatchEvent(new Event('input'));
      }
    }

    editor.addEventListener('keydown', (e) => {
      const { selectionStart: at, selectionEnd: end, value } = editor;
      const from = value.lastIndexOf('\n', at - 1) + 1;
      const line = value.slice(from, at);
      const item = line.match(/^(\s*)([-*]|(\d+)([.)]))(\s+)(\[[ xX]\]\s+)?/);
      if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey && at === end && item && !e.isComposing) {
        e.preventDefault();
        if (line.length === item[0].length) { typeOver(from, at, ''); return; } // empty item ends the list
        const mark = item[3] ? `${Number(item[3]) + 1}${item[4]}` : item[2];
        typeOver(at, at, `\n${item[1]}${mark}${item[5]}${item[6] ? '[ ] ' : ''}`);
      } else if (e.key === 'Tab' && item && at === end) {
        const back = e.shiftKey;
        if (back && !/^ {1,2}/.test(line)) return;
        e.preventDefault();
        if (back) {
          const n = line.match(/^ {1,2}/)[0].length;
          typeOver(from, from + n, '');
          editor.setSelectionRange(at - n, at - n);
        } else {
          typeOver(from, from, '  ');
          editor.setSelectionRange(at + 2, at + 2);
        }
      }
    });

    $('btn-keep-mine').addEventListener('click', () => store.resolveConflict(openId, true));
    $('btn-copy-mine').addEventListener('click', () => copy(store.conflicts[openId].mine, 'Your version is copied.'));
    $('btn-keep-theirs').addEventListener('click', () => store.resolveConflict(openId, false));

    /* ---------- follow-ups ---------- */

    function openFollow(quiet) {
      const t = task();
      if (!t) return;
      $('fold').classList.add('open');
      $('fold').inert = false;
      $('btn-follow').setAttribute('aria-expanded', 'true');
      $('follow-done-wrap').hidden = t.done;
      if (quiet === true) return;
      $('follow-pin').checked = t.pinned;
      $('task-scroll').scrollTo({ top: 0, behavior: calm.matches ? 'auto' : 'smooth' });
      $('follow-title').focus({ preventScroll: true });
    }
    function closeFollow() {
      $('follow').reset();
      $('fold').classList.remove('open');
      $('fold').inert = true;
      $('btn-follow').setAttribute('aria-expanded', 'false');
    }
    $('btn-follow').addEventListener('click', () => ($('fold').classList.contains('open') ? closeFollow() : openFollow()));
    $('follow-cancel').addEventListener('click', closeFollow);
    $('follow').addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.stopPropagation(); closeFollow(); }
    });
    $('follow').addEventListener('submit', (e) => {
      e.preventDefault();
      const t = task();
      const [name] = T.splitCapture($('follow-title').value);
      if (!t || !name) return;
      const fields = {
        comment: $('follow-comment').value.trim(), pinned: $('follow-pin').checked, parentId: t.id,
      };
      fields.title = T.withHeart(name, isHeart({ title: name }) || isHeart(t), fields.comment, words);
      if ($('follow-done').checked && !t.done) store.update(t.id, { done: true });
      const made = store.create(fields);
      closeFollow();
      openTask(made.id);
    });

    /* ---------- menu ---------- */

    function closeMenu() {
      $('menu').hidden = true;
      $('btn-more').setAttribute('aria-expanded', 'false');
    }
    $('btn-more').addEventListener('click', (e) => {
      e.stopPropagation();
      const opening = $('menu').hidden;
      $('menu').hidden = !opening;
      $('btn-more').setAttribute('aria-expanded', String(opening));
      if (opening) $('menu').querySelector('button').focus();
    });
    document.addEventListener('click', (e) => { if (!$('menu').contains(e.target)) closeMenu(); });
    $('menu').addEventListener('keydown', (e) => {
      const all = [...$('menu').querySelectorAll('button')];
      const at = all.indexOf(document.activeElement);
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        e.stopPropagation();
        all[(at + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length].focus();
      }
      if (e.key === 'Escape') { e.stopPropagation(); closeMenu(); $('btn-more').focus(); }
    });

    const planText = (t) => [`# ${T.bareTitle(t.title)}`, t.comment && `> ${t.comment}`, '', t.body]
      .filter((x) => x || x === '').join('\n').replace(/\n{3,}/g, '\n\n').trim();

    function briefFor(t) {
      const before = t.parentId && store.get(t.parentId);
      return [
        'Help me work out a plan for this task.',
        '',
        `Task: ${T.bareTitle(t.title)}`,
        t.comment ? `Comment: ${t.comment}` : null,
        before ? `Follows on from: ${T.bareTitle(before.title)}${before.done ? ' (done)' : ''}` : null,
        `Planner id: ${t.id}`,
        '',
        t.body.trim() ? `Plan so far:\n\n${t.body.trim()}` : 'There is no plan yet.',
        '',
        'We may go back and forth first. When I say it is ready, give me only the final plan in Markdown, in one code block:',
        '- Write clean instructions I can follow later, not a summary of our chat.',
        '- Use whatever structure suits the task, with "- [ ]" for steps I can tick.',
        '- Keep every line already marked "- [x]" word for word, still ticked.',
        '- Do not invent facts. Mark anything still undecided as open.',
      ].filter((l) => l !== null).join('\n');
    }

    $('menu').addEventListener('click', (e) => {
      const act = e.target.dataset.act;
      if (!act) return;
      stopEditing();
      commitMeta();
      const t = task();
      closeMenu();
      render();
      if (act === 'copy') copy(planText(t), 'Copied as Markdown.');
      if (act === 'brief') copy(briefFor(t), 'Brief copied. Paste it into a new chat.');
      if (act === 'delete') removeTask(t);
      if (act === 'history') openHistory(t);
      if (act === 'paste') { $('paste-text').value = ''; $('dlg-paste').showModal(); }
    });

    $('paste-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const t = task();
      // Chats usually wrap the plan in one code block
      const fenced = $('paste-text').value.trim().match(/^```[a-z]*\n([\s\S]*?)\n?```$/i);
      const text = T.rstrip(fenced ? fenced[1] : $('paste-text').value);
      if (!t || !text.trim()) return;
      const add = e.submitter && e.submitter.value === 'append';
      const body = add && t.body.trim() ? `${T.rstrip(t.body)}\n\n${text}` : T.carryOverChecks(t.body, text);
      store.update(t.id, { body }, { base: store.base(t.id), keep: true });
      $('dlg-paste').close();
      toast(add ? 'Added to the plan.' : 'Plan replaced.', [['Undo', () => store.update(t.id, { body: t.body })]]);
    });

    async function openHistory(t) {
      const box = $('hist-body');
      box.replaceChildren(el('p', { class: 'note' }, 'Loading…'));
      $('dlg-history').showModal();
      try {
        const reply = await call('history', { id: t.id });
        if (!reply.ok) {
          box.replaceChildren(el('p', { class: 'note' }, /Unknown action/.test(reply.error || '')
            ? 'Earlier versions start being kept once the Apps Script code is updated.' : `Could not load versions: ${reply.error}`));
          return;
        }
        if (!reply.versions.length) {
          box.replaceChildren(el('p', { class: 'note' }, 'No earlier versions yet. One is kept each time this plan is rewritten.'));
          return;
        }
        box.replaceChildren(
          el('p', { class: 'note' }, 'Bringing one back keeps the current plan here too.'),
          ...reply.versions.map((v) => {
            const view = el('div', { class: 'md' });
            view.innerHTML = T.render(v.body);
            view.querySelectorAll('input').forEach((i) => { i.tabIndex = -1; });
            return el('details', { class: 'version' },
              el('summary', {}, new Date(v.at).toLocaleString('en-GB', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })),
              view,
              el('button', {
                type: 'button', class: 'btn', onclick: () => {
                  store.update(t.id, { body: v.body }, { base: store.base(t.id), keep: true });
                  $('dlg-history').close();
                  toast('Earlier version is back.');
                },
              }, 'Bring this version back'));
          }));
      } catch {
        box.replaceChildren(el('p', { class: 'note' }, 'You are offline. Versions are kept in the sheet, so connect and try again.'));
      }
    }

    /* ---------- settings ---------- */

    function openSettings() {
      $('cfg-url').value = conn.url;
      $('cfg-token').value = conn.token;
      $('cfg-words').value = words.join(', ');
      $('cfg-error').hidden = true;
      $('cfg-off').hidden = !connected() || Boolean(demo);
      $('cfg-link').hidden = $('cfg-off').hidden;
      $('cfg-export').hidden = !store.loaded;
      $('cfg-tg').hidden = !canFill();
      if (canFill()) {
        $('cfg-full').checked = disk.getItem(KEYS.full) !== 'false';
        if (typeof tg.app.checkHomeScreenStatus === 'function') {
          tg.app.checkHomeScreenStatus((status) => { $('cfg-icon').hidden = status === 'unsupported' || status === 'added'; });
        }
      }
      $('dlg-settings').showModal();
    }
    $('btn-settings').addEventListener('click', openSettings);
    $('cfg-words').addEventListener('change', () => {
      setWords($('cfg-words').value);
      if (connected() && store.modern) call('setHeartWords', { words: words.join(', ') }).catch(() => {});
      render();
    });

    function openStuck() {
      const what = { create: 'New task', update: 'Change', check: 'Ticked step', delete: 'Delete', restore: 'Restore' };
      const rows = store.stuck.map((op) => {
        const t = op.task || store.get(op.id);
        const text = op.type === 'create' ? planText(op.task) : op.fields && op.fields.body;
        const long = text && text.length > 49000;
        return el('div', { class: 'stuck' },
          el('h3', {}, `${what[op.type]}: ${t ? T.bareTitle(t.title) : 'unknown task'}`),
          el('p', {}, long ? `This plan has ${text.length.toLocaleString('en')} characters, and one sheet cell holds 50,000. Shorten it or split it into a follow-up.` : `Google said: ${op.stuck}`),
          el('div', { class: 'row' },
            text ? el('button', { type: 'button', class: 'btn', onclick: () => copy(text, 'Text copied.') }, 'Copy text') : null,
            el('button', { type: 'button', class: 'btn btn-quiet danger', onclick: () => { store.discard(op); if (store.stuck.length) openStuck(); else $('dlg-stuck').close(); } }, 'Discard')));
      });
      $('stuck-body').replaceChildren(...rows);
      if (!$('dlg-stuck').open) $('dlg-stuck').showModal();
    }
    $('btn-retry').addEventListener('click', () => { $('dlg-stuck').close(); store.retryStuck(); });
    document.querySelectorAll('dialog').forEach((d) => {
      d.addEventListener('click', (e) => { if (e.target === d) d.close(); });
      d.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => d.close()));
    });

    function useConnection(url, token) {
      // A different sheet must not inherit this one's tasks or unsent changes
      if (conn.url !== url && conn.url) {
        store.reset();
        disk.removeItem('planner.v2.store');
        drafts.clear();
        show(null);
      }
      Object.assign(conn, { url, token });
      remember(KEYS.url, url);
      remember(KEYS.token, token);
      store.status = 'idle';
      store.refresh();
    }

    $('connect').addEventListener('submit', async (e) => {
      e.preventDefault();
      const url = $('cfg-url').value.trim();
      const token = $('cfg-token').value.trim();
      const err = $('cfg-error');
      const fail = (text) => { err.textContent = text; err.hidden = false; };
      err.hidden = true;
      if (demo) { fail('This is the sample version, so it can’t connect to a sheet.'); return; }
      if (!/^https:\/\/script\.google\.com\/.+\/exec$/.test(url)) {
        fail('The address should start with https://script.google.com and end with /exec.');
        return;
      }
      if (conn.url && conn.url !== url && store.outbox.length &&
        !confirm(`${store.outbox.length} unsent changes for the current sheet will be lost. Switch anyway?`)) return;
      $('cfg-save').disabled = true;
      $('cfg-save').textContent = 'Connecting…';
      try {
        const reply = await call('health', {}, { url, token });
        if (!reply.ok) { fail(reply.error === 'Unauthorized' ? 'That passcode doesn’t match the one in Apps Script.' : reply.error); return; }
        $('dlg-settings').close();
        useConnection(url, token);
      } catch {
        fail('No answer from that address. Check it, and that the web app is shared with “Anyone”.');
      } finally {
        $('cfg-save').disabled = false;
        $('cfg-save').textContent = 'Connect';
      }
    });

    $('cfg-off').addEventListener('click', () => {
      if (store.outbox.length && !confirm(`${store.outbox.length} unsent changes will be lost. Disconnect anyway?`)) return;
      [KEYS.url, KEYS.token, KEYS.words].forEach((k) => disk.removeItem(k));
      Object.assign(conn, { url: '', token: '' });
      words = [];
      drafts.clear();
      store.reset();
      $('dlg-settings').close();
      show(null);
      disk.removeItem('planner.v2.store');
    });

    $('cfg-link').addEventListener('click', () => {
      const bytes = new TextEncoder().encode(JSON.stringify({ ...conn, words: words.join(', ') }));
      const b64 = btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
      $('dlg-settings').close();
      copy(`${location.origin}${location.pathname}#setup=${b64}`, 'Link copied. It contains your passcode, so keep it to yourself.');
    });

    $('cfg-export').addEventListener('click', () => {
      const text = store.all().map((t) => `${planText(t)}\n\nStatus: ${t.done ? `done ${t.doneAt.slice(0, 10)}` : 'open'}, added ${t.created.slice(0, 10)}`)
        .join('\n\n---\n\n');
      const a = el('a', { href: URL.createObjectURL(new Blob([text], { type: 'text/markdown' })), download: `planner-${new Date().toISOString().slice(0, 10)}.md` });
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    });
    $('cfg-keys').addEventListener('click', () => { $('dlg-settings').close(); $('dlg-keys').showModal(); });

    /* ---------- look ---------- */

    const systemDark = matchMedia('(prefers-color-scheme: dark)');
    function applyTheme() {
      const dark = (disk.getItem(KEYS.theme) || (systemDark.matches ? 'dark' : 'light')) === 'dark';
      document.documentElement.dataset.theme = dark ? 'dark' : 'light';
      document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#10211d' : '#24524a');
      paintTelegram();
    }
    function toggleTheme() {
      remember(KEYS.theme, document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
      applyTheme();
    }
    systemDark.addEventListener('change', applyTheme);
    $('btn-theme').addEventListener('click', toggleTheme);
    applyTheme();

    /** The list may be hidden, or covered by the open task in a narrow window. */
    function showList() {
      if (sideOff) setSide(false);
      if (narrow.matches && openId) { commitMeta(); show(null); syncAddress('replace'); }
    }

    let sideOff = disk.getItem(KEYS.side) === 'true';
    function setSide(off) {
      sideOff = off;
      remember(KEYS.side, String(off));
      $('side').inert = off && !narrow.matches;
      $('shell').classList.toggle('side-off', off);
      if (task()) fit($('title'));
    }
    $('btn-side-hide').addEventListener('click', () => setSide(true));
    $('btn-side-show').addEventListener('click', () => setSide(false));
    $('side').inert = sideOff && !narrow.matches;
    narrow.addEventListener('change', () => { $('side').inert = sideOff && !narrow.matches; });
    $('shell').classList.toggle('side-off', sideOff);

    /* ---------- remaining buttons ---------- */

    document.addEventListener('click', (e) => {
      const b = e.target.closest('[data-open]');
      if (b) openTask(b.dataset.open, b);
    });
    $('btn-home').addEventListener('click', closeTask);
    $('btn-close').addEventListener('click', closeTask);
    $('btn-copy').addEventListener('click', () => { saveEdit(); copy(planText(task()), 'Copied as Markdown.'); });
    $('btn-pin').addEventListener('click', () => togglePin(task()));
    $('btn-heart').addEventListener('click', () => toggleHeart(task()));
    $('btn-edit').addEventListener('mousedown', (e) => e.preventDefault());
    $('btn-edit').addEventListener('click', toggleEdit);
    $('done-toggle').addEventListener('click', () => { doneOpen = !doneOpen; renderList(); });
    $('search').addEventListener('input', renderList);
    $('search').addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      $('search').value = '';
      $('search').blur();
      renderList();
    });
    $('btn-sync').addEventListener('click', () => {
      if (store.stuck.length) { openStuck(); return; }
      if (!connected() || store.status === 'denied') { openSettings(); return; }
      store.pump();
      store.refresh();
    });

    /* ---------- keyboard ---------- */

    // Physical keys (e.code), so shortcuts work on Russian and Kazakh layouts too
    document.addEventListener('keydown', (e) => {
      if (document.querySelector('dialog[open]')) return;
      const on = document.activeElement;
      const typing = on && (on.tagName === 'TEXTAREA' || (on.tagName === 'INPUT' && on.type !== 'checkbox'));
      const mod = e.ctrlKey || e.metaKey;
      const stop = (fn) => { e.preventDefault(); fn(); };

      if (mod && !e.altKey) {
        if (e.code === 'Backslash') stop(() => setSide(!sideOff));
        else if (e.code === 'KeyE' && task()) stop(toggleEdit);
        else if (e.code === 'KeyS' && edit) stop(saveEdit);
        return;
      }
      if (e.key === 'Escape') {
        if (edit) stop(toggleEdit);
        else if (typing) on.blur();
        else if (openId) stop(closeTask);
        return;
      }
      if (typing || e.altKey) return;

      const rowId = on && on.dataset && on.dataset.open;
      const t = (rowId && store.get(rowId)) || task();
      if (e.code === 'Backslash') stop(() => setSide(!sideOff));
      else if (e.code === 'Slash' && e.shiftKey) stop(() => $('dlg-keys').showModal());
      else if (e.code === 'Slash') stop(() => { showList(); $('search').focus(); $('search').select(); });
      else if (e.code === 'KeyN') stop(() => { showList(); $('new-title').focus(); });
      else if (e.code === 'KeyT') stop(toggleTheme);
      else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        const all = [...$('side').querySelectorAll('[data-open]')].filter((b) => b.offsetParent);
        if (!all.length) return;
        let at = all.indexOf(on);
        if (at === -1 && openId) at = all.findIndex((b) => b.dataset.open === openId);
        const step = e.key === 'ArrowDown' ? 1 : -1;
        stop(() => all[at === -1 ? 0 : Math.max(0, Math.min(all.length - 1, at + step))].focus());
      } else if (t && e.code === 'KeyX') stop(() => setDone(t, !t.done));
      else if (t && e.code === 'KeyP') stop(() => togglePin(t));
      else if (t && e.code === 'KeyH') stop(() => toggleHeart(t));
      else if (task() && e.code === 'KeyE') stop(toggleEdit);
      else if (task() && e.code === 'KeyF') stop(openFollow);
    });

    /* ---------- staying up to date ---------- */

    const live = () => connected() && document.visibilityState === 'visible' && store.status !== 'denied';
    document.addEventListener('visibilitychange', () => {
      document.documentElement.classList.toggle('asleep', document.hidden);
      if (document.visibilityState === 'hidden') {
        commitMeta();
        saveEdit();
        if (connected()) store.releaseHeld();
      } else if (live()) {
        store.pump();
        store.refresh();
      }
    });
    window.addEventListener('pagehide', () => { commitMeta(); saveEdit(); });
    window.addEventListener('online', () => { if (live()) { store.pump(); store.refresh(); } });
    setInterval(() => { if (live()) store.refresh(); }, 30000);
    // Redraw after midnight so the date and "in 3 days" are right
    let day = new Date().toDateString();
    setInterval(() => {
      const today = new Date().toDateString();
      if (day === today || edit) return;
      day = today;
      render();
    }, 60000);

    /* ---------- Telegram ---------- */

    const onPhone = () => Boolean(tg.app) && /^(android|ios)/.test(tg.app.platform || '');
    const canFill = () => onPhone() && tg.app.isVersionAtLeast('8.0');

    /** Telegram's status bar takes the colour of what is on screen, so its clock stays readable. */
    function paintTelegram() {
      if (!tg.app) return;
      const css = getComputedStyle(document.documentElement);
      const colour = css.getPropertyValue(openId && narrow.matches ? '--paper' : '--desk').trim();
      try {
        if (tg.app.isVersionAtLeast('6.9')) tg.app.setHeaderColor(colour);
        if (tg.app.isVersionAtLeast('6.1')) tg.app.setBackgroundColor(colour);
        if (tg.app.isVersionAtLeast('7.10')) tg.app.setBottomBarColor(colour);
      } catch { /* cosmetic only */ }
    }

    $('cfg-full').addEventListener('change', () => {
      remember(KEYS.full, String($('cfg-full').checked));
      tg.app[$('cfg-full').checked ? 'requestFullscreen' : 'exitFullscreen']();
    });
    $('cfg-icon').addEventListener('click', () => {
      $('dlg-settings').close();
      tg.app.addToHomeScreen();
    });

    async function startTelegram() {
      const api = query.get('api') || '';
      const url = /^[A-Za-z0-9_-]{20,}$/.test(api) ? `https://script.google.com/macros/s/${api}/exec` : conn.url;
      const s = document.createElement('script');
      s.src = 'https://telegram.org/js/telegram-web-app.js';
      s.onload = () => {
        const app = window.Telegram && window.Telegram.WebApp;
        if (!app) return;
        tg.app = app;
        app.ready();
        app.expand();
        if (app.disableVerticalSwipes && app.isVersionAtLeast('7.7')) app.disableVerticalSwipes();
        app.BackButton.onClick(closeTask);
        app.BackButton[openId ? 'show' : 'hide']();
        paintTelegram();
        // On a phone, take the whole screen so it feels like an app of its own
        if (canFill() && disk.getItem(KEYS.full) !== 'false') app.requestFullscreen();
      };
      document.head.appendChild(s);
      if (url === conn.url && conn.token) return;
      if (!url) { openSettings(); return; }
      // Anyone can write a link that points here with a different backend, so never switch without asking
      if (conn.url && conn.url !== url && !confirm('This link connects the planner to a different sheet. Switch to it?')) return;
      if (conn.url && conn.url !== url && store.outbox.length &&
        !confirm(`${store.outbox.length} unsent changes for the current sheet will be lost. Switch anyway?`)) return;
      // Telegram's signed launch data stands in for the passcode
      try {
        const reply = await call('telegramAuth', { initData: tg.initData }, { url, token: '' });
        if (reply.ok) useConnection(url, reply.token);
        else toast('Telegram sign-in was not accepted. Connect in Settings instead.');
      } catch {
        toast('Could not reach your sheet. Check the connection and reopen.');
      }
    }

    /* ---------- one-tap setup link ---------- */

    function readSetupLink() {
      const m = location.hash.match(/^#setup=([A-Za-z0-9_-]+)$/);
      if (!m) return;
      try {
        const bin = atob(m[1].replace(/-/g, '+').replace(/_/g, '/'));
        const cfg = JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0))));
        if (!/^https:\/\/script\.google\.com\//.test(cfg.url) || typeof cfg.token !== 'string') throw new Error();
        history.replaceState(null, '', location.pathname + location.search);
        // A link from someone else could otherwise quietly redirect new tasks to their sheet
        if (conn.url && conn.url !== cfg.url && !confirm('This link connects the planner to a different sheet. Switch to it?')) return;
        if (conn.url && conn.url !== cfg.url && store.outbox.length &&
          !confirm(`${store.outbox.length} unsent changes for the current sheet will be lost. Switch anyway?`)) return;
        if (typeof cfg.words === 'string' && cfg.words) setWords(cfg.words);
        useConnection(cfg.url.trim(), cfg.token.trim());
      } catch {
        history.replaceState(null, '', location.pathname + location.search);
        toast('That setup link is damaged. Copy a new one from Settings.');
      }
    }

    /* ---------- go ---------- */

    if (useAddress) {
      readSetupLink();
      window.addEventListener('hashchange', readSetupLink);
    }
    openId = useAddress ? fromAddress() : null;
    const asked = query.get('task');
    if (tg.initData && /^[a-z0-9]{8}$/.test(asked || '')) openId = asked;
    if (openId && !task()) { wanted = openId; openId = null; }
    render();
    if (openId) fit($('title')); else deal();
    if (document.fonts) document.fonts.ready.then(() => { if (task()) fit($('title')); });
    if (tg.initData) startTelegram();
    if (connected()) { store.pump(); store.refresh(); } else if (!tg.initData && !demo) openSettings();
    if (!demo && 'serviceWorker' in navigator && location.protocol === 'https:') {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
  }
})();
