'use strict';
// Saves the food list to a small JSON file in the Homebridge folder,
// so it survives restarts.

const fs = require('fs');
const path = require('path');

class Store {
  constructor(file) {
    this.file = file;
    this.data = { items: [], lastMeals: {}, someoneHome: true };
    this.load();
  }

  load() {
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      this.data = {
        items: Array.isArray(raw.items) ? raw.items : [],
        lastMeals: raw.lastMeals && typeof raw.lastMeals === 'object' ? raw.lastMeals : {},
        someoneHome: raw.someoneHome !== false,
      };
    } catch (err) {
      if (err.code !== 'ENOENT') {
        // Keep a copy of a broken file rather than losing it.
        try {
          fs.copyFileSync(this.file, `${this.file}.broken`);
        } catch {
          /* ignore */
        }
      }
    }
  }

  save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2));
    fs.renameSync(tmp, this.file);
  }

  get items() {
    return this.data.items;
  }

  add(item) {
    this.data.items.push(item);
    this.save();
  }

  remove(id) {
    const i = this.data.items.findIndex(x => x.id === id);
    if (i < 0) {
      return undefined;
    }
    const [gone] = this.data.items.splice(i, 1);
    this.save();
    return gone;
  }
}

module.exports = { Store };
