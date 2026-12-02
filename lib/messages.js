'use strict';
// The words: what Siri says back, what the HomePod says, and what goes to phones.

const D = require('./dates');
const F = require('./food');

function joinNames(names) {
  if (names.length <= 1) {
    return names.join('');
  }
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

function lower(name) {
  // Keep names like "Philadelphia" as said, but "Hummus" reads better as "hummus" mid-sentence.
  return /^[A-Z][a-z]/.test(name) && !/^[A-Z][a-z]+ [A-Z]/.test(name) ? name[0].toLowerCase() + name.slice(1) : name;
}

/** Groups items by how soon they need eating, soonest first. */
function groups(items, now) {
  const byKey = new Map();
  const sorted = [...items].sort((a, b) => a.eatBy.localeCompare(b.eatBy) || a.name.localeCompare(b.name));
  for (const item of sorted) {
    const left = F.daysLeft(item, now);
    let key;
    let speak;
    let short;
    if (left < 0) {
      key = 'past';
      speak = 'Gone past its date';
      short = 'Past its date';
    } else if (left === 0) {
      key = 'today';
      speak = 'Eat today';
      short = 'Eat today';
    } else {
      const day = D.dayLabel(D.fromLocal(item.eatBy), now);
      key = item.eatBy;
      speak = `Eat by ${day}`;
      short = `Eat by ${day}`;
    }
    if (!byKey.has(key)) {
      byKey.set(key, { key, speak, short, names: [] });
    }
    byKey.get(key).names.push(item.name);
  }
  // Past items read last in speech so the urgent ones come first.
  const list = [...byKey.values()];
  return [...list.filter(g => g.key !== 'past'), ...list.filter(g => g.key === 'past')];
}

/** What gets said in the kitchen or sent to phones. */
function reminder(items, now) {
  const g = groups(items, now);
  const speech = ['Food reminder.', ...g.map(x => `${x.speak}: ${joinNames(x.names.map(lower))}.`)].join(' ');
  const body = g.map(x => `${x.short}: ${x.names.join(', ')}`).join('\n');
  const count = items.length;
  const title = count === 1 ? `Eat up: ${items[0].name}` : `${count} things to eat up`;
  return { speech, title, body };
}

/** What Siri says after adding food. */
function added(item, notes, now, slots) {
  const eatBy = D.fromLocal(item.eatBy);
  const left = D.daysBetween(now, eatBy);
  let when;
  if (left < 0) {
    when = `That date has already gone, so it's on the list as past its date.`;
  } else {
    when = `Eat it by ${D.dayLabel(eatBy, now, { full: left > 1 })}.`;
  }
  let remind;
  if (!item.remindFrom) {
    remind = "I won't remind you.";
  } else {
    const label = F.reminderLabel(F.nextReminder(item, now, slots), now);
    remind = label ? `I'll remind you from ${label}.` : "There's no meal time left to remind you.";
  }
  return [`Added ${lower(item.name)}.`, when, remind, ...notes].join(' ');
}

/** What Siri says for "what needs eating?" */
function list(items, now) {
  if (items.length === 0) {
    return 'Nothing on the food list.';
  }
  const g = groups(items, now);
  const intro = items.length === 1 ? 'One thing on the food list.' : `${items.length} things on the food list.`;
  return [intro, ...g.map(x => `${x.speak}: ${joinNames(x.names.map(lower))}.`)].join(' ');
}

module.exports = { joinNames, lower, groups, reminder, added, list };
