'use strict';
// Turns what people say ("Friday", "3 days", "the day before", "Thursday at 6pm")
// into dates. Built for Siri dictation, so it's forgiving about wording.

const DAY_MS = 86_400_000;

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const WEEKDAY_SHORT = { sun: 0, mon: 1, tue: 2, tues: 2, wed: 3, weds: 3, thu: 4, thur: 4, thurs: 4, fri: 5, sat: 6 };
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const NUMBER_WORDS = {
  a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, twenty: 20, thirty: 30, couple: 2, few: 3,
};

const UNKNOWN = /^(|don'?t know|do not know|not sure|unsure|dunno|no idea|default|normal|usual|whenever|you decide|you choose|up to you|skip|pass)$/;
const NEVER = /^(never|no|nope|none|no reminders?|don'?t remind( me)?|do not remind( me)?|no thanks|not needed)$/;

// ---------- small date helpers ----------

function startOfDay(d) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

function addDays(d, n) {
  const r = new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, d.getHours(), d.getMinutes());
  return r;
}

function pad(n) {
  return String(n).padStart(2, '0');
}

/** Date -> "2026-12-04" (local time). */
function toDay(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Date -> "2026-12-04T17:00" (local time). */
function toDayTime(d) {
  return `${toDay(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** "2026-12-04" or "2026-12-04T17:00" -> local Date. */
function fromLocal(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/.exec(String(s || ''));
  if (!m) {
    return undefined;
  }
  return new Date(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0));
}

/** Whole days from a to b (b later = positive). */
function daysBetween(a, b) {
  return Math.round((startOfDay(b) - startOfDay(a)) / DAY_MS);
}

/** "12:30" -> { h: 12, m: 30 }. Blank or bad -> undefined. */
function parseClock(s) {
  const m = /^\s*(\d{1,2})[:.](\d{2})\s*$/.exec(String(s || ''));
  if (!m || +m[1] > 23 || +m[2] > 59) {
    return undefined;
  }
  return { h: +m[1], m: +m[2] };
}

function at(day, clock) {
  return new Date(day.getFullYear(), day.getMonth(), day.getDate(), clock.h, clock.m);
}

// ---------- labels for speech and the web page ----------

/** "today", "tomorrow", "Friday", or "Friday 12 December". */
function dayLabel(date, now, { full = false } = {}) {
  const d = daysBetween(now, date);
  if (d === 0) {
    return 'today';
  }
  if (d === 1) {
    return 'tomorrow';
  }
  if (d === -1) {
    return 'yesterday';
  }
  const weekday = WEEKDAYS[date.getDay()];
  const name = weekday[0].toUpperCase() + weekday.slice(1);
  if (!full && d > 1 && d < 7) {
    return name;
  }
  const month = MONTHS[date.getMonth()];
  return `${name} ${date.getDate()} ${month[0].toUpperCase()}${month.slice(1)}`;
}

/** "6pm", "6:30pm", "12pm". */
function clockLabel(date) {
  const h = date.getHours();
  const m = date.getMinutes();
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}${m ? ':' + pad(m) : ''}${h < 12 ? 'am' : 'pm'}`;
}

// ---------- understanding what people say ----------

function clean(text) {
  return String(text ?? '')
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .replace(/[“”"!?]/g, '')
    .replace(/,/g, ' ')
    .replace(/\bplease\b/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\.$/, '')
    .trim();
}

/** Drops filler at the start, like "eat it by", "use by", "on". */
function stripLead(t) {
  let prev;
  do {
    prev = t;
    t = t.replace(/^(it'?s|it is|it|is|needs|need|eating|eaten|eat|use|used|best before|before|expiry|expires|expiring|date|by|on|until|till|til|for|around|about|at|the|this coming|coming|in the|remind me|remind us|remind|me|us)\b\s*/, '');
  } while (t !== prev);
  return t.trim();
}

function toNumber(word) {
  if (/^\d+$/.test(word)) {
    return Number(word);
  }
  return NUMBER_WORDS[word];
}

function weekdayIndex(word) {
  const w = word.replace(/day$/, '');
  for (let i = 0; i < 7; i++) {
    if (WEEKDAYS[i].replace(/day$/, '') === w) {
      return i;
    }
  }
  return WEEKDAY_SHORT[word];
}

function monthIndex(word) {
  const w = word.replace(/\.$/, '');
  if (w.length < 3) {
    return undefined;
  }
  const i = MONTHS.findIndex(m => m.startsWith(w));
  return i >= 0 ? i : undefined;
}

/**
 * Works out a day from words. Returns a Date at midnight, or undefined.
 * Days of the week always mean the next one coming (never today).
 */
function parseDay(text, now) {
  const today = startOfDay(now);
  let t = stripLead(clean(text));

  if (/^(today|tonight|this (morning|afternoon|evening)|now|right now|straight away|asap)$/.test(t)) {
    return today;
  }
  if (/^(tomorrow|tmrw|tomorrow (morning|afternoon|evening|night))$/.test(t)) {
    return addDays(today, 1);
  }
  if (/^(the )?day after tomorrow$/.test(t)) {
    return addDays(today, 2);
  }
  if (/^next week$/.test(t)) {
    return addDays(today, 7);
  }
  // "monday next week", "next week monday": that day in the next Monday-to-Sunday week
  let nw = /^([a-z]+) next week$/.exec(t) || /^next week (?:on )?([a-z]+)$/.exec(t);
  if (nw && weekdayIndex(nw[1]) !== undefined) {
    const dow = today.getDay();
    const toMonday = (1 - dow + 7) % 7 || 7;
    return addDays(today, toMonday + ((weekdayIndex(nw[1]) + 6) % 7));
  }
  if (/^(the )?end of (the |this )?week$/.test(t)) {
    const dow = today.getDay();
    if (dow === 0 || dow === 5 || dow === 6) {
      return addDays(today, (7 - dow) % 7); // Fri/Sat -> Sunday, Sun -> today
    }
    return addDays(today, 5 - dow);
  }
  if (/^(the |this |next )?weekend$/.test(t)) {
    const dow = today.getDay();
    return dow === 6 || dow === 0 ? today : addDays(today, 6 - dow);
  }

  // "3 days", "in 3 days", "three days time", "a week", "a couple of days", "a fortnight"
  let m = /^(?:in |within |about |around |another |a )?(\d+|[a-z]+)?(?: of)? ?(day|days|week|weeks|fortnight|fortnights)'?s?(?: time| from now| from today)?$/.exec(t);
  if (m) {
    const n = m[1] === undefined ? 1 : toNumber(m[1]);
    if (n !== undefined && n <= 365) {
      const unit = m[2].startsWith('fortnight') ? 14 : m[2].startsWith('week') ? 7 : 1;
      return addDays(today, n * unit);
    }
  }

  // ISO from the web form: 2026-12-04
  m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t);
  if (m) {
    return validDate(+m[1], +m[2] - 1, +m[3]);
  }

  // UK numbers: 4/12, 4/12/26, 4.12.2026
  m = /^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2,4}))?$/.exec(t);
  if (m) {
    const year = m[3] ? (m[3].length === 2 ? 2000 + +m[3] : +m[3]) : undefined;
    return rollForward(+m[2] - 1, +m[1], year, now);
  }

  // Drop a leading weekday if a date follows: "friday 4 december", "friday the 4th"
  t = t.replace(/^(mon|tues?|wed(nes)?|thu(rs?)?|fri|sat(ur)?|sun)(day)? (?=(the )?\d|[a-z]{3,}\.? \d)/, '');

  // "4th december", "4 dec 2026", "december 4th", "dec the 4th"
  m = /^(?:the )?(\d{1,2})(?:st|nd|rd|th)?(?: of)? ([a-z]+)\.?(?: (\d{4}))?$/.exec(t);
  if (m && monthIndex(m[2]) !== undefined) {
    return rollForward(monthIndex(m[2]), +m[1], m[3] ? +m[3] : undefined, now);
  }
  m = /^([a-z]+)\.? (?:the )?(\d{1,2})(?:st|nd|rd|th)?(?:,? (\d{4}))?$/.exec(t);
  if (m && monthIndex(m[1]) !== undefined) {
    return rollForward(monthIndex(m[1]), +m[2], m[3] ? +m[3] : undefined, now);
  }

  // "the 4th" -> this month, or next month if it's gone
  m = /^(?:the )?(\d{1,2})(?:st|nd|rd|th)$/.exec(t);
  if (m) {
    const day = +m[1];
    let d = validDate(today.getFullYear(), today.getMonth(), day);
    if (d && d < today) {
      d = validDate(today.getFullYear(), today.getMonth() + 1, day);
    }
    return d;
  }

  // "friday", "this friday", "next friday", "fri"
  m = /^(?:this |next |on )?([a-z]+)$/.exec(t);
  if (m) {
    const dow = weekdayIndex(m[1]);
    if (dow !== undefined) {
      let ahead = (dow - today.getDay() + 7) % 7;
      if (ahead === 0) {
        ahead = 7;
      }
      return addDays(today, ahead);
    }
  }
  return undefined;
}

function validDate(y, mo, d) {
  const date = new Date(y, mo, d);
  // new Date() rolls 31 Feb into March: treat that as a bad date
  if (d < 1 || d > 31 || (mo >= 0 && mo < 12 && date.getMonth() !== ((mo % 12) + 12) % 12)) {
    return undefined;
  }
  return date;
}

/** A date with no year: this year, unless that's well in the past, then next year. */
function rollForward(month, day, year, now) {
  const today = startOfDay(now);
  if (month < 0 || month > 11) {
    return undefined;
  }
  if (year !== undefined) {
    return validDate(year, month, day);
  }
  let d = validDate(today.getFullYear(), month, day);
  if (d && daysBetween(today, d) < -7) {
    d = validDate(today.getFullYear() + 1, month, day);
  }
  return d;
}

/** Pulls a time like "6pm", "at 6", "18:30", "noon" out of the text. */
function takeTime(t) {
  let m = /\b(noon|midday)\b/.exec(t);
  if (m) {
    return { time: { h: 12, m: 0 }, rest: t.replace(m[0], ' ') };
  }
  // with am/pm: "6pm", "6 pm", "6:30 p.m."
  m = /\b(?:at )?(\d{1,2})(?:[:.](\d{2}))? ?(a\.?m\.?|p\.?m\.?)(?=\s|$)/.exec(t);
  if (m) {
    let h = +m[1] % 12;
    if (m[3].startsWith('p')) {
      h += 12;
    }
    if (+m[1] <= 12 && (!m[2] || +m[2] < 60)) {
      return { time: { h, m: +(m[2] || 0) }, rest: t.replace(m[0], ' ') };
    }
  }
  // 24-hour: "18:30", "at 18.30"
  m = /\b(?:at )?(\d{1,2})[:.](\d{2})\b/.exec(t);
  if (m && +m[1] < 24 && +m[2] < 60) {
    return { time: { h: +m[1], m: +m[2] }, rest: t.replace(m[0], ' ') };
  }
  // "at 6", "at 6 o'clock": hours 1-11 mean afternoon/evening
  m = /\b(?:at|about|around) (\d{1,2})(?: ?o'?clock)?\b(?! ?(st|nd|rd|th|day|week|of|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec))/.exec(t);
  if (m && +m[1] <= 23) {
    let h = +m[1];
    if (h >= 1 && h <= 11) {
      h += 12;
    }
    return { time: { h, m: 0 }, rest: t.replace(m[0], ' ') };
  }
  return { rest: t };
}

/** Pulls a meal word out of the text: lunch or dinner. */
function takeSlot(t) {
  const m = /\b(lunch ?time|lunch|dinner ?time|dinner|tea ?time|supper|evening|night|tonight)\b/.exec(t);
  if (!m) {
    return { rest: t };
  }
  const slot = /^lunch/.test(m[1]) ? 'lunch' : 'dinner';
  // keep "tonight" meaning today
  const rest = m[1] === 'tonight' ? t.replace(m[0], ' today ') : t.replace(m[0], ' ');
  return { slot, rest };
}

function tidy(t) {
  return t.replace(/\b(at|on|for|in the|the|this)\s*$/g, '').replace(/\s+/g, ' ').trim();
}

/**
 * When does it need eating by?
 * Returns { date } or { unknown: true } or { error }.
 */
function parseEatBy(text, now) {
  let t = clean(text);
  if (UNKNOWN.test(stripLead(t))) {
    return { unknown: true };
  }
  // Ignore any time of day: food dates are whole days.
  t = takeTime(t).rest;
  t = takeSlot(t).rest;
  t = tidy(t);
  const date = parseDay(t, now);
  return date ? { date } : { error: true };
}

/**
 * When should we remind?
 * Returns one of:
 *  { never: true }
 *  { unknown: true }                         use the default
 *  { before: n, slot? }                      n days before the eat-by date
 *  { date, slot?, time? }                    a day, maybe with a meal or a clock time
 *  { error: true }
 */
function parseRemind(text, now) {
  let t = clean(text);
  const lead = stripLead(t);
  if (NEVER.test(t) || NEVER.test(lead)) {
    return { never: true };
  }
  if (UNKNOWN.test(lead)) {
    return { unknown: true };
  }

  // "the night before" = day before, at dinner
  if (/^(the )?(night|evening) before$/.test(lead)) {
    return { before: 1, slot: 'dinner' };
  }
  // "on the day", "same day", "that morning"
  const onTheDay = /^((on )?(the )?day( of| itself)?|same day|that day|(on )?the date|(on )?that day|(the )?morning of|(on )?the day it'?s due|when it'?s due|due date)$/;
  if (onTheDay.test(t) || onTheDay.test(lead)) {
    return { before: 0 };
  }

  const timePart = takeTime(t);
  const slotPart = takeSlot(timePart.rest);
  let rest = tidy(stripLead(slotPart.rest.replace(/\s+/g, ' ').trim()));
  const time = timePart.time;
  const slot = time ? undefined : slotPart.slot;

  // "2 days before", "a day before", "the day before"
  const before = /^(?:the )?(\d+|[a-z]+)? ?days? (?:before|early|earlier|beforehand)(?: it'?s due| the date| that)?$/.exec(rest);
  if (before) {
    const n = before[1] === undefined ? 1 : toNumber(before[1]);
    if (n !== undefined) {
      return { before: n, slot, time };
    }
  }
  if (/^(the )?(day )?before$/.test(rest)) {
    return { before: 1, slot, time };
  }

  if (rest === '' || rest === 'morning') {
    if (!time && !slot && rest !== 'morning') {
      return { error: true };
    }
    // Just a time or a meal: the next one coming.
    const today = startOfDay(now);
    const clock = time || (rest === 'morning' ? { h: 8, m: 0 } : undefined);
    if (clock && at(today, clock) <= now) {
      return { date: addDays(today, 1), slot, time: clock };
    }
    // A meal that's already passed today moves to tomorrow (done in food.js, which knows meal times).
    return { date: today, slot, time: clock };
  }

  // "thursday morning"
  let morning = false;
  if (/\bmorning$/.test(rest)) {
    morning = true;
    rest = tidy(rest.replace(/\bmorning$/, ''));
  }
  const date = parseDay(rest, now);
  if (!date) {
    return { error: true };
  }
  return { date, slot, time: time || (morning ? { h: 8, m: 0 } : undefined) };
}

module.exports = {
  DAY_MS,
  startOfDay,
  addDays,
  toDay,
  toDayTime,
  fromLocal,
  daysBetween,
  parseClock,
  at,
  dayLabel,
  clockLabel,
  parseDay,
  parseEatBy,
  parseRemind,
};
