import {localDate, validDate} from './planner.js';

// Local noon keeps day arithmetic independent of UTC and DST boundaries.
export function weekdays(anchor, offset = 0) {
  const d = new Date(anchor + 'T12:00:00');
  d.setDate(d.getDate() - (d.getDay() + 6) % 7 + offset * 7);
  return Array.from({length:5}, () => {
    const day = localDate(d);
    d.setDate(d.getDate() + 1);
    return day;
  });
}

function dateOf(value) {
  const date = typeof value === 'string' ? value.slice(0,10) : '';
  return validDate(date) ? date : '';
}
function prefix(text) {
  const match = /^\[?(\d{4}-\d{2}-\d{2})\]?\s+(.+)$/u.exec(text);
  return match && validDate(match[1]) ? [match[1],match[2]] : ['',text];
}

export function collectWeek(days, state, calendarFor = () => null) {
  const widgets = state.widgets || [];
  const groups = days.map(()=>[]);
  const undated = [], seen = new Set();
  function add(day, widget, kind, title, meta) {
    const list = day ? groups[days.indexOf(day)] : undated;
    if (!list || typeof title !== 'string' || !title.trim()) return;
    list.push({kind, title:title.trim(), source:widget?.title || '이 PC', widgetId:widget?.id, ...meta});
  }

  const first = widgets.find(w=>w.type==='calendar');
  const local = state.settings?.localEvents;
  for (const event of Array.isArray(local) ? local : []) {
    const start = dateOf(event?.startDT), end = dateOf(event?.endDT);
    if (!start) continue;
    const exclusive = event.allDay || /^T00:00(?::00(?:\.0+)?)?(?:Z|[+-]|$)/.test(event.endDT?.slice?.(10));
    for (const day of days) {
      if (day < start || (day > start && (!end || day > end || (exclusive && day === end)))) continue;
      const time = event.allDay ? '종일' : day > start ? '계속' : event.startDT.slice(11,16);
      add(day, first, 'event', event.title, {time, place:event.location});
    }
  }

  for (const w of widgets) {
    if (w.type === 'calendar') {
      // Google maps already split events at local midnight.
      const cal = calendarFor(w.id);
      for (const day of days) for (const event of cal?.events?.[day] || []) {
        const scope = cal.stickerScopes?.get(event.calendarId) || event.calendarId;
        if (event.id) {
          const key = JSON.stringify([day,scope,event.id]);
          if (seen.has(key)) continue;
          seen.add(key);
        }
        const start = dateOf(event.startDT);
        const time = event.allDay ? '종일' : start && day > start ? '계속' : event.t;
        add(day,w,'event',event.title,{time, place:event.location});
      }
    } else if (w.type === 'todo') {
      for (const t of w.items || []) {
        if (typeof t?.text !== 'string') continue;
        if (t.taskId) {
          const key = JSON.stringify([t.taskListId || w.source?.taskListId,t.taskId]);
          if (seen.has(key)) continue;
          seen.add(key);
        }
        const alarm = dateOf(t.alarmDT);
        const scheduled = dateOf(t.due) || alarm;
        const [day,title] = scheduled ? [scheduled,t.text] : prefix(t.text.trim());
        if (!day && t.done) continue;
        add(day,w,'task',title,{itemId:t.id,done:!!t.done,time:alarm && day === alarm ? t.alarmDT.slice(11,16) : ''});
      }
    } else if (w.type === 'category' || (w.type === 'sticky' && !w.config?.briefing)) {
      const text = w.type === 'sticky' ? w.text : w.note;
      if (typeof text !== 'string') continue;
      for (const line of text.split(/\r?\n/)) {
        const [day,title] = prefix(line.trim());
        add(day,w,'note',title);
      }
    }
  }
  const priority = row => row.kind === 'event'
    ? row.time === '종일' ? 0 : row.time === '계속' ? 1 : 2
    : row.kind === 'task' ? row.done ? 5 : 3 : 4;
  for (const list of [...groups,undated]) {
    list.sort((a,b)=>priority(a)-priority(b) || (a.time || '99').localeCompare(b.time || '99'));
  }
  return {groups,undated};
}
