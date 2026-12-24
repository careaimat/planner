/* Text helpers with no page access: Markdown, checklists, dates, capture. */
(function (root) {
  'use strict';

  const HEART = '♥';
  const STEP = /^\s*[-*]\s+\[([ xX])\]\s+(.*)$/;
  const LIST = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;
  const FENCE = /^\s*(?:```|~~~)/;
  const RULE = /^\s*(\*{3,}|-{3,}|_{3,})\s*$/;
  const HEADING = /^(#{1,6})\s+(.*\S)\s*$/;
  const TABLE_RULE = /^\s*\|?(\s*:?-{2,}:?\s*\|)+\s*(:?-{2,}:?\s*)?\|?\s*$/;

  const toLines = (md) => String(md || '').replace(/\r\n?/g, '\n').split('\n');
  const rstrip = (s) => String(s || '').replace(/\r\n?/g, '\n').replace(/\s+$/, '');

  function escapeHtml(str) {
    return String(str).replace(/[&<>"']/g, (c) => (
      { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
    ));
  }

  /* ---------- inline Markdown ---------- */

  function inline(raw) {
    const kept = [];
    const keep = (html) => `\u0000${kept.push(html) - 1}\u0000`;
    const link = (url, label) =>
      `<a href="${url}" target="_blank" rel="noopener noreferrer">${label}</a>`;

    let out = escapeHtml(String(raw).replace(/\u0000/g, ''));
    out = out.replace(/`([^`]+)`/g, (_, code) => keep(`<code>${code}</code>`));
    out = out.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, url) =>
      /^(https?:\/\/|mailto:)/i.test(url) ? keep(link(url, label)) : `${label} (${url})`);
    out = out.replace(/https?:\/\/[^\s<\u0000]+/g, (hit) => {
      const url = hit.replace(/(?:&quot;|&#39;|&gt;|[.,;:!?)\]])+$/, '');
      const shown = url.replace(/^https?:\/\/(www\.)?/, '');
      return keep(link(url, shown.length > 48 ? shown.slice(0, 47) + '…' : shown)) + hit.slice(url.length);
    });
    out = out.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
    out = out.replace(/~~(.+?)~~/g, '<del>$1</del>');
    out = out.replace(/(^|[^*\w])\*([^*\s](?:[^*]*[^*\s])?)\*(?![*\w])/g, '$1<em>$2</em>');
    out = out.replace(/(^|[^\w])_([^_\s](?:[^_]*[^_\s])?)_(?!\w)/g, '$1<em>$2</em>');
    // Link labels can hold kept code, so unwrap until nothing is left
    for (let i = 0; i < 4 && out.includes('\u0000'); i++) {
      out = out.replace(/\u0000(\d+)\u0000/g, (_, n) => kept[Number(n)] || '');
    }
    return out;
  }

  /* ---------- checklists ---------- */

  function steps(md) {
    const found = [];
    let fenced = false;
    toLines(md).forEach((line, lineNo) => {
      if (FENCE.test(line)) { fenced = !fenced; return; }
      const m = !fenced && line.match(STEP);
      if (m) found.push({ index: found.length, line: lineNo, checked: m[1] !== ' ', text: m[2].trim() });
    });
    return found;
  }

  function setStep(md, index, checked) {
    const step = steps(md)[index];
    if (!step) return md;
    const lines = toLines(md);
    lines[step.line] = lines[step.line].replace(/\[[ xX]\]/, checked ? '[x]' : '[ ]');
    return lines.join('\n');
  }

  /** Adds a step after the last top-level one (and anything nested under it). */
  function appendStep(md, text) {
    const lines = rstrip(md).split('\n');
    const step = '- [ ] ' + String(text).replace(/\s+/g, ' ').trim();
    const top = steps(md).filter((s) => /^[-*]/.test(lines[s.line] || ''));
    if (top.length === 0) return (lines.join('\n') + '\n\n' + step).replace(/^\n+/, '');
    let at = top[top.length - 1].line;
    while (at + 1 < lines.length && /^\s+\S/.test(lines[at + 1])) at++;
    lines.splice(at + 1, 0, step);
    return lines.join('\n');
  }

  /** Steps already ticked stay ticked when a rewritten plan still contains them. */
  function carryOverChecks(oldMd, newMd) {
    const norm = (t) => t.toLowerCase().replace(/[*_`~]/g, '').replace(/\s+/g, ' ')
      .replace(/[\s.;:,]+$/, '').trim();
    const ticked = new Set(steps(oldMd).filter((s) => s.checked).map((s) => norm(s.text)));
    return steps(newMd).reduce(
      (md, s) => (!s.checked && ticked.has(norm(s.text)) ? setStep(md, s.index, true) : md), newMd);
  }

  /* ---------- block Markdown ---------- */

  function render(md) {
    const lines = toLines(md);
    const stepAt = new Map(steps(md).map((s) => [s.line, s]));
    const html = [];
    let i = 0;

    const indentOf = (s) => s.replace(/\t/g, '    ').length;
    const isTable = (n) => lines[n].includes('|') && n + 1 < lines.length && TABLE_RULE.test(lines[n + 1]);
    const startsBlock = (n) => FENCE.test(lines[n]) || RULE.test(lines[n]) || HEADING.test(lines[n]) ||
      /^>\s?/.test(lines[n]) || LIST.test(lines[n]) || isTable(n);

    function fence() {
      const pad = lines[i].match(/^\s*/)[0].length;
      const code = [];
      for (i++; i < lines.length && !FENCE.test(lines[i]); i++) {
        code.push(lines[i].replace(new RegExp(`^\\s{0,${pad}}`), ''));
      }
      i++;
      return `<pre><code>${escapeHtml(code.join('\n'))}</code></pre>`;
    }

    function list(indent) {
      const ordered = /\d/.test(lines[i].match(LIST)[2]);
      const startNo = ordered ? parseInt(lines[i].match(LIST)[2], 10) : 1;
      const items = [];
      let hasSteps = false;

      while (i < lines.length) {
        if (!lines[i].trim()) {
          let next = i;
          while (next < lines.length && !lines[next].trim()) next++;
          const m = next < lines.length && lines[next].match(LIST);
          if (!m || RULE.test(lines[next]) || indentOf(m[1]) < indent) break;
          i = next;
          continue;
        }
        const m = !RULE.test(lines[i]) && lines[i].match(LIST);
        if (!m) {
          if (items.length && /^\s/.test(lines[i]) && FENCE.test(lines[i])) {
            items[items.length - 1].nested += fence();
            continue;
          }
          if (items.length && /^\s/.test(lines[i])) {
            items[items.length - 1].text += '<br>' + inline(lines[i].trim());
            i++;
            continue;
          }
          break;
        }
        const depth = indentOf(m[1]);
        if (depth < indent) break;
        if (items.length && depth >= indent + 2) {
          items[items.length - 1].nested += list(depth);
          continue;
        }
        if (/\d/.test(m[2]) !== ordered) break;
        const step = stepAt.get(i);
        if (step) hasSteps = true;
        items.push({ step, text: inline(step ? step.text : m[3]), nested: '' });
        i++;
      }

      const body = items.map((it) => it.step
        ? `<li class="step${it.step.checked ? ' is-ticked' : ''}"><label class="step-line">` +
          `<input type="checkbox" data-step="${it.step.index}"${it.step.checked ? ' checked' : ''}>` +
          `<span class="step-text"><span class="ink">${it.text}</span></span></label>${it.nested}</li>`
        : `<li>${it.text}${it.nested}</li>`).join('');
      const cls = hasSteps ? ' class="steps"' : '';
      return ordered
        ? `<ol${cls}${startNo > 1 ? ` start="${startNo}"` : ''}>${body}</ol>`
        : `<ul${cls}>${body}</ul>`;
    }

    while (i < lines.length) {
      const line = lines[i];
      if (!line.trim()) { i++; continue; }

      if (FENCE.test(line)) { html.push(fence()); continue; }
      if (RULE.test(line)) { html.push('<hr>'); i++; continue; }

      const h = line.match(HEADING);
      if (h) {
        // The task title is the page's h1, so plan headings start one level down
        const level = Math.min(h[1].length + 1, 6);
        html.push(`<h${level} class="h-${Math.min(h[1].length, 4)}">${inline(h[2])}</h${level}>`);
        i++;
        continue;
      }
      if (/^>\s?/.test(line)) {
        const quote = [];
        for (; i < lines.length && /^>\s?/.test(lines[i]); i++) quote.push(inline(lines[i].replace(/^>\s?/, '')));
        html.push(`<blockquote>${quote.join('<br>')}</blockquote>`);
        continue;
      }
      if (isTable(i)) {
        const cells = (row) => row.trim().replace(/^\||\|$/g, '').split('|').map((c) => inline(c.trim()));
        const head = cells(line).map((c) => `<th>${c}</th>`).join('');
        const rows = [];
        for (i += 2; i < lines.length && lines[i].includes('|'); i++) {
          rows.push(`<tr>${cells(lines[i]).map((c) => `<td>${c}</td>`).join('')}</tr>`);
        }
        html.push(`<div class="table-wrap"><table><thead><tr>${head}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`);
        continue;
      }
      if (LIST.test(line)) { html.push(list(indentOf(line.match(LIST)[1]))); continue; }

      // A paragraph always takes its first line, so odd input can never stall the loop
      const para = [inline(line)];
      for (i++; i < lines.length && lines[i].trim() && !startsBlock(i); i++) para.push(inline(lines[i]));
      html.push(`<p>${para.join('<br>')}</p>`);
    }
    return html.join('\n');
  }

  /* ---------- hearts ---------- */

  // A title ending in ♥ always has a heart, one ending in ♡ never does. Otherwise the words decide.
  const bareTitle = (title) => String(title || '').replace(/\s*[♥♡]\uFE0F?/g, '').trim();

  function matchesWords(text, words) {
    return (words || []).some((w) => {
      const safe = w.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return safe && new RegExp(`(?<![\\p{L}\\p{N}])${safe}(?![\\p{L}\\p{N}])`, 'iu').test(text);
    });
  }

  function hasHeart(task, words) {
    const title = String(task.title || '');
    if (title.includes(HEART)) return true;
    if (title.includes('♡')) return false;
    return matchesWords(`${title} ${task.comment || ''}`, words);
  }

  /** The title to store so the task shows (or doesn't show) a heart, marked only when the words disagree. */
  function withHeart(title, on, comment, words) {
    const bare = bareTitle(title);
    const auto = matchesWords(`${bare} ${comment || ''}`, words);
    return bare + (on === auto ? '' : on ? ` ${HEART}` : ' ♡');
  }

  /* ---------- capture ---------- */

  /** One task per line, without bullets or numbering. "<3" becomes a heart. */
  function splitCapture(text) {
    return toLines(text)
      .map((l) => l.replace(/^\s*(?:[-*•–]\s+(?:\[[ xX]?\]\s*)?|\d{1,2}[.)]\s+)/, '').trim())
      .filter(Boolean)
      .map((l) => (/<3|♥|❤/.test(l) ? `${bareTitle(l.replace(/<3|❤\uFE0F?/g, ''))} ${HEART}` : l))
      .filter((l) => bareTitle(l));
  }

  /* ---------- dates written in a comment ---------- */

  const MONTHS = [
    'jan(?:uary)?|янв(?:аря|арь)?', 'feb(?:ruary)?|фев(?:раля|раль)?', 'mar(?:ch)?|мар(?:та|т)?',
    'apr(?:il)?|апр(?:еля|ель)?', 'may|мая|май', 'june?|июн[яь]?', 'july?|июл[яь]?',
    'aug(?:ust)?|авг(?:уста|уст)?', 'sept?(?:ember)?|сен(?:т|тября|тябрь)?',
    'oct(?:ober)?|окт(?:ября|ябрь)?', 'nov(?:ember)?|ноя(?:бря|брь)?', 'dec(?:ember)?|дек(?:абря|абрь)?',
  ];
  const ANY_MONTH = MONTHS.join('|');
  // Not after a currency sign, or a word that makes it a version or a price
  const EDGE_L = '(?<![\\p{L}\\d.,$€£₸₽#№])(?<!(?:version|ver|v|chapter|page|section)\\.?\\s)';
  const EDGE_R = '(?![\\p{L}\\d]|\\.\\d|\\s?[%$€£₸₽]|\\s(?:kg|km|usd|kzt|tenge|тг)\\b)';
  const DATE_FORMS = [
    [new RegExp(`${EDGE_L}(\\d{1,2})\\.(\\d{2})(?:\\.(\\d{4}))?${EDGE_R}`, 'iu'), (m) => [m[1], Number(m[2]), m[3]]],
    [new RegExp(`${EDGE_L}(${ANY_MONTH})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?${EDGE_R}`, 'iu'), (m) => [m[2], monthNo(m[1])]],
    [new RegExp(`${EDGE_L}(\\d{1,2})(?:st|nd|rd|th)?\\s+(${ANY_MONTH})${EDGE_R}`, 'iu'), (m) => [m[1], monthNo(m[2])]],
  ];
  function monthNo(word) {
    return MONTHS.findIndex((m) => new RegExp(`^(?:${m})$`, 'iu').test(word)) + 1;
  }

  /** The date in a comment like "18.12" or "Jan 9": its first occurrence after the task was made. */
  function dateIn(comment, created) {
    for (const [form, read] of DATE_FORMS) {
      const m = String(comment || '').match(form);
      if (!m) continue;
      const [day, month, year] = read(m);
      const from = new Date(Date.parse(created) || Date.now());
      from.setHours(0, 0, 0, 0);
      const make = (y) => {
        const d = new Date(y, month - 1, Number(day));
        return d.getMonth() === month - 1 && d.getDate() === Number(day) ? d : null;
      };
      let date = make(Number(year) || from.getFullYear());
      if (date && !year && date < from) date = make(from.getFullYear() + 1);
      if (date) return date;
    }
    return null;
  }

  /** Whole days from today, or null once the date has passed. */
  function daysUntil(date, now) {
    if (!date) return null;
    const today = new Date(now || Date.now());
    const days = Math.round(
      (Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) -
        Date.UTC(today.getFullYear(), today.getMonth(), today.getDate())) / 864e5);
    return days < 0 ? null : days;
  }

  root.PlannerText = {
    HEART, escapeHtml, rstrip, render, steps, setStep, appendStep, carryOverChecks,
    hasHeart, bareTitle, withHeart, splitCapture, dateIn, daysUntil,
  };
})(typeof window === 'undefined' ? globalThis : window);
