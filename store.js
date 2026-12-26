/* Tasks on this device: a saved copy of the sheet plus an outbox of changes not sent yet.
   The screen always shows copy + outbox, so nothing waits for Google and nothing is lost offline. */
(function (root) {
  'use strict';

  const T = root.PlannerText;
  const KEY = 'planner.v2.store';
  const RETRY_MS = [2000, 5000, 15000, 30000, 60000];
  // Refusals that clear by themselves, such as two saves arriving at once
  const PASSING = /lock|timed? ?out|timeout|try again|too many|rate|temporar|unavailable|service|server error|internal/i;

  function newId() {
    const b = new Uint8Array(4);
    crypto.getRandomValues(b);
    return Array.from(b, (n) => n.toString(16).padStart(2, '0')).join('');
  }

  // By when a task was added, so ticking a step never shuffles the list
  function sortTasks(tasks) {
    return tasks.sort((a, b) => {
      if (a.done !== b.done) return a.done ? 1 : -1;
      if (a.done) return String(b.doneAt || b.updated).localeCompare(String(a.doneAt || a.updated));
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      return String(b.created).localeCompare(String(a.created));
    });
  }

  // Same shape as the sheet's timestamps, so text sorting keeps working
  function localIso(ms) {
    const d = new Date(ms);
    const off = -d.getTimezoneOffset();
    const p = (n) => String(Math.floor(Math.abs(n))).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:` +
      `${p(d.getSeconds())}${off < 0 ? '-' : '+'}${p(off / 60)}:${p(off % 60)}`;
  }

  function applyOp(tasks, op) {
    const at = tasks.findIndex((t) => t.id === op.id);
    if (op.type === 'create' || op.type === 'restore') {
      if (at === -1) tasks.push({ ...op.task });
      return;
    }
    if (at === -1) return;
    if (op.type === 'delete') { tasks.splice(at, 1); return; }
    const t = { ...tasks[at] };
    tasks[at] = t;
    if (op.type === 'check') {
      const same = T.steps(t.body).filter((s) => s.text === op.text)
        .sort((a, b) => Math.abs(a.index - op.index) - Math.abs(b.index - op.index));
      if (same.length) t.body = T.setStep(t.body, same[0].index, op.checked);
    } else {
      const f = op.fields;
      if ('done' in f && f.done !== t.done) t.doneAt = f.done ? localIso(op.at) : '';
      Object.assign(t, f);
    }
    t.updated = localIso(op.at);
  }

  class Store {
    /** send(action, payload) resolves with the reply, or rejects when the network fails. */
    constructor({ storage, send, onChange, onNotice }) {
      Object.assign(this, { storage, send, onChange, onNotice });
      this.reset();
      try {
        const saved = JSON.parse(storage.getItem(KEY) || 'null');
        if (saved) {
          Object.assign(this, {
            tasks: saved.tasks || [], outbox: saved.outbox || [],
            conflicts: saved.conflicts || {}, rev: saved.rev || '', modern: Boolean(saved.modern),
          });
          this.loaded = true;
        }
      } catch { /* an unreadable copy is replaced by the next sync */ }
    }

    reset() {
      Object.assign(this, {
        tasks: [], outbox: [], conflicts: {}, rev: '', modern: false, loaded: false,
        status: 'idle', error: '', epoch: (this.epoch || 0) + 1, refreshing: false, sending: null, fails: 0, renamed: {},
      });
      clearTimeout(this.timer);
    }

    save() {
      const { tasks, outbox, conflicts, rev, modern } = this;
      try {
        this.storage.setItem(KEY, JSON.stringify({ tasks, outbox, conflicts, rev, modern }));
      } catch { /* storage full or blocked: still works while the page is open */ }
    }

    changed() {
      this.view = null;
      this.save();
      this.onChange();
    }

    all() {
      if (!this.view) {
        const list = this.tasks.slice();
        this.outbox.forEach((op) => applyOp(list, op));
        this.view = sortTasks(list);
      }
      return this.view;
    }

    /** The older backend swaps in its own ids, so a button drawn before that still finds its task. */
    real(id) { return this.renamed[id] || id; }
    get(id) { return this.all().find((t) => t.id === this.real(id)) || null; }
    /** The version of the plan an edit starts from, to notice changes made elsewhere meanwhile. */
    base(id) {
      const t = this.tasks.find((x) => x.id === this.real(id));
      return t ? { rev: t.bodyRev || '', body: T.rstrip(t.body) } : null;
    }
    get waiting() { return this.outbox.filter((op) => !op.holdUntil && !op.stuck).length; }
    get stuck() { return this.outbox.filter((op) => op.stuck); }

    /* ----- changes ----- */

    push(op) {
      op.at = op.at || Date.now();
      op.id = this.real(op.id);
      const last = this.outbox.filter((o) => o.id === op.id).pop();
      if (op.type === 'update' && last && last !== this.sending && last.type === 'update') {
        Object.assign(last.fields, op.fields);
        if (op.base && !last.base) last.base = op.base;
        delete last.stuck;
        delete last.refused;
        last.keep = last.keep || op.keep;
        last.at = op.at;
      } else {
        this.outbox.push(op);
      }
      this.changed();
      this.pump();
    }

    create(fields, at) {
      const time = at || Date.now();
      const stamp = localIso(time);
      const task = {
        id: newId(), title: '', comment: '', pinned: false, done: false, parentId: '', body: '',
        doneAt: '', ...fields, created: stamp, updated: stamp,
      };
      this.push({ type: 'create', id: task.id, task, at: time });
      return task;
    }

    update(id, fields, { base = null, keep = false } = {}) {
      this.push({ type: 'update', id, fields: { ...fields }, base, keep });
    }

    check(id, step, checked) {
      this.push({ type: 'check', id, index: step.index, text: step.text, checked });
    }

    /** Held back briefly so Undo can simply drop it. */
    remove(id, holdMs) {
      this.push({ type: 'delete', id, holdUntil: Date.now() + holdMs });
    }

    undoRemove(task) {
      const at = this.outbox.findIndex((op) => op.type === 'delete' && op.id === task.id && op !== this.sending);
      if (at !== -1) {
        this.outbox.splice(at, 1);
        this.changed();
      } else {
        this.push({ type: 'restore', id: task.id, task });
      }
    }

    /* ----- changes the sheet refused: kept, shown, never dropped ----- */

    retryStuck() {
      this.outbox.forEach((op) => { delete op.stuck; delete op.refused; });
      this.changed();
      this.pump();
    }

    discard(op) {
      this.outbox = this.outbox.filter((o) => o !== op && !(op.type === 'create' && o.id === op.id));
      this.changed();
      this.setStatus('ok');
      this.pump();
    }

    releaseHeld() {
      this.outbox.forEach((op) => { delete op.holdUntil; });
      return this.pump();
    }

    /* ----- sending ----- */

    async pump() {
      if (this.sending) return;
      clearTimeout(this.timer);
      const now = Date.now();
      // A refused change holds back later ones to the same task, and nothing else
      const op = this.outbox.find((o, i) => !(o.holdUntil > now) && !o.stuck &&
        !this.outbox.slice(0, i).some((b) => b.id === o.id && b.stuck));
      if (!op) {
        const held = this.outbox.filter((o) => o.holdUntil > now);
        if (held.length) {
          const wait = Math.min(...held.map((o) => o.holdUntil)) - now;
          this.timer = setTimeout(() => this.pump(), Math.max(wait, 50));
        }
        return;
      }
      delete op.holdUntil;
      this.sending = op;
      this.setStatus('saving');
      const epoch = this.epoch;
      let retry = false;
      try {
        const reply = await this.transmit(op);
        if (epoch !== this.epoch && this.outbox.indexOf(op) === -1) return; // signed out meanwhile
        if (!reply.ok && PASSING.test(reply.error || '') && (op.refused = (op.refused || 0) + 1) < 5) {
          retry = true;
          this.setStatus('saving');
        } else {
          this.fails = 0;
          this.settle(op, reply);
        }
      } catch (err) {
        retry = true;
        op.tried = true;
        this.setStatus('offline', err.message);
      } finally {
        if (this.sending === op) this.sending = null;
      }
      if (retry) {
        this.timer = setTimeout(() => this.pump(), RETRY_MS[Math.min(this.fails++, RETRY_MS.length - 1)]);
        return;
      }
      this.changed();
      if (this.status === 'denied') return;
      if (!this.waiting) this.setStatus('ok');
      await this.pump();
    }

    async transmit(op) {
      const { id } = op;
      if (op.type === 'create') {
        // The older backend can't recognise a repeat, so look before sending a second time
        const twin = op.tried && !this.modern && await this.findTwin(op);
        return twin ? { ok: true, task: twin } : this.send('create', op.task);
      }
      if (op.type === 'delete') return this.send('delete', { id });
      if (op.type === 'restore') return this.send('restore', { id });
      if (op.type === 'check' && this.modern) {
        return this.send('check', { id, index: op.index, text: op.text, checked: op.checked });
      }
      const now = !this.modern && (op.type === 'check' || ('body' in op.fields && op.base))
        ? await this.fetchOne(id) : null;
      if (op.type === 'check') {
        // The older backend only takes whole plans, so tick the step in the plan as it is now
        if (now) this.putTask(now);
        return this.send('update', { id, body: this.after(op).body });
      }
      if (now && T.rstrip(now.body) !== op.base.body && T.rstrip(now.body) !== T.rstrip(op.fields.body)) {
        return { ok: false, conflict: true, task: now };
      }
      const payload = { id, ...op.fields };
      if ('body' in op.fields && op.base && op.base.rev) payload.ifBodyRev = op.base.rev;
      if (op.keep) payload.forceHistory = true;
      return this.send('update', payload);
    }

    async fetchOne(id) {
      const reply = await this.send('list', {});
      return reply.ok ? reply.tasks.find((t) => t.id === id) || null : null;
    }

    async findTwin(op) {
      const reply = await this.send('list', {});
      if (!reply.ok) return null;
      const known = new Set(this.tasks.map((t) => t.id));
      return reply.tasks.find((t) => !known.has(t.id) && t.title === op.task.title && t.comment === op.task.comment &&
        t.parentId === op.task.parentId && Date.parse(t.created) >= op.at - 120000) || null;
    }

    /** The saved copy of a task as it should look once this one change lands. */
    after(op) {
      const list = this.tasks.filter((t) => t.id === op.id);
      applyOp(list, op);
      return list[0] || { body: '' };
    }

    settle(op, reply) {
      const drop = () => { this.outbox = this.outbox.filter((o) => o !== op); };

      if (reply.ok) {
        const task = reply.task;
        const landedClean = task && T.rstrip(task.body) === T.rstrip(this.after(op).body || (op.task || {}).body);
        drop();
        this.epoch++;
        this.rev = '';
        if (op.type === 'delete') this.tasks = this.tasks.filter((t) => t.id !== op.id);
        if (!task) return;
        if (task.id !== op.id) this.rename(op.id, task.id); // the older backend picks its own ids
        this.putTask(task);
        // Later edits were typed on top of this one, so they now start from the version it produced
        if (landedClean) {
          this.outbox.forEach((o) => { if (o.id === task.id && o.base) o.base = this.base(task.id); });
          if (this.onLanded) this.onLanded(task);
        }
        return;
      }

      if (reply.error === 'Unauthorized') { this.setStatus('denied', reply.error); return; }

      if (reply.conflict) {
        drop();
        this.epoch++;
        this.rev = '';
        this.putTask(reply.task);
        if (op.type === 'check') {
          this.onNotice('That step was changed somewhere else. Showing the latest plan.');
        } else {
          this.conflicts[op.id] = { mine: op.fields.body };
          // Anything typed while this was on its way belongs to the same version
          this.outbox.forEach((o) => {
            if (o.id !== op.id || o.type !== 'update' || !('body' in o.fields)) return;
            this.conflicts[op.id].mine = o.fields.body;
            delete o.fields.body;
          });
          this.outbox = this.outbox.filter((o) => o.type !== 'update' || Object.keys(o.fields).length);
          const { body, ...rest } = op.fields;
          if (Object.keys(rest).length) this.outbox.unshift({ type: 'update', id: op.id, fields: rest, at: op.at });
        }
        return;
      }

      if (reply.error === 'Task not found') {
        drop();
        const known = this.tasks.find((t) => t.id === op.id);
        this.tasks = this.tasks.filter((t) => t.id !== op.id);
        // Text written for a task that was deleted elsewhere comes back as a task rather than vanishing
        if (op.type === 'update' && op.fields.body && known) {
          const time = Date.now();
          const stamp = localIso(time);
          const rescued = {
            ...known, ...op.fields, id: newId(), bodyRev: undefined, created: stamp, updated: stamp,
          };
          this.rename(op.id, rescued.id);
          this.outbox.forEach((o) => {
            if (o.id === rescued.id && o.type === 'update') o.base = null;
          });
          this.outbox.unshift({ type: 'create', id: rescued.id, task: rescued, at: time });
          this.onNotice('This task was deleted somewhere else, so your text was saved as a new copy.');
        }
        return;
      }

      if (op.type === 'restore') {
        drop();
        this.create({ ...op.task, id: newId() });
        return;
      }

      // Anything else stays here with its text until it is retried, copied or discarded
      op.stuck = reply.error || 'No reason given';
      this.onStuck && this.onStuck(op);
    }

    putTask(task) {
      const at = this.tasks.findIndex((t) => t.id === task.id);
      if (at === -1) this.tasks.push(task);
      else this.tasks[at] = task;
    }

    rename(from, to) {
      this.renamed[from] = to;
      this.outbox.forEach((o) => {
        if (o.id === from) o.id = to;
        if (o.task && o.task.id === from) o.task.id = to;
        if (o.task && o.task.parentId === from) o.task.parentId = to;
      });
      if (this.onRename) this.onRename(from, to);
    }

    /* ----- refreshing ----- */

    async refresh() {
      if (this.refreshing) return;
      this.refreshing = true;
      const epoch = this.epoch;
      try {
        const reply = await this.send('list', this.rev ? { ifRev: this.rev } : {});
        if (!reply.ok) {
          this.setStatus(reply.error === 'Unauthorized' ? 'denied' : 'offline', reply.error);
          return;
        }
        // A save finished while this list was on its way, so the list may predate it
        if (epoch !== this.epoch) return;
        this.loaded = true;
        if (!reply.unchanged) {
          this.tasks = reply.tasks || [];
          this.rev = reply.rev || '';
          this.modern = reply.version >= 2;
          this.changed();
        }
        if (this.onPrefs && typeof reply.heartWords === 'string') this.onPrefs(reply.heartWords);
        if (!this.waiting) this.setStatus('ok');
        this.pump();
      } catch (err) {
        this.setStatus('offline', err.message);
      } finally {
        this.refreshing = false;
        if (!this.loaded) this.onChange();
      }
    }

    resolveConflict(id, keepMine) {
      const c = this.conflicts[id];
      if (!c) return;
      delete this.conflicts[id];
      if (keepMine) {
        this.update(id, { body: c.mine }, { base: this.base(id), keep: true });
      } else {
        this.send('saveVersion', { id, body: c.mine }).catch(() => {});
        this.changed();
      }
    }

    setStatus(status, error = '') {
      if (this.status === status && this.error === error) return;
      this.status = status;
      this.error = error;
      this.onChange(true);
    }
  }

  root.PlannerStore = { Store, newId, localIso };
})(typeof window === 'undefined' ? globalThis : window);
