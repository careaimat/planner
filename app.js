(() => {
  'use strict';

  const STORAGE_SELECTED = 'planner.cloud.selectedId';
  const STORAGE_THEME = 'planner.cloud.theme';
  const STORAGE_SIDEBAR = 'planner.cloud.sidebarHidden';
  const STORAGE_URL = 'planner.cloud.url';
  const STORAGE_TOKEN = 'planner.cloud.token';

  const state = {
    cloudUrl: localStorage.getItem(STORAGE_URL) || '',
    cloudToken: localStorage.getItem(STORAGE_TOKEN) || '',
    tasks: [],
    selectedId: localStorage.getItem(STORAGE_SELECTED) || null,
    sidebarHidden: localStorage.getItem(STORAGE_SIDEBAR) === 'true',
    searchQuery: '',
    doneExpanded: false,
    editMode: false,
    editingTaskId: null,
    dirty: false,
    saving: false,
    pendingExternalRefresh: false,
    saveTimer: null,
    syncing: false,
  };

  // DOM references
  const appShell = document.querySelector('.app-shell');
  const btnHome = document.getElementById('btn-home');
  const btnSync = document.getElementById('btn-sync');
  const btnSettings = document.getElementById('btn-settings');
  const btnSidebarHide = document.getElementById('btn-sidebar-hide');
  const btnSidebarShow = document.getElementById('btn-sidebar-show');
  const syncDot = document.getElementById('sync-dot');
  const themeToggle = document.getElementById('theme-toggle');
  const quickAddForm = document.getElementById('quick-add-form');
  const newTitleInput = document.getElementById('new-title');
  const newCommentInput = document.getElementById('new-comment');
  const searchInput = document.getElementById('search-input');
  const searchClear = document.getElementById('search-clear');
  const activeListEl = document.getElementById('active-list');
  const activeEmptyEl = document.getElementById('active-empty');
  const doneSectionEl = document.getElementById('done-section');
  const doneToggleBtn = document.getElementById('done-toggle');
  const doneCaretEl = document.getElementById('done-caret');
  const doneLabelEl = document.getElementById('done-label');
  const doneListEl = document.getElementById('done-list');

  const workspaceEmpty = document.getElementById('workspace-empty');
  const homeDateEl = document.getElementById('home-date');
  const homeStatsEl = document.getElementById('home-stats');
  const homePinnedEl = document.getElementById('home-pinned');
  const homePinnedListEl = document.getElementById('home-pinned-list');
  const workspaceContent = document.getElementById('workspace-content');
  const mobileBackBtn = document.getElementById('mobile-back-btn');
  const fileBadge = document.getElementById('file-badge');
  const saveStatus = document.getElementById('save-status');
  const btnPin = document.getElementById('btn-pin');
  const btnDone = document.getElementById('btn-done');
  const btnFollowup = document.getElementById('btn-followup');
  const btnMode = document.getElementById('btn-mode');
  const btnCopy = document.getElementById('btn-copy');
  const btnDelete = document.getElementById('btn-delete');
  const deleteConfirm = document.getElementById('delete-confirm');
  const btnDeleteYes = document.getElementById('btn-delete-yes');
  const btnDeleteNo = document.getElementById('btn-delete-no');
  const btnClose = document.getElementById('btn-close');
  const detailTitle = document.getElementById('detail-title');
  const detailComment = document.getElementById('detail-comment');
  const taskChainEl = document.getElementById('task-chain');
  const followupForm = document.getElementById('followup-form');
  const followupTitleInput = document.getElementById('followup-title');
  const followupCommentInput = document.getElementById('followup-comment');
  const followupPinCheckbox = document.getElementById('followup-pin');
  const followupCompleteParentWrap = document.getElementById('followup-complete-parent-wrap');
  const followupCompleteParentCheckbox = document.getElementById('followup-complete-parent');
  const btnFollowupCancel = document.getElementById('btn-followup-cancel');
  const conflictBanner = document.getElementById('conflict-banner');
  const btnConflictLoad = document.getElementById('btn-conflict-load');
  const btnConflictKeep = document.getElementById('btn-conflict-keep');
  const planPreview = document.getElementById('plan-preview');
  const planEditor = document.getElementById('plan-editor');

  // Connect Modal DOM
  const connectModal = document.getElementById('connect-modal');
  const connectForm = document.getElementById('connect-form');
  const cfgUrlInput = document.getElementById('cfg-url');
  const cfgTokenInput = document.getElementById('cfg-token');
  const connectError = document.getElementById('connect-error');
  const btnConnectClose = document.getElementById('btn-connect-close');
  const btnCopySetupLink = document.getElementById('btn-copy-setup-link');
  const btnDisconnect = document.getElementById('btn-disconnect');
  const btnConnectSave = document.getElementById('btn-connect-save');

  // Theme initialization
  function applyTheme(theme) {
    if (theme === 'dark') {
      document.documentElement.setAttribute('data-theme', 'dark');
    } else {
      document.documentElement.removeAttribute('data-theme');
    }
    localStorage.setItem(STORAGE_THEME, theme);
  }

  const savedTheme = localStorage.getItem(STORAGE_THEME);
  if (savedTheme) {
    applyTheme(savedTheme);
  } else if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) {
    applyTheme('dark');
  }

  themeToggle.addEventListener('click', () => {
    const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
    applyTheme(isDark ? 'light' : 'dark');
  });

  function applySidebarState() {
    appShell.classList.toggle('sidebar-hidden', state.sidebarHidden);
  }

  function toggleSidebar() {
    state.sidebarHidden = !state.sidebarHidden;
    localStorage.setItem(STORAGE_SIDEBAR, String(state.sidebarHidden));
    applySidebarState();
  }

  applySidebarState();
  btnSidebarHide.addEventListener('click', toggleSidebar);
  btnSidebarShow.addEventListener('click', toggleSidebar);

  // One-tap phone onboarding via #setup=<base64url>
  function consumeHashSetup() {
    const hash = window.location.hash || '';
    if (!hash.startsWith('#setup=')) return;
    try {
      let b64 = hash.slice('#setup='.length).replace(/-/g, '+').replace(/_/g, '/');
      while (b64.length % 4) b64 += '=';
      const jsonStr = decodeURIComponent(
        Array.from(atob(b64), (c) => '%' + c.charCodeAt(0).toString(16).padStart(2, '0')).join('')
      );
      const parsed = JSON.parse(jsonStr);
      if (parsed && typeof parsed.url === 'string' && typeof parsed.token === 'string') {
        state.cloudUrl = parsed.url.trim();
        state.cloudToken = parsed.token.trim();
        localStorage.setItem(STORAGE_URL, state.cloudUrl);
        localStorage.setItem(STORAGE_TOKEN, state.cloudToken);
      }
    } catch {
      // Ignore malformed setup hash
    } finally {
      history.replaceState(null, '', window.location.pathname + window.location.search);
    }
  }
  consumeHashSetup();

  // Utilities
  function isConfigured() {
    return Boolean(state.cloudUrl && state.cloudToken);
  }

  function setSyncIndicator(status, title) {
    syncDot.classList.remove('disconnected', 'error');
    if (status === 'disconnected') syncDot.classList.add('disconnected');
    if (status === 'error') syncDot.classList.add('error');
    syncDot.title = title;
  }

  function getSelectedTask() {
    return state.tasks.find((t) => t.id === state.selectedId) || null;
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatRelativeTime(iso) {
    if (!iso) return '';
    const time = Date.parse(iso);
    if (Number.isNaN(time)) return '';
    const diffSec = Math.floor((Date.now() - time) / 1000);
    if (diffSec < 45) return 'just now';
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return `${diffMin}m ago`;
    const diffHr = Math.floor(diffMin / 60);
    if (diffHr < 24) return `${diffHr}h ago`;
    const diffDay = Math.floor(diffHr / 24);
    if (diffDay < 30) return `${diffDay}d ago`;
    return iso.slice(0, 10);
  }

  function renderInline(escapedText) {
    const codeTokens = [];
    let out = escapedText.replace(/`([^`]+)`/g, (_, code) => {
      const idx = codeTokens.length;
      codeTokens.push(`<code>${code}</code>`);
      return `\u0000CODE${idx}\u0000`;
    });

    out = out.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, rawUrl) => {
      const unescapedUrl = rawUrl.replace(/&amp;/g, '&');
      if (/^(https?:\/\/|mailto:)/i.test(unescapedUrl)) {
        return `<a href="${rawUrl}" target="_blank" rel="noopener noreferrer">${label}</a>`;
      }
      return `${label} (${rawUrl})`;
    });

    out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    out = out.replace(/~~([^~]+)~~/g, '<del>$1</del>');
    out = out.replace(/(^|[^*])\*([^*]+)\*(?!\*)/g, '$1<em>$2</em>');

    out = out.replace(/\u0000CODE(\d+)\u0000/g, (_, idx) => codeTokens[Number(idx)] || '');
    return out;
  }

  function renderMarkdown(markdown) {
    const raw = String(markdown || '').replace(/\r\n/g, '\n');
    const lines = raw.split('\n');
    const html = [];
    let cbIndex = 0;

    let i = 0;
    while (i < lines.length) {
      const line = lines[i];

      const fenceMatch = line.match(/^```(.*)$/);
      if (fenceMatch) {
        const codeLines = [];
        i++;
        while (i < lines.length && !lines[i].match(/^```\s*$/)) {
          codeLines.push(escapeHtml(lines[i]));
          i++;
        }
        i++;
        html.push(`<pre><code>${codeLines.join('\n')}</code></pre>`);
        continue;
      }

      if (line.trim() === '') {
        i++;
        continue;
      }

      if (/^(\*{3,}|-{3,}|_{3,})\s*$/.test(line.trim())) {
        html.push('<hr />');
        i++;
        continue;
      }

      const headingMatch = line.match(/^(#{1,4})\s+(.+)$/);
      if (headingMatch) {
        const level = headingMatch[1].length;
        html.push(`<h${level}>${renderInline(escapeHtml(headingMatch[2]))}</h${level}>`);
        i++;
        continue;
      }

      if (/^>\s?/.test(line)) {
        const quoteLines = [];
        while (i < lines.length && /^>\s?/.test(lines[i])) {
          quoteLines.push(renderInline(escapeHtml(lines[i].replace(/^>\s?/, ''))));
          i++;
        }
        html.push(`<blockquote><p>${quoteLines.join('<br />')}</p></blockquote>`);
        continue;
      }

      if (
        line.includes('|') &&
        i + 1 < lines.length &&
        /^\s*\|?(\s*:?-{2,}:?\s*\|)+\s*:?-{2,}:?\s*\|?\s*$/.test(lines[i + 1])
      ) {
        const splitRow = (rowLine) =>
          rowLine
            .trim()
            .replace(/^\|/, '')
            .replace(/\|$/, '')
            .split('|')
            .map((cell) => renderInline(escapeHtml(cell.trim())));
        const headers = splitRow(line);
        i += 2;
        const rows = [];
        while (i < lines.length && lines[i].includes('|') && lines[i].trim() !== '') {
          rows.push(splitRow(lines[i]));
          i++;
        }
        const ths = headers.map((h) => `<th>${h}</th>`).join('');
        const trs = rows
          .map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`)
          .join('');
        html.push(`<table><thead><tr>${ths}</tr></thead><tbody>${trs}</tbody></table>`);
        continue;
      }

      if (/^\s*[-*]\s+\[([ xX])\]\s+/.test(line)) {
        const items = [];
        while (i < lines.length) {
          const cbMatch = lines[i].match(/^\s*[-*]\s+\[([ xX])\]\s+(.*)$/);
          if (!cbMatch) break;
          const checked = cbMatch[1].toLowerCase() === 'x';
          const textHtml = renderInline(escapeHtml(cbMatch[2]));
          items.push(
            `<li class="checklist-item${checked ? ' checked' : ''}">` +
              `<input type="checkbox" data-cb-index="${cbIndex}" ${checked ? 'checked' : ''} />` +
              `<span>${textHtml}</span>` +
            `</li>`
          );
          cbIndex++;
          i++;
        }
        html.push(`<ul class="checklist">${items.join('')}</ul>`);
        continue;
      }

      if (/^\s*[-*]\s+/.test(line)) {
        const items = [];
        while (i < lines.length) {
          if (/^\s*[-*]\s+\[([ xX])\]\s+/.test(lines[i])) break;
          const ulMatch = lines[i].match(/^\s*[-*]\s+(.*)$/);
          if (!ulMatch) break;
          items.push(`<li>${renderInline(escapeHtml(ulMatch[1]))}</li>`);
          i++;
        }
        html.push(`<ul>${items.join('')}</ul>`);
        continue;
      }

      if (/^\s*\d+\.\s+/.test(line)) {
        const items = [];
        while (i < lines.length) {
          const olMatch = lines[i].match(/^\s*\d+\.\s+(.*)$/);
          if (!olMatch) break;
          items.push(`<li>${renderInline(escapeHtml(olMatch[1]))}</li>`);
          i++;
        }
        html.push(`<ol>${items.join('')}</ol>`);
        continue;
      }

      const paraLines = [];
      while (
        i < lines.length &&
        lines[i].trim() !== '' &&
        !/^```/.test(lines[i]) &&
        !/^#{1,4}\s+/.test(lines[i]) &&
        !/^>\s?/.test(lines[i]) &&
        !/^(\*{3,}|-{3,}|_{3,})\s*$/.test(lines[i].trim()) &&
        !/^\s*[-*]\s+/.test(lines[i]) &&
        !/^\s*\d+\.\s+/.test(lines[i])
      ) {
        paraLines.push(renderInline(escapeHtml(lines[i])));
        i++;
      }
      html.push(`<p>${paraLines.join('<br />')}</p>`);
    }

    return html.join('\n');
  }

  function toggleCheckboxInMarkdown(markdown, targetIndex) {
    const lines = String(markdown || '').replace(/\r\n/g, '\n').split('\n');
    let inCodeFence = false;
    let cbIdx = 0;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (/^```/.test(line)) {
        inCodeFence = !inCodeFence;
        continue;
      }
      if (inCodeFence) continue;

      const match = line.match(/^(\s*[-*]\s+\[)([ xX])(\]\s+.*)$/);
      if (match) {
        if (cbIdx === targetIndex) {
          const nextMark = match[2].toLowerCase() === 'x' ? ' ' : 'x';
          lines[i] = `${match[1]}${nextMark}${match[3]}`;
          break;
        }
        cbIdx++;
      }
    }
    return lines.join('\n');
  }

  // Cloud API Helper (text/plain avoids CORS preflight on Google Apps Script)
  async function cloudApi(action, payload = {}, overrideUrl = null, overrideToken = null) {
    const url = overrideUrl || state.cloudUrl;
    const token = overrideToken || state.cloudToken;
    if (!url || !token) {
      throw new Error('Not connected to Google Sheets');
    }
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ token, action, ...payload }),
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const data = await res.json();
    if (!data.ok) {
      throw new Error(data.error || 'Request failed');
    }
    return data;
  }

  function sortTasksLocal(tasks) {
    return tasks.slice().sort((a, b) => {
      if (a.done !== b.done) return a.done ? 1 : -1;
      if (!a.done) {
        if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
        if (a.pinned) {
          return String(b.updated).localeCompare(String(a.updated));
        }
        return String(b.created).localeCompare(String(a.created));
      }
      const aKey = a.doneAt || a.updated;
      const bKey = b.doneAt || b.updated;
      return String(bKey).localeCompare(String(aKey));
    });
  }

  async function fetchTasks({ fromAuto = false } = {}) {
    if (!isConfigured()) {
      setSyncIndicator('disconnected', 'Not connected to Google Sheets');
      openConnectModal();
      return;
    }
    if (state.syncing) return;
    state.syncing = true;
    btnSync.classList.add('syncing');

    try {
      const data = await cloudApi('list');
      const remoteTasks = data.tasks || [];

      if (fromAuto && state.dirty && state.editingTaskId) {
        const currentLocal = state.tasks.find((t) => t.id === state.editingTaskId);
        const currentRemote = remoteTasks.find((t) => t.id === state.editingTaskId);
        if (
          currentLocal &&
          currentRemote &&
          currentRemote.updated !== currentLocal.updated
        ) {
          state.pendingExternalRefresh = true;
          conflictBanner.classList.remove('hidden');
          setSyncIndicator('ok', 'Connected to Google Sheets');
          return;
        }
        setSyncIndicator('ok', 'Connected to Google Sheets');
        return;
      }

      state.tasks = remoteTasks;
      if (state.selectedId && !state.tasks.some((t) => t.id === state.selectedId)) {
        state.selectedId = null;
        localStorage.removeItem(STORAGE_SELECTED);
      }
      setSyncIndicator('ok', 'Connected to Google Sheets');
      renderAll();
    } catch (err) {
      console.error('Sync failed:', err);
      setSyncIndicator('error', `Sync error: ${err.message}`);
    } finally {
      state.syncing = false;
      btnSync.classList.remove('syncing');
    }
  }

  async function patchTask(id, updates) {
    const idx = state.tasks.findIndex((t) => t.id === id);
    const snapshot = idx !== -1 ? { ...state.tasks[idx] } : null;

    // Optimistic update for snappy cloud feel
    if (idx !== -1) {
      const next = { ...state.tasks[idx], ...updates };
      if (typeof updates.body === 'string') {
        next.hasPlan = updates.body.trim().length > 0;
      }
      state.tasks[idx] = next;
      state.tasks = sortTasksLocal(state.tasks);
      renderAll();
    }

    saveStatus.textContent = 'Saving...';
    try {
      const data = await cloudApi('update', { id, ...updates });
      const newIdx = state.tasks.findIndex((t) => t.id === id);
      if (newIdx !== -1) {
        state.tasks[newIdx] = data.task;
      }
      state.tasks = sortTasksLocal(state.tasks);
      state.dirty = false;
      state.pendingExternalRefresh = false;
      conflictBanner.classList.add('hidden');
      saveStatus.textContent = 'Saved';
      setSyncIndicator('ok', 'Connected to Google Sheets');
      setTimeout(() => {
        if (!state.dirty && saveStatus.textContent === 'Saved') {
          saveStatus.textContent = '';
        }
      }, 1500);
      renderAll();
    } catch (err) {
      if (snapshot) {
        const curIdx = state.tasks.findIndex((t) => t.id === id);
        if (curIdx !== -1) state.tasks[curIdx] = snapshot;
        state.tasks = sortTasksLocal(state.tasks);
        renderAll();
      }
      saveStatus.textContent = 'Save failed';
      setSyncIndicator('error', `Save failed: ${err.message}`);
      throw err;
    }
  }

  function renderTaskRow(task, matchInPlanOnly) {
    const li = document.createElement('li');
    li.className = 'task-row';
    if (task.id === state.selectedId) li.classList.add('selected');
    if (task.done) li.classList.add('done-row');

    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.className = 'task-check';
    checkbox.checked = task.done;
    checkbox.title = task.done ? 'Reopen task' : 'Mark done';
    checkbox.addEventListener('click', (e) => {
      e.stopPropagation();
      patchTask(task.id, { done: !task.done });
    });

    const main = document.createElement('div');
    main.className = 'task-row-main';

    const titleLine = document.createElement('div');
    titleLine.className = 'task-row-title-line';

    const titleSpan = document.createElement('span');
    titleSpan.className = 'task-row-title';
    titleSpan.textContent = task.title;
    titleLine.appendChild(titleSpan);

    main.appendChild(titleLine);

    if (task.comment) {
      const commentDiv = document.createElement('div');
      commentDiv.className = 'task-row-comment';
      commentDiv.textContent = task.comment;
      main.appendChild(commentDiv);
    }

    const badges = document.createElement('div');
    badges.className = 'task-row-badges';

    if (matchInPlanOnly) {
      const matchBadge = document.createElement('span');
      matchBadge.className = 'badge-match';
      matchBadge.textContent = 'in plan';
      badges.appendChild(matchBadge);
    }
    if (task.parentId) {
      const parent = state.tasks.find((p) => p.id === task.parentId);
      const fuBadge = document.createElement('span');
      fuBadge.className = 'badge-followup';
      fuBadge.title = parent ? `Follow-up from: ${parent.title}` : 'Linked follow-up task';
      fuBadge.textContent = '↳';
      badges.appendChild(fuBadge);
    }
    if (task.pinned && !task.done) {
      const pinBadge = document.createElement('span');
      pinBadge.className = 'badge-pin';
      pinBadge.textContent = 'Pinned';
      badges.appendChild(pinBadge);
    }
    if (task.hasPlan) {
      const planBadge = document.createElement('span');
      planBadge.className = 'badge-plan';
      planBadge.title = 'Has execution plan';
      planBadge.textContent = '≡';
      badges.appendChild(planBadge);
    }

    li.appendChild(checkbox);
    li.appendChild(main);
    if (badges.childElementCount > 0) {
      li.appendChild(badges);
    }

    li.addEventListener('click', () => {
      selectTask(task.id);
    });

    return li;
  }

  function renderSidebar() {
    const q = state.searchQuery.trim().toLowerCase();
    searchClear.classList.toggle('hidden', !state.searchQuery);

    const matchesTask = (t) => {
      if (!q) return { matched: true, inPlanOnly: false };
      const inMeta =
        t.title.toLowerCase().includes(q) ||
        (t.comment && t.comment.toLowerCase().includes(q));
      const inBody = (t.body || '').toLowerCase().includes(q);
      return { matched: inMeta || inBody, inPlanOnly: !inMeta && inBody };
    };

    const activeItems = [];
    const doneItems = [];

    for (const t of state.tasks) {
      const res = matchesTask(t);
      if (!res.matched) continue;
      if (t.done) {
        doneItems.push({ task: t, inPlanOnly: res.inPlanOnly });
      } else {
        activeItems.push({ task: t, inPlanOnly: res.inPlanOnly });
      }
    }

    activeListEl.innerHTML = '';
    let sawPinned = false;
    let addedDivider = false;

    for (const item of activeItems) {
      if (item.task.pinned) {
        sawPinned = true;
      } else if (sawPinned && !addedDivider) {
        const div = document.createElement('li');
        div.className = 'list-divider';
        div.setAttribute('role', 'separator');
        activeListEl.appendChild(div);
        addedDivider = true;
      }
      activeListEl.appendChild(renderTaskRow(item.task, item.inPlanOnly));
    }

    activeEmptyEl.classList.toggle('hidden', activeItems.length > 0);
    if (!isConfigured()) {
      activeEmptyEl.textContent = 'Click ⚙ above to connect Google Sheets.';
    } else {
      activeEmptyEl.textContent = q
        ? 'No active tasks match your search.'
        : 'Nothing queued. Capture something above.';
    }

    const totalDone = state.tasks.filter((t) => t.done).length;
    if (totalDone === 0 && doneItems.length === 0) {
      doneSectionEl.classList.add('hidden');
    } else {
      doneSectionEl.classList.remove('hidden');
      const showDone = q ? doneItems.length > 0 : state.doneExpanded;
      doneLabelEl.textContent = q
        ? `Done (${doneItems.length} matching)`
        : `Done (${totalDone})`;
      doneCaretEl.textContent = showDone ? '▾' : '▸';
      doneToggleBtn.setAttribute('aria-expanded', String(showDone));
      doneListEl.classList.toggle('hidden', !showDone);
      doneListEl.innerHTML = '';
      for (const item of doneItems) {
        doneListEl.appendChild(renderTaskRow(item.task, item.inPlanOnly));
      }
    }
  }

  function renderHome() {
    homeDateEl.textContent = new Date().toLocaleDateString(undefined, {
      weekday: 'long',
      month: 'long',
      day: 'numeric',
    });

    const active = state.tasks.filter((t) => !t.done);
    const pinned = active.filter((t) => t.pinned);
    const done = state.tasks.filter((t) => t.done);

    homeStatsEl.innerHTML = '';
    const stats = [
      { count: active.length, label: 'active' },
      { count: pinned.length, label: 'pinned' },
      { count: done.length, label: 'done' },
    ];
    for (const s of stats) {
      const pill = document.createElement('div');
      pill.className = 'home-stat';
      const num = document.createElement('span');
      num.className = 'home-stat-count';
      num.textContent = String(s.count);
      const lbl = document.createElement('span');
      lbl.className = 'home-stat-label';
      lbl.textContent = s.label;
      pill.appendChild(num);
      pill.appendChild(lbl);
      homeStatsEl.appendChild(pill);
    }

    if (pinned.length === 0) {
      homePinnedEl.classList.add('hidden');
      homePinnedListEl.innerHTML = '';
    } else {
      homePinnedEl.classList.remove('hidden');
      homePinnedListEl.innerHTML = '';
      for (const t of pinned) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'home-pinned-item';
        const titleEl = document.createElement('span');
        titleEl.className = 'home-pinned-item-title';
        titleEl.textContent = t.title;
        btn.appendChild(titleEl);
        if (t.comment) {
          const commentEl = document.createElement('span');
          commentEl.className = 'home-pinned-item-comment';
          commentEl.textContent = t.comment;
          btn.appendChild(commentEl);
        }
        btn.addEventListener('click', () => {
          selectTask(t.id);
        });
        homePinnedListEl.appendChild(btn);
      }
    }
  }

  function renderWorkspace() {
    const task = getSelectedTask();
    appShell.classList.toggle('has-selection', Boolean(task));

    if (!task) {
      workspaceEmpty.classList.remove('hidden');
      workspaceContent.classList.add('hidden');
      renderHome();
      return;
    }

    workspaceEmpty.classList.add('hidden');
    workspaceContent.classList.remove('hidden');
    deleteConfirm.classList.add('hidden');
    btnDelete.classList.remove('hidden');

    const relTime = formatRelativeTime(task.updated);
    fileBadge.textContent = relTime ? `id:${task.id} · ${relTime}` : `id:${task.id}`;

    if (document.activeElement !== detailTitle) {
      detailTitle.value = task.title;
    }
    if (document.activeElement !== detailComment) {
      detailComment.value = task.comment || '';
    }

    btnPin.textContent = task.pinned ? 'Pinned' : 'Pin';
    btnPin.classList.toggle('active', task.pinned);
    btnDone.textContent = task.done ? 'Reopen' : 'Done';
    btnMode.textContent = state.editMode ? 'Preview' : 'Edit';

    const parentTask = task.parentId
      ? state.tasks.find((t) => t.id === task.parentId) || null
      : null;
    const childTasks = state.tasks.filter((t) => t.parentId === task.id);

    btnFollowup.classList.toggle('action-btn-primary', task.done && childTasks.length === 0);

    taskChainEl.innerHTML = '';
    if (!parentTask && childTasks.length === 0) {
      taskChainEl.classList.add('hidden');
    } else {
      taskChainEl.classList.remove('hidden');
      if (parentTask) {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = `chain-chip${parentTask.done ? ' is-done' : ''}`;
        chip.title = 'Open previous task';
        chip.textContent = `← From: ${parentTask.done ? '✓ ' : ''}${parentTask.title}`;
        chip.addEventListener('click', () => {
          selectTask(parentTask.id);
        });
        taskChainEl.appendChild(chip);
      }
      for (const child of childTasks) {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = `chain-chip${child.done ? ' is-done' : ''}`;
        chip.title = 'Open follow-up task';
        chip.textContent = `→ Follow-up: ${child.done ? '✓ ' : ''}${child.title}`;
        chip.addEventListener('click', () => {
          selectTask(child.id);
        });
        taskChainEl.appendChild(chip);
      }
    }

    if (state.editMode) {
      planPreview.classList.add('hidden');
      planEditor.classList.remove('hidden');
      if (!state.dirty && document.activeElement !== planEditor) {
        planEditor.value = task.body || '';
      }
    } else {
      planEditor.classList.add('hidden');
      planPreview.classList.remove('hidden');
      if (task.body && task.body.trim()) {
        planPreview.innerHTML = renderMarkdown(task.body);
      } else {
        planPreview.innerHTML =
          '<div class="plan-empty-hint" id="plan-empty-hint">' +
          'No execution plan yet. Click here (or press Edit) to write notes, or discuss this task in any Antigravity chat and ask Antigravity to save the plan here.' +
          '</div>';
      }
    }
  }

  function renderAll() {
    renderSidebar();
    renderWorkspace();
  }

  async function flushPendingSave() {
    if (state.saveTimer) {
      clearTimeout(state.saveTimer);
      state.saveTimer = null;
    }
    if (!state.editMode || !state.dirty || state.saving) return;
    const task = state.tasks.find((t) => t.id === state.editingTaskId);
    if (!task) return;
    state.saving = true;
    state.dirty = false;
    try {
      await patchTask(task.id, { body: planEditor.value });
    } catch (err) {
      state.dirty = true;
      throw err;
    } finally {
      state.saving = false;
    }
  }

  function closeFollowupComposer() {
    followupForm.classList.add('hidden');
    followupTitleInput.value = '';
    followupCommentInput.value = '';
    followupPinCheckbox.checked = false;
    followupCompleteParentCheckbox.checked = false;
  }

  function openFollowupComposer() {
    const task = getSelectedTask();
    if (!task) return;
    if (!followupForm.classList.contains('hidden')) {
      closeFollowupComposer();
      return;
    }
    followupPinCheckbox.checked = Boolean(task.pinned);
    followupCompleteParentCheckbox.checked = false;
    followupCompleteParentWrap.classList.toggle('hidden', task.done);
    followupForm.classList.remove('hidden');
    followupTitleInput.focus();
  }

  async function closeTask() {
    await flushPendingSave();
    closeFollowupComposer();
    state.selectedId = null;
    state.editMode = false;
    state.editingTaskId = null;
    state.dirty = false;
    state.pendingExternalRefresh = false;
    planEditor.value = '';
    conflictBanner.classList.add('hidden');
    saveStatus.textContent = '';
    localStorage.removeItem(STORAGE_SELECTED);
    renderAll();
  }

  async function selectTask(id) {
    if (state.selectedId === id) {
      await closeTask();
      return;
    }
    await flushPendingSave();
    closeFollowupComposer();
    state.selectedId = id;
    state.editMode = false;
    state.editingTaskId = null;
    state.dirty = false;
    state.pendingExternalRefresh = false;
    planEditor.value = '';
    conflictBanner.classList.add('hidden');
    saveStatus.textContent = '';
    localStorage.setItem(STORAGE_SELECTED, id);
    renderAll();
  }

  // Connect Modal Logic
  function openConnectModal() {
    cfgUrlInput.value = state.cloudUrl;
    cfgTokenInput.value = state.cloudToken;
    connectError.classList.add('hidden');
    btnDisconnect.classList.toggle('hidden', !isConfigured());
    connectModal.classList.remove('hidden');
    if (!state.cloudUrl) cfgUrlInput.focus();
    else cfgTokenInput.focus();
  }

  function closeConnectModal() {
    connectModal.classList.add('hidden');
  }

  btnSettings.addEventListener('click', openConnectModal);
  btnConnectClose.addEventListener('click', closeConnectModal);
  connectModal.addEventListener('click', (e) => {
    if (e.target === connectModal && isConfigured()) closeConnectModal();
  });

  connectForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const url = cfgUrlInput.value.trim();
    const token = cfgTokenInput.value.trim();
    if (!url || !token) return;

    connectError.classList.add('hidden');
    btnConnectSave.textContent = 'Connecting...';
    btnConnectSave.disabled = true;

    try {
      await cloudApi('health', {}, url, token);
      state.cloudUrl = url;
      state.cloudToken = token;
      localStorage.setItem(STORAGE_URL, url);
      localStorage.setItem(STORAGE_TOKEN, token);
      closeConnectModal();
      await fetchTasks();
    } catch (err) {
      connectError.textContent = `Connection failed: ${err.message}`;
      connectError.classList.remove('hidden');
    } finally {
      btnConnectSave.textContent = 'Connect';
      btnConnectSave.disabled = false;
    }
  });

  btnDisconnect.addEventListener('click', () => {
    state.cloudUrl = '';
    state.cloudToken = '';
    state.tasks = [];
    state.selectedId = null;
    localStorage.removeItem(STORAGE_URL);
    localStorage.removeItem(STORAGE_TOKEN);
    localStorage.removeItem(STORAGE_SELECTED);
    setSyncIndicator('disconnected', 'Disconnected');
    renderAll();
    openConnectModal();
  });

  btnCopySetupLink.addEventListener('click', async () => {
    const url = cfgUrlInput.value.trim();
    const token = cfgTokenInput.value.trim();
    if (!url || !token) {
      connectError.textContent = 'Enter both URL and passcode first.';
      connectError.classList.remove('hidden');
      return;
    }
    const json = JSON.stringify({ url, token });
    const bytes = new TextEncoder().encode(json);
    let bin = '';
    for (const b of bytes) bin += String.fromCharCode(b);
    const b64url = btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    const base = window.location.origin + window.location.pathname;
    const setupUrl = `${base}#setup=${b64url}`;
    try {
      await navigator.clipboard.writeText(setupUrl);
      const orig = btnCopySetupLink.textContent;
      btnCopySetupLink.textContent = 'Copied!';
      setTimeout(() => {
        btnCopySetupLink.textContent = orig;
      }, 1400);
    } catch {
      connectError.textContent = 'Could not copy automatically.';
      connectError.classList.remove('hidden');
    }
  });

  btnSync.addEventListener('click', () => {
    fetchTasks();
  });

  // Quick Add UX
  newTitleInput.addEventListener('focus', () => {
    quickAddForm.classList.add('expanded');
  });

  quickAddForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const title = newTitleInput.value.trim();
    const comment = newCommentInput.value.trim();
    if (!title) return;

    saveStatus.textContent = 'Adding...';
    const data = await cloudApi('create', { title, comment });

    newTitleInput.value = '';
    newCommentInput.value = '';
    quickAddForm.classList.remove('expanded');
    newTitleInput.blur();

    state.tasks = sortTasksLocal([data.task, ...state.tasks]);
    state.selectedId = data.task.id;
    state.editMode = false;
    state.editingTaskId = null;
    state.dirty = false;
    saveStatus.textContent = '';
    localStorage.setItem(STORAGE_SELECTED, data.task.id);
    renderAll();
  });

  newTitleInput.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      newTitleInput.value = '';
      newCommentInput.value = '';
      quickAddForm.classList.remove('expanded');
      newTitleInput.blur();
    }
  });

  // Search
  searchInput.addEventListener('input', () => {
    state.searchQuery = searchInput.value;
    renderSidebar();
  });

  searchClear.addEventListener('click', () => {
    state.searchQuery = '';
    searchInput.value = '';
    renderSidebar();
    searchInput.focus();
  });

  doneToggleBtn.addEventListener('click', () => {
    state.doneExpanded = !state.doneExpanded;
    renderSidebar();
  });

  btnHome.addEventListener('click', closeTask);
  btnClose.addEventListener('click', closeTask);
  mobileBackBtn.addEventListener('click', closeTask);

  // Workspace Actions
  btnPin.addEventListener('click', () => {
    const task = getSelectedTask();
    if (!task) return;
    patchTask(task.id, { pinned: !task.pinned });
  });

  btnDone.addEventListener('click', () => {
    const task = getSelectedTask();
    if (!task) return;
    patchTask(task.id, { done: !task.done });
  });

  btnFollowup.addEventListener('click', openFollowupComposer);
  btnFollowupCancel.addEventListener('click', closeFollowupComposer);

  [followupTitleInput, followupCommentInput].forEach((inputEl) => {
    inputEl.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeFollowupComposer();
      }
    });
  });

  followupForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const title = followupTitleInput.value.trim();
    const comment = followupCommentInput.value.trim();
    if (!title) {
      followupTitleInput.focus();
      return;
    }
    const parentTask = getSelectedTask();
    if (!parentTask) return;

    const pinned = followupPinCheckbox.checked;
    const markParentDone = !parentTask.done && followupCompleteParentCheckbox.checked;

    const data = await cloudApi('create', {
      title,
      comment,
      pinned,
      parentId: parentTask.id,
    });

    if (markParentDone) {
      await cloudApi('update', { id: parentTask.id, done: true });
    }

    closeFollowupComposer();
    state.selectedId = data.task.id;
    state.editMode = false;
    state.editingTaskId = null;
    state.dirty = false;
    planEditor.value = '';
    localStorage.setItem(STORAGE_SELECTED, data.task.id);
    await fetchTasks();
  });

  async function toggleEditMode() {
    const task = getSelectedTask();
    if (!task) return;
    if (state.editMode) {
      await flushPendingSave();
      state.editMode = false;
      state.editingTaskId = null;
      planEditor.value = '';
      renderWorkspace();
    } else {
      state.editMode = true;
      state.editingTaskId = task.id;
      state.dirty = false;
      planEditor.value = task.body || '';
      renderWorkspace();
      planEditor.focus();
    }
  }

  btnMode.addEventListener('click', toggleEditMode);

  planPreview.addEventListener('click', (e) => {
    if (e.target.closest('#plan-empty-hint')) {
      toggleEditMode();
      return;
    }
    const cb = e.target.closest('input[type="checkbox"][data-cb-index]');
    if (!cb) return;
    const task = getSelectedTask();
    if (!task) return;

    const idx = Number(cb.getAttribute('data-cb-index'));
    const nextBody = toggleCheckboxInMarkdown(task.body || '', idx);
    patchTask(task.id, { body: nextBody });
  });

  btnCopy.addEventListener('click', async () => {
    const task = getSelectedTask();
    if (!task) return;
    const text = `# ${task.title}\n${task.comment ? `> ${task.comment}\n` : ''}\n${task.body || ''}`.trim();
    try {
      await navigator.clipboard.writeText(text);
      const orig = btnCopy.textContent;
      btnCopy.textContent = 'Copied';
      setTimeout(() => {
        btnCopy.textContent = orig;
      }, 1200);
    } catch {
      // Fallback ignored
    }
  });

  btnDelete.addEventListener('click', () => {
    btnDelete.classList.add('hidden');
    deleteConfirm.classList.remove('hidden');
  });

  btnDeleteNo.addEventListener('click', () => {
    deleteConfirm.classList.add('hidden');
    btnDelete.classList.remove('hidden');
  });

  btnDeleteYes.addEventListener('click', async () => {
    const task = getSelectedTask();
    if (!task) return;
    if (state.saveTimer) {
      clearTimeout(state.saveTimer);
      state.saveTimer = null;
    }
    state.dirty = false;
    state.editingTaskId = null;
    const deletedId = task.id;
    state.tasks = state.tasks.filter((t) => t.id !== deletedId);
    state.selectedId = null;
    localStorage.removeItem(STORAGE_SELECTED);
    renderAll();

    await cloudApi('delete', { id: deletedId });
    await fetchTasks();
  });

  function commitMetaEdits() {
    const task = getSelectedTask();
    if (!task) return;
    const nextTitle = detailTitle.value.trim();
    const nextComment = detailComment.value.trim();
    const updates = {};
    if (nextTitle && nextTitle !== task.title) updates.title = nextTitle;
    if (nextComment !== (task.comment || '')) updates.comment = nextComment;
    if (Object.keys(updates).length > 0) {
      patchTask(task.id, updates);
    } else {
      detailTitle.value = task.title;
    }
  }

  detailTitle.addEventListener('blur', commitMetaEdits);
  detailTitle.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      detailTitle.blur();
    } else if (e.key === 'Escape') {
      const task = getSelectedTask();
      if (task) detailTitle.value = task.title;
      detailTitle.blur();
    }
  });

  detailComment.addEventListener('blur', commitMetaEdits);
  detailComment.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      detailComment.blur();
    } else if (e.key === 'Escape') {
      const task = getSelectedTask();
      if (task) detailComment.value = task.comment || '';
      detailComment.blur();
    }
  });

  planEditor.addEventListener('input', () => {
    state.dirty = true;
    saveStatus.textContent = 'Unsaved...';
    if (state.saveTimer) clearTimeout(state.saveTimer);
    state.saveTimer = setTimeout(() => {
      flushPendingSave();
    }, 900);
  });

  planEditor.addEventListener('blur', () => {
    if (state.dirty) flushPendingSave();
  });

  btnConflictLoad.addEventListener('click', () => {
    if (state.saveTimer) {
      clearTimeout(state.saveTimer);
      state.saveTimer = null;
    }
    state.dirty = false;
    state.pendingExternalRefresh = false;
    conflictBanner.classList.add('hidden');
    fetchTasks();
  });

  btnConflictKeep.addEventListener('click', () => {
    conflictBanner.classList.add('hidden');
    flushPendingSave();
  });

  document.addEventListener('keydown', (e) => {
    const activeTag = document.activeElement ? document.activeElement.tagName : '';
    const isTyping = activeTag === 'INPUT' || activeTag === 'TEXTAREA';

    if ((e.ctrlKey || e.metaKey) && (e.key === '\\' || e.code === 'Backslash')) {
      e.preventDefault();
      toggleSidebar();
      return;
    }

    if (!isTyping && !e.ctrlKey && !e.metaKey && !e.altKey && (e.key === '\\' || e.code === 'Backslash')) {
      e.preventDefault();
      toggleSidebar();
      return;
    }

    if (e.key === '/' && !isTyping && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      if (state.sidebarHidden) {
        state.sidebarHidden = false;
        localStorage.setItem(STORAGE_SIDEBAR, 'false');
        applySidebarState();
      }
      searchInput.focus();
      searchInput.select();
      return;
    }

    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'e') {
      if (getSelectedTask()) {
        e.preventDefault();
        toggleEditMode();
      }
      return;
    }

    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      if (state.editMode) {
        e.preventDefault();
        flushPendingSave();
      }
      return;
    }

    if (e.key === 'Escape') {
      if (!connectModal.classList.contains('hidden') && isConfigured()) {
        closeConnectModal();
      } else if (document.activeElement === searchInput && state.searchQuery) {
        state.searchQuery = '';
        searchInput.value = '';
        renderSidebar();
      } else if (state.editMode && document.activeElement !== detailTitle && document.activeElement !== detailComment) {
        toggleEditMode();
      } else if (!isTyping && state.selectedId) {
        closeTask();
      }
    }
  });

  // Tab-focus + periodic background refresh
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && isConfigured() && !state.dirty) {
      fetchTasks({ fromAuto: true });
    }
  });

  setInterval(() => {
    if (document.visibilityState === 'visible' && isConfigured() && !state.dirty) {
      fetchTasks({ fromAuto: true });
    }
  }, 30000);

  // Boot
  renderAll();
  fetchTasks();
})();
