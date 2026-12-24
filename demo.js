/* Sample tasks for "?demo". Held in memory only, and gone when the page closes. */
(function () {
  'use strict';
  const T = window.PlannerText;
  const { localIso, newId } = window.PlannerStore;
  const ago = (days) => localIso(Date.now() - days * 864e5);
  const inDays = (n) => new Date(Date.now() + n * 864e5).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  const rows = [];
  const add = (id, title, comment, body, extra) => rows.push({
    id, title, comment, body, pinned: false, done: false, parentId: '', doneAt: '', created: ago(5), updated: ago(1), ...extra,
  });

  add('demo0001', 'Repot the fern', 'Check the soil first', [
    'Roots are showing through the drainage holes, so it needs **one size up** and no bigger.', '',
    '## Get ready', '- [x] Buy a pot about 3 cm wider', '- [x] Buy potting mix',
    '- [ ] Water lightly the day before', '',
    '## Repot', '- [ ] Ease the root ball out in one piece', '  - Pale and firm roots: leave them alone',
    '  - Dark and soft roots: trim them off', '- [ ] Fill around the sides without pressing down',
    '- [ ] Water once and keep out of direct sun for a week', '',
    '## Afterwards', '| When | What to check |', '| --- | --- |', '| Day 3 | Top of the soil still damp |', '| Week 2 | New growth |',
  ].join('\n'), { pinned: true, updated: ago(0.1) });
  add('demo0009', 'Move the notes into one folder', '', [
    'Copy everything first, then tidy up.', '', '- [x] Find where the old notes are', '- [ ] Run the copy', '  ```',
    '  robocopy old-notes notes /E', '  - [ ] this is code, not a step', '  ```', '- [ ] Open three notes to check they survived',
  ].join('\n'), { pinned: true, created: ago(6) });
  add('demo0002', 'Plan a picnic ♥', inDays(9), '- [x] Pick a spot\n- [ ] Make a playlist\n- [ ] Borrow the big blanket', { pinned: true, created: ago(5.5), parentId: 'demo0007' });
  add('demo0003', 'Meet a friend at the station', inDays(3), '', { created: ago(2) });
  add('demo0004', 'Learn a new piece on the piano', '', '', { created: ago(6) });
  add('demo0005', 'Compare language courses', 'Evenings only', 'Three to look at. Ask each about a trial lesson.\n\n1. The one near work\n2. The online one\n3. The one with small groups', { created: ago(7) });
  add('demo0006', 'Do some reading', '', '', { created: ago(9) });
  add('demo0007', 'Agree on a free weekend ♥', '', '', { done: true, doneAt: ago(2), created: ago(12) });
  add('demo0008', 'Renew the library card', '', '', { done: true, doneAt: ago(4), created: ago(14) });

  const versions = { demo0001: [{ at: ago(1), body: '- [ ] Buy a pot\n- [ ] Repot the fern' }] };
  const find = (id) => rows.find((t) => t.id === id);
  const finish = (t) => ({ ok: true, task: { ...t, hasPlan: Boolean(t.body.trim()) } });

  window.PLANNER_DEMO = {
    async api(action, p) {
      await new Promise((r) => { setTimeout(r, 180); });
      const t = find(p.id);
      if (action === 'setHeartWords') return { ok: true };
      if (action === 'list') return { ok: true, version: 2, tasks: rows.map((r) => ({ ...r })) };
      if (action === 'create' || action === 'restore') {
        if (t) return finish(t);
        if (action === 'restore') return { ok: false, error: 'Task not in trash' };
        const { token, ...fields } = p;
        rows.push({ ...fields, id: p.id || newId() });
        return finish(rows[rows.length - 1]);
      }
      if (action === 'history') return { ok: true, versions: versions[p.id] || [] };
      if (action === 'saveVersion') return { ok: true };
      if (!t) return { ok: false, error: 'Task not found' };
      if (action === 'delete') { rows.splice(rows.indexOf(t), 1); return { ok: true }; }
      if (action === 'check') {
        const step = T.steps(t.body).find((s) => s.text === p.text);
        if (step) t.body = T.setStep(t.body, step.index, p.checked);
      } else {
        if (p.forceHistory) (versions[t.id] = versions[t.id] || []).unshift({ at: localIso(Date.now()), body: t.body });
        ['title', 'comment', 'pinned', 'done', 'parentId', 'body'].forEach((k) => { if (k in p) t[k] = p[k]; });
        t.doneAt = t.done ? t.doneAt || localIso(Date.now()) : '';
      }
      t.updated = localIso(Date.now());
      return finish(t);
    },
  };
})();
