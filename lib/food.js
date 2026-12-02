'use strict';
// The food list rules: adding food, when reminders happen, finding food by name.

const crypto = require('crypto');
const D = require('./dates');

/**
 * Meal times from the settings. Returns [{ id: 'lunch', clock }, { id: 'dinner', clock }],
 * leaving out any that are blank or switched off.
 */
function mealSlots(config) {
  const slots = [];
  const lunch = D.parseClock(config.lunchTime ?? '12:00');
  const dinner = D.parseClock(config.dinnerTime ?? '17:00');
  if (lunch) {
    slots.push({ id: 'lunch', clock: lunch, label: 'lunchtime' });
  }
  if (dinner) {
    slots.push({ id: 'dinner', clock: dinner, label: 'dinner time' });
  }
  return slots.sort((a, b) => a.clock.h * 60 + a.clock.m - (b.clock.h * 60 + b.clock.m));
}

/** "The Hummus" -> "hummus". Used to match names. */
function normalise(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\b(the|some|a|an|my|our|that|this|of|opened|open|pot|jar|tub|pack|packet|bag|bottle|tin|carton|leftover|leftovers)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/(es|s)$/, '');
}

/** Tidies a spoken name for display: "the hummus." -> "Hummus". */
function displayName(name) {
  let n = String(name || '').replace(/\s+/g, ' ').trim().replace(/[.!?]+$/, '');
  n = n.replace(/^(the|some|a|an|my|our)\s+/i, '');
  // Siri sometimes adds "I opened" or "we opened"
  n = n.replace(/^(i|we)\s+(just\s+)?(opened|open)\s+(the|some|a|an)?\s*/i, '');
  return n ? n[0].toUpperCase() + n.slice(1) : '';
}

/**
 * Works out the reminder start from what was said.
 * Returns { remindFrom: Date|undefined, exact, note }.
 */
function resolveReminder(said, eatBy, now, slots, config) {
  let r = said;
  let note;
  if (r.error) {
    note = "I didn't catch when to remind you, so I've used the usual.";
  }
  if (r.error || r.unknown) {
    r = D.parseRemind(config.defaultRemind || 'the day before', now);
    if (r.error || r.unknown) {
      r = { before: 1 };
    }
  }
  if (r.never) {
    return { remindFrom: undefined, exact: false, note };
  }

  let day = r.before !== undefined ? D.addDays(eatBy, -r.before) : D.startOfDay(r.date);
  if (day > eatBy) {
    day = D.startOfDay(eatBy);
    note = "That's after it needs eating, so I'll remind you on the day instead.";
  }

  const slot = r.slot ? slots.find(s => s.id === r.slot) : undefined;
  // A meal that's already gone today means the next one, e.g. "lunch" said at 3pm.
  if (slot && !r.time && r.before === undefined && D.daysBetween(now, day) === 0 && D.at(day, slot.clock) <= now) {
    const next = D.addDays(day, 1);
    if (next <= eatBy) {
      day = next;
    }
  }

  let when;
  let exact = false;
  let slotId = null;
  if (r.time) {
    when = D.at(day, r.time);
    exact = true;
  } else if (slot) {
    when = D.at(day, slot.clock);
    slotId = slot.id;
  } else {
    when = D.startOfDay(day);
  }

  if (when < now) {
    // Already passed: start from the next meal.
    when = new Date(now.getTime());
    when.setSeconds(0, 0);
    exact = false;
    slotId = null;
  }
  return { remindFrom: when, exact, slot: slotId, note };
}

/**
 * Makes a new food item from what was said.
 * Returns { item, notes } or { error } (with a sentence to say back).
 */
function createItem({ food, eatBy, remind }, now, config) {
  const name = displayName(food);
  if (!name) {
    return { error: "I didn't catch the food. Try again." };
  }
  const slots = mealSlots(config);
  const notes = [];

  const e = D.parseEatBy(eatBy, now);
  let eatDate;
  if (e.error) {
    return { error: `Sorry, I didn't understand "${String(eatBy).trim()}" as a date. Try a day like Friday, or 3 days.` };
  }
  if (e.unknown) {
    const days = Number(config.defaultEatByDays ?? 3);
    eatDate = D.addDays(D.startOfDay(now), Number.isFinite(days) ? days : 3);
    notes.push(`I've guessed ${days} days.`);
  } else {
    eatDate = e.date;
  }

  const r = resolveReminder(D.parseRemind(remind, now), eatDate, now, slots, config);
  if (r.note) {
    notes.push(r.note);
  }

  const item = {
    id: crypto.randomBytes(4).toString('hex'),
    name,
    eatBy: D.toDay(eatDate),
    remindFrom: r.remindFrom ? D.toDayTime(r.remindFrom) : null,
    // "lunch" or "dinner" if the reminder starts at a meal. Kept by name so it
    // follows the meal time if that's changed in the settings later.
    slot: r.slot || null,
    exact: r.exact,
    exactSent: false,
    pastAnnounced: false,
    addedAt: new Date(now).toISOString(),
  };
  return { item, notes };
}

/** When reminders start for this item, using today's meal times. */
function remindStart(item, slots) {
  if (!item.remindFrom) {
    return undefined;
  }
  const from = D.fromLocal(item.remindFrom);
  const slot = item.slot && slots.find(s => s.id === item.slot);
  return slot ? D.at(from, slot.clock) : from;
}

/** Whole days until the eat-by date. 0 = today, negative = gone past. */
function daysLeft(item, now) {
  return D.daysBetween(now, D.fromLocal(item.eatBy));
}

/** The next time this item will be mentioned, or undefined. */
function nextReminder(item, now, slots) {
  const from = remindStart(item, slots);
  if (!from) {
    return undefined;
  }
  if (item.exact && !item.exactSent && from >= now) {
    return { at: from, exact: true };
  }
  if (item.pastAnnounced || slots.length === 0) {
    return undefined;
  }
  const start = from > now ? from : now;
  // Keep looking until the day after the eat-by date (for "gone past its date"),
  // and at least until tomorrow if it's already gone past.
  const dayAfter = D.addDays(D.fromLocal(item.eatBy), 1);
  const tomorrow = D.addDays(D.startOfDay(now), 1);
  const lastDay = dayAfter > tomorrow ? dayAfter : tomorrow;
  for (let day = D.startOfDay(start); day <= lastDay; day = D.addDays(day, 1)) {
    for (const slot of slots) {
      const t = D.at(day, slot.clock);
      if (t >= start) {
        return { at: t, slot };
      }
    }
  }
  return undefined;
}

/** "Thursday at lunchtime", "today at 6pm". */
function reminderLabel(next, now) {
  if (!next) {
    return undefined;
  }
  const day = D.dayLabel(next.at, now);
  if (next.slot) {
    return `${day} at ${next.slot.label}`;
  }
  return `${day} at ${D.clockLabel(next.at)}`;
}

/** Items that should be mentioned at a meal reminder right now. */
function dueAtMeal(items, now, slots = []) {
  return items.filter(item => {
    const start = remindStart(item, slots);
    if (!start || start > now) {
      return false;
    }
    return daysLeft(item, now) >= 0 || !item.pastAnnounced;
  });
}

/**
 * Finds the food someone means by name. Picks the one that needs eating soonest
 * if more than one matches.
 */
function findItem(items, said) {
  const want = normalise(said);
  if (!want) {
    return undefined;
  }
  const soonest = list => list.sort((a, b) => a.eatBy.localeCompare(b.eatBy))[0];
  const exact = items.filter(i => normalise(i.name) === want);
  if (exact.length) {
    return soonest(exact);
  }
  const contains = items.filter(i => {
    const n = normalise(i.name);
    return n && (n.includes(want) || want.includes(n));
  });
  if (contains.length) {
    return soonest(contains);
  }
  const words = new Set(want.split(' ').filter(w => w.length > 2));
  const overlap = items.filter(i => normalise(i.name).split(' ').some(w => words.has(w)));
  return overlap.length ? soonest(overlap) : undefined;
}

module.exports = {
  mealSlots,
  normalise,
  displayName,
  createItem,
  resolveReminder,
  remindStart,
  daysLeft,
  nextReminder,
  reminderLabel,
  dueAtMeal,
  findItem,
};
