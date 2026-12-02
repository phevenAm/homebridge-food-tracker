'use strict';
const test = require('node:test');
const assert = require('node:assert');
const D = require('../lib/dates');
const F = require('../lib/food');
const M = require('../lib/messages');

// Tuesday 1 December 2026, 10:00
const NOW = new Date(2026, 11, 1, 10, 0);
const config = { lunchTime: '12:00', dinnerTime: '17:00', defaultEatByDays: 3, defaultRemind: 'the day before' };
const slots = F.mealSlots(config);

const eat = t => {
  const r = D.parseEatBy(t, NOW);
  return r.date ? D.toDay(r.date) : r.unknown ? 'unknown' : 'error';
};

test('eat-by phrases', () => {
  const cases = {
    'Friday': '2026-12-04',
    'friday.': '2026-12-04',
    'This Friday': '2026-12-04',
    'next Friday': '2026-12-04',
    'by Friday': '2026-12-04',
    'Fri': '2026-12-04',
    'Tuesday': '2026-12-08',
    'today': '2026-12-01',
    'Tonight': '2026-12-01',
    'tomorrow': '2026-12-02',
    'Tomorrow night': '2026-12-02',
    'the day after tomorrow': '2026-12-03',
    '3 days': '2026-12-04',
    'In 3 days': '2026-12-04',
    'three days': '2026-12-04',
    "3 days' time": '2026-12-04',
    'within 5 days': '2026-12-06',
    'a couple of days': '2026-12-03',
    'a few days': '2026-12-04',
    'a week': '2026-12-08',
    '2 weeks': '2026-12-15',
    'a fortnight': '2026-12-15',
    'next week': '2026-12-08',
    'the weekend': '2026-12-05',
    '4th December': '2026-12-04',
    '4 Dec': '2026-12-04',
    'December 4th': '2026-12-04',
    'the 4th of December': '2026-12-04',
    'Friday 4 December': '2026-12-04',
    'Friday the 4th': '2026-12-04',
    'the 4th': '2026-12-04',
    'the 1st': '2026-12-01',
    '4/12': '2026-12-04',
    '04/12/2026': '2026-12-04',
    '2026-12-04': '2026-12-04',
    '3rd January': '2027-01-03',
    '28 November': '2026-11-28',
    'it needs eating by Friday': '2026-12-04',
    'use by Thursday': '2026-12-03',
    "don't know": 'unknown',
    '': 'unknown',
    'Not sure': 'unknown',
    'banana': 'error',
    '31 February': 'error',
  };
  for (const [said, want] of Object.entries(cases)) {
    assert.strictEqual(eat(said), want, `"${said}"`);
  }
});

const remind = (t, eatBy = '2026-12-04') => {
  const r = F.resolveReminder(D.parseRemind(t, NOW), D.fromLocal(eatBy), NOW, slots, config);
  return r.remindFrom ? `${D.toDayTime(r.remindFrom)}${r.exact ? ' exact' : ''}` : 'none';
};

test('remind phrases', () => {
  const cases = {
    '': '2026-12-03T00:00',
    "don't know": '2026-12-03T00:00',
    'the day before': '2026-12-03T00:00',
    'Day before.': '2026-12-03T00:00',
    '2 days before': '2026-12-02T00:00',
    'two days before': '2026-12-02T00:00',
    'the night before': '2026-12-03T17:00',
    'on the day': '2026-12-04T00:00',
    'same day': '2026-12-04T00:00',
    'Thursday': '2026-12-03T00:00',
    'Thursday lunch': '2026-12-03T12:00',
    'Thursday at dinner time': '2026-12-03T17:00',
    'Thursday evening': '2026-12-03T17:00',
    'Thursday at 6pm': '2026-12-03T18:00 exact',
    'Thursday 6 PM': '2026-12-03T18:00 exact',
    'Thursday at 18:30': '2026-12-03T18:30 exact',
    'thursday at 6': '2026-12-03T18:00 exact',
    'Thursday morning': '2026-12-03T08:00 exact',
    'tomorrow': '2026-12-02T00:00',
    'tomorrow lunchtime': '2026-12-02T12:00',
    'tonight': '2026-12-01T17:00',
    'this evening': '2026-12-01T17:00',
    'lunch': '2026-12-01T12:00',
    'at 3pm': '2026-12-01T15:00 exact',
    'today': '2026-12-01T10:00',
    'now': '2026-12-01T10:00',
    'remind me Thursday': '2026-12-03T00:00',
    'never': 'none',
    'no': 'none',
    "don't remind me": 'none',
    'Saturday': '2026-12-04T00:00', // after the eat-by date: moved to the day
    'banana': '2026-12-03T00:00', // not understood: the usual
  };
  for (const [said, want] of Object.entries(cases)) {
    assert.strictEqual(remind(said), want, `"${said}"`);
  }
});

test('reminders that have already passed start from now', () => {
  // eat by today, remind the day before (yesterday) -> from now
  assert.strictEqual(remind('the day before', '2026-12-01'), '2026-12-01T10:00');
  const late = new Date(2026, 11, 1, 15, 0);
  const r = F.resolveReminder(D.parseRemind('lunch', late), D.fromLocal('2026-12-04'), late, slots, config);
  assert.strictEqual(D.toDayTime(r.remindFrom), '2026-12-02T12:00');
});

test('next reminder labels', () => {
  const make = (eatBy, rem) => F.createItem({ food: 'the hummus', eatBy, remind: rem }, NOW, config).item;
  const label = item => F.reminderLabel(F.nextReminder(item, NOW, slots), NOW);
  assert.strictEqual(label(make('Friday', 'the day before')), 'Thursday at lunchtime');
  assert.strictEqual(label(make('Friday', 'Thursday at 6pm')), 'Thursday at 6pm');
  assert.strictEqual(label(make('Friday', 'tonight')), 'today at dinner time');
  assert.strictEqual(label(make('today', '')), 'today at lunchtime');
  assert.strictEqual(make('Friday', '').name, 'Hummus');
});

test('what Siri says back', () => {
  const r = F.createItem({ food: 'hummus', eatBy: 'Friday', remind: 'the day before' }, NOW, config);
  assert.strictEqual(
    M.added(r.item, r.notes, NOW, slots),
    "Added hummus. Eat it by Friday 4 December. I'll remind you from Thursday at lunchtime.",
  );
  const t = F.createItem({ food: 'Chicken', eatBy: 'tomorrow', remind: 'tonight' }, NOW, config);
  assert.strictEqual(M.added(t.item, t.notes, NOW, slots), "Added chicken. Eat it by tomorrow. I'll remind you from today at dinner time.");
  const u = F.createItem({ food: 'Cream', eatBy: "don't know", remind: '' }, NOW, config);
  assert.match(M.added(u.item, u.notes, NOW, slots), /Eat it by Friday 4 December\..*I've guessed 3 days\./);
  const bad = F.createItem({ food: 'Cream', eatBy: 'banana', remind: '' }, NOW, config);
  assert.match(bad.error, /didn't understand "banana"/);
});

test('reminder wording groups by day', () => {
  const items = [
    { name: 'Hummus', eatBy: '2026-12-01' },
    { name: 'Cream', eatBy: '2026-12-01' },
    { name: 'Chicken', eatBy: '2026-12-02' },
    { name: 'Milk', eatBy: '2026-11-30' },
  ];
  const m = M.reminder(items, NOW);
  assert.strictEqual(m.speech, 'Food reminder. Eat today: cream and hummus. Eat by tomorrow: chicken. Gone past its date: milk.');
  assert.strictEqual(m.body, 'Eat today: Cream, Hummus\nEat by tomorrow: Chicken\nPast its date: Milk');
  assert.strictEqual(m.title, '4 things to eat up');
});

test('finding food by name', () => {
  const items = [
    { id: '1', name: 'Hummus', eatBy: '2026-12-04' },
    { id: '2', name: 'Grapes', eatBy: '2026-12-05' },
    { id: '3', name: 'Ham', eatBy: '2026-12-02' },
    { id: '4', name: 'Ham', eatBy: '2026-12-06' },
    { id: '5', name: 'Leftover lasagne', eatBy: '2026-12-03' },
  ];
  assert.strictEqual(F.findItem(items, 'the hummus')?.id, '1');
  assert.strictEqual(F.findItem(items, 'grape')?.id, '2');
  assert.strictEqual(F.findItem(items, 'ham')?.id, '3');
  assert.strictEqual(F.findItem(items, 'lasagne')?.id, '5');
  assert.strictEqual(F.findItem(items, 'the leftover lasagne.')?.id, '5');
  assert.strictEqual(F.findItem(items, 'cheese'), undefined);
});

test('due at meals: past food is mentioned once', () => {
  const items = [
    { name: 'Milk', eatBy: '2026-11-30', remindFrom: '2026-11-29T00:00', pastAnnounced: false },
    { name: 'Jam', eatBy: '2026-11-30', remindFrom: '2026-11-29T00:00', pastAnnounced: true },
    { name: 'Hummus', eatBy: '2026-12-04', remindFrom: '2026-12-03T00:00' },
    { name: 'Cream', eatBy: '2026-12-01', remindFrom: null },
  ];
  assert.deepStrictEqual(F.dueAtMeal(items, NOW, slots).map(i => i.name), ['Milk']);
});

test('meal reminders follow the meal time if it changes later', () => {
  const item = F.createItem({ food: 'Lasagne', eatBy: 'Friday', remind: 'Thursday lunch' }, NOW, config).item;
  assert.strictEqual(item.slot, 'lunch');
  const later = F.mealSlots({ lunchTime: '13:15', dinnerTime: '18:00' });
  assert.strictEqual(D.toDayTime(F.nextReminder(item, NOW, later).at), '2026-12-03T13:15');
  const thursday1pm = new Date(2026, 11, 3, 13, 0);
  assert.strictEqual(F.dueAtMeal([item], thursday1pm, later).length, 0);
  assert.strictEqual(F.dueAtMeal([item], thursday1pm, slots).length, 1);
});
