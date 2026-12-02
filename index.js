'use strict';
// Food Tracker for Homebridge. No build step needed.
//
// Say what food you opened and when it needs eating. At lunch and dinner it reminds you:
// out loud on the kitchen HomePod if someone's home, or on your phones if not.

const os = require('os');
const path = require('path');
const D = require('./lib/dates');
const F = require('./lib/food');
const M = require('./lib/messages');
const { Store } = require('./lib/store');
const { Speaker } = require('./lib/speaker');
const { sendNtfy } = require('./lib/notify');
const { startServer } = require('./lib/server');
const { version } = require('./package.json');

const PLUGIN_NAME = 'homebridge-food-tracker';
const PLATFORM_NAME = 'FoodTracker';
const LATE_LIMIT_MS = 15 * 60_000; // after a restart, still send a reminder up to 15 minutes late
const SENSOR_ON_MS = 60_000;

class FoodTrackerPlatform {
  constructor(log, config, api) {
    this.log = log;
    this.config = config || {};
    this.api = api;
    this.cached = new Map();
    this.timers = [];
    api.on('didFinishLaunching', () => this.start());
    api.on('shutdown', () => this.stop());
  }

  configureAccessory(accessory) {
    this.cached.set(accessory.UUID, accessory);
  }

  // ---------- start-up ----------

  start() {
    const c = this.config;
    this.slots = F.mealSlots(c);
    this.port = Number(c.port) || 8587;
    this.store = new Store(path.join(this.api.user.storagePath(), 'food-tracker.json'));
    this.speaker = new Speaker(this.log, {
      dir: path.join(this.api.user.storagePath(), 'food-tracker'),
      enabled: c.speakerEnabled !== false,
      speaker: c.speakerName || 'Kitchen',
      voice: c.voice || 'en_GB-cori-medium',
      volume: c.speakerVolume,
    });

    this.setupAccessories();
    this.server = startServer({ port: this.port, apiKey: c.apiKey || '', app: this, log: this.log });

    this.log.info(`Food Tracker v${version} starting.`);
    this.log.info(
      this.slots.length
        ? `Reminders at ${this.slots.map(s => `${s.id} ${D.clockLabel(D.at(new Date(), s.clock))}`).join(' and ')}.`
        : 'No meal times set, so no meal reminders.',
    );
    this.log.info(`List page: ${this.pageUrl()}`);
    if (!c.ntfyTopic) {
      this.log.info(`Phone alerts: no ntfy topic set, so when nobody's home only the "${this.sensorName}" sensor goes off.`);
    }
    this.log.info(`${this.store.items.length} food item(s) on the list. Someone home: ${this.store.data.someoneHome ? 'yes' : 'no'}.`);

    void this.speaker.init();
    this.tick();
    this.timers.push(setInterval(() => this.tick(), 20_000));
  }

  stop() {
    this.timers.forEach(t => clearInterval(t));
    this.server?.close();
  }

  pageUrl() {
    const host = `${os.hostname()}.local`;
    return `http://${host}:${this.port}/${this.config.apiKey ? '?key=…' : ''}`;
  }

  get homeName() {
    return this.config.homeSwitchName || 'Someone home';
  }

  get sensorName() {
    return this.config.sensorName || 'Food reminder';
  }

  setupAccessories() {
    const { Service, Characteristic, uuid } = this.api.hap;
    const wanted = new Set();

    const make = (id, name, service, model) => {
      const id_ = uuid.generate(`food-tracker:${id}`);
      wanted.add(id_);
      let acc = this.cached.get(id_);
      if (!acc) {
        acc = new this.api.platformAccessory(name, id_);
        acc.addService(service, name);
        this.api.registerPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, [acc]);
        this.cached.set(id_, acc);
      }
      acc.getService(Service.AccessoryInformation)
        ?.setCharacteristic(Characteristic.Manufacturer, 'Food Tracker')
        .setCharacteristic(Characteristic.Model, model)
        .setCharacteristic(Characteristic.SerialNumber, id_.slice(0, 8))
        .setCharacteristic(Characteristic.FirmwareRevision, version);
      return acc.getService(service);
    };

    // A switch that Home app automations turn on when people arrive, and off when everyone leaves.
    this.homeService = make('someone-home', this.homeName, Service.Switch, 'Someone home switch');
    this.homeService
      .getCharacteristic(Characteristic.On)
      .onGet(() => this.store.data.someoneHome)
      .onSet(value => {
        const on = Boolean(value);
        if (on !== this.store.data.someoneHome) {
          this.store.data.someoneHome = on;
          this.store.save();
          this.log.info(on ? 'Someone is home: reminders will be spoken in the kitchen.' : 'Nobody home: reminders will go to phones.');
        }
      });
    this.homeService.updateCharacteristic(Characteristic.On, this.store.data.someoneHome);

    // A sensor that goes off when a reminder goes to phones, so Home can send a notification.
    this.sensorService = make('reminder-sensor', this.sensorName, Service.MotionSensor, 'Reminder sensor');
    this.sensorService.updateCharacteristic(Characteristic.MotionDetected, false);

    for (const [id, acc] of this.cached) {
      if (!wanted.has(id)) {
        this.api.unregisterPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, [acc]);
        this.cached.delete(id);
      }
    }
  }

  pulseSensor() {
    const C = this.api.hap.Characteristic.MotionDetected;
    this.sensorService.updateCharacteristic(C, true);
    clearTimeout(this.sensorTimer);
    this.sensorTimer = setTimeout(() => this.sensorService.updateCharacteristic(C, false), SENSOR_ON_MS);
  }

  // ---------- the clock ----------

  tick() {
    const now = new Date();
    const today = D.toDay(now);
    const store = this.store;
    let changed = false;

    // Tidy up: food that went past its date a few days ago drops off the list.
    const keep = Math.max(1, Number(this.config.keepPastDays ?? 3) || 3);
    const before = store.items.length;
    store.data.items = store.items.filter(i => F.daysLeft(i, now) >= -keep);
    if (store.items.length !== before) {
      this.log.info(`Took ${before - store.items.length} old item(s) off the list.`);
      changed = true;
    }

    // Reminders set for an exact time, like "Thursday at 6pm".
    const exact = store.items.filter(i => i.exact && !i.exactSent && i.remindFrom && D.fromLocal(i.remindFrom) <= now);
    if (exact.length) {
      exact.forEach(i => (i.exactSent = true));
      changed = true;
      const fresh = exact.filter(i => now - D.fromLocal(i.remindFrom) < LATE_LIMIT_MS);
      if (fresh.length) {
        void this.deliver(fresh, 'timed reminder');
      }
    }

    // Lunch and dinner.
    for (const slot of this.slots) {
      const when = D.at(now, slot.clock);
      if (now >= when && store.data.lastMeals[slot.id] !== today) {
        store.data.lastMeals[slot.id] = today;
        changed = true;
        if (now - when < LATE_LIMIT_MS) {
          this.mealReminder(slot, now);
        }
      }
    }
    if (changed) {
      store.save();
    }
  }

  mealReminder(slot, now) {
    const due = F.dueAtMeal(this.store.items, now, this.slots);
    if (due.length === 0) {
      this.log.debug(`${slot.id}: nothing to remind about.`);
      return;
    }
    due.filter(i => F.daysLeft(i, now) < 0).forEach(i => (i.pastAnnounced = true));
    void this.deliver(due, slot.id);
  }

  /** Says it in the kitchen if someone's home, otherwise sends it to phones. */
  async deliver(items, why) {
    const now = new Date();
    const msg = M.reminder(items, now);
    let spoken = false;
    if (this.store.data.someoneHome) {
      if (this.speaker.ready) {
        try {
          await this.speaker.say(msg.speech);
          spoken = true;
          this.log.info(`Said on "${this.speaker.speaker}" (${why}): ${msg.speech}`);
        } catch (err) {
          this.log.warn(`Couldn't speak on "${this.speaker.speaker}": ${err.message || err}. Sending to phones instead.`);
        }
      } else if (this.speaker.enabled) {
        this.log.warn(`Speaker not ready (${this.speaker.status}). Sending to phones instead.`);
      }
    }
    if (!spoken || this.config.alsoNotifyWhenHome) {
      await this.toPhones(msg, why);
    }
    return { spoken, message: msg.speech };
  }

  async toPhones(msg, why) {
    this.pulseSensor();
    if (!this.config.ntfyTopic) {
      this.log.info(`Sent to phones via the "${this.sensorName}" sensor (${why}): ${msg.body.replace(/\n/g, '; ')}`);
      return;
    }
    try {
      await sendNtfy(
        { server: this.config.ntfyServer, topic: this.config.ntfyTopic, token: this.config.ntfyToken },
        { title: msg.title, body: msg.body, click: this.config.ntfyClickUrl || undefined },
      );
      this.log.info(`Sent to phones (${why}): ${msg.body.replace(/\n/g, '; ')}`);
    } catch (err) {
      this.log.warn(`Couldn't send to ntfy: ${err.message || err}. The "${this.sensorName}" sensor still went off.`);
    }
  }

  // ---------- used by the web server ----------

  addFood(said) {
    const now = new Date();
    const r = F.createItem(said, now, this.config);
    if (r.error) {
      return { ok: false, message: r.error };
    }
    this.store.add(r.item);
    const message = M.added(r.item, r.notes, now, this.slots);
    this.log.info(`Added: ${r.item.name}, eat by ${r.item.eatBy}. ${message}`);
    return { ok: true, message, item: this.forApi(r.item, now) };
  }

  removeFood(id) {
    const gone = this.store.remove(id);
    if (!gone) {
      return { ok: false, message: 'Not on the list.' };
    }
    this.log.info(`Off the list: ${gone.name}.`);
    return { ok: true, message: `Taken ${M.lower(gone.name)} off the list.` };
  }

  eaten(name) {
    if (!String(name || '').trim()) {
      return { ok: false, message: "I didn't catch what you finished." };
    }
    const item = F.findItem(this.store.items, name);
    if (!item) {
      const names = this.store.items.map(i => i.name);
      return {
        ok: false,
        message: names.length
          ? `I couldn't find ${String(name).trim()} on the list. It has ${M.joinNames(names.map(M.lower))}.`
          : 'The food list is empty.',
      };
    }
    this.store.remove(item.id);
    this.log.info(`Eaten: ${item.name}.`);
    return { ok: true, message: `Nice. Taken ${M.lower(item.name)} off the list.` };
  }

  listSentence() {
    return M.list(this.store.items, new Date());
  }

  forApi(item, now) {
    const left = F.daysLeft(item, now);
    const next = F.nextReminder(item, now, this.slots);
    return {
      ...item,
      daysLeft: left,
      eatByLabel: D.dayLabel(D.fromLocal(item.eatBy), now, { full: left > 6 || left < -1 }),
      nextReminder: next ? D.toDayTime(next.at) : null,
      nextReminderLabel: F.reminderLabel(next, now) || null,
    };
  }

  itemsForApi() {
    const now = new Date();
    return [...this.store.items]
      .sort((a, b) => a.eatBy.localeCompare(b.eatBy) || a.name.localeCompare(b.name))
      .map(i => this.forApi(i, now));
  }

  status() {
    const now = new Date();
    return {
      version,
      someoneHome: this.store.data.someoneHome,
      meals: this.slots.map(s => ({ id: s.id, time: `${String(s.clock.h).padStart(2, '0')}:${String(s.clock.m).padStart(2, '0')}`, label: D.clockLabel(D.at(now, s.clock)) })),
      speaker: { name: this.speaker.speaker, status: this.speaker.status, detail: this.speaker.detail },
      phones: this.config.ntfyTopic ? 'ntfy' : 'home-sensor',
      count: this.store.items.length,
    };
  }

  async speakers() {
    try {
      return { ok: true, speakers: await this.speaker.list() };
    } catch (err) {
      return { ok: false, message: String(err.message || err), speakers: [] };
    }
  }

  async remindNow() {
    const now = new Date();
    const due = F.dueAtMeal(this.store.items, now, this.slots);
    if (due.length === 0) {
      return { ok: true, message: 'Nothing needs a reminder right now.' };
    }
    const r = await this.deliver(due, 'sent from the list page');
    return { ok: true, message: r.spoken ? 'Said it in the kitchen.' : 'Sent it to phones.' };
  }

  async testSpeaker() {
    try {
      if (this.speaker.status === 'problem') {
        void this.speaker.init();
        return { ok: true, message: 'Trying the speaker set-up again. Watch the Homebridge log.' };
      }
      await this.speaker.say('Hello from Food Tracker. The kitchen speaker is working.');
      return { ok: true, message: `Spoke on "${this.speaker.speaker}".` };
    } catch (err) {
      return { ok: false, message: String(err.message || err) };
    }
  }
}

module.exports = api => {
  api.registerPlatform(PLATFORM_NAME, FoodTrackerPlatform);
};
