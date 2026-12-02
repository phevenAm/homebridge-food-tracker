'use strict';
// The small web server on the Pi: the list page, the Siri links, and a JSON API.

const fs = require('fs');
const http = require('http');
const path = require('path');

const PAGE = path.join(__dirname, '..', 'public', 'index.html');
const MAX_BODY = 64 * 1024;

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', c => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new Error('Too big'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

/** Reads JSON, form or query values into one object. */
async function readInput(req, url) {
  const input = Object.fromEntries(url.searchParams.entries());
  if (req.method === 'POST' || req.method === 'PUT') {
    const raw = await readBody(req);
    const type = String(req.headers['content-type'] || '');
    if (raw.trim()) {
      if (type.includes('application/x-www-form-urlencoded')) {
        Object.assign(input, Object.fromEntries(new URLSearchParams(raw).entries()));
      } else {
        try {
          const json = JSON.parse(raw);
          if (json && typeof json === 'object') {
            Object.assign(input, json);
          }
        } catch {
          // Plain text body: treat it as the food name.
          input.food = input.food || raw.trim();
        }
      }
    }
  }
  return input;
}

/** Shortcuts users may type different names for the fields. */
function pick(input, ...names) {
  for (const n of names) {
    const found = Object.keys(input).find(k => k.toLowerCase().replace(/[^a-z]/g, '') === n);
    if (found !== undefined && input[found] !== undefined && input[found] !== null) {
      return String(input[found]);
    }
  }
  return '';
}

function send(res, status, type, body) {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(body);
}

const json = (res, status, data) => send(res, status, 'application/json; charset=utf-8', JSON.stringify(data, null, 2));
const text = (res, sentence) => send(res, 200, 'text/plain; charset=utf-8', sentence);

function startServer({ port, apiKey, app, log }) {
  const page = fs.readFileSync(PAGE, 'utf8');

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', 'http://localhost');
    const route = url.pathname.replace(/\/+$/, '') || '/';
    try {
      if (apiKey) {
        const given = url.searchParams.get('key') || req.headers['x-api-key'];
        if (given !== apiKey) {
          return json(res, 401, { error: 'Add ?key=YOUR_KEY to the link' });
        }
      }

      // ----- the list page -----
      if (req.method === 'GET' && (route === '/' || route === '/index.html')) {
        return send(res, 200, 'text/html; charset=utf-8', page);
      }

      // ----- Siri / Shortcuts: plain sentences -----
      if (route === '/siri/add') {
        const input = await readInput(req, url);
        const r = app.addFood({
          food: pick(input, 'food', 'name', 'item', 'what'),
          eatBy: pick(input, 'eatby', 'by', 'useby', 'expires', 'date', 'when'),
          remind: pick(input, 'remind', 'reminder', 'remindme', 'alert'),
        });
        return text(res, r.message);
      }
      if (route === '/siri/eaten') {
        const input = await readInput(req, url);
        return text(res, app.eaten(pick(input, 'food', 'name', 'item', 'what')).message);
      }
      if (route === '/siri/list') {
        return text(res, app.listSentence());
      }

      // ----- JSON API for the page and anything else -----
      if (route === '/api' && req.method === 'GET') {
        return json(res, 200, {
          links: {
            'GET /': 'The list page',
            'POST /siri/add': 'Add food. JSON { food, eatBy, remind }. Replies with a sentence.',
            'POST /siri/eaten': 'Take food off the list by name. JSON { food }. Replies with a sentence.',
            'GET /siri/list': 'What needs eating, as a sentence',
            'GET /api/food': 'The list as JSON',
            'POST /api/food': 'Add food. JSON { food, eatBy, remind }',
            'DELETE /api/food/{id}': 'Take food off the list',
            'GET /api/status': 'Reminder times, who is home, speaker status',
            'GET /api/speakers': 'AirPlay speakers found on the network',
            'POST /api/remind-now': 'Send a reminder now for anything due',
            'POST /api/test-speaker': 'Say a test sentence on the HomePod',
          },
        });
      }
      if (route === '/api/food' && req.method === 'GET') {
        return json(res, 200, { items: app.itemsForApi() });
      }
      if (route === '/api/food' && req.method === 'POST') {
        const input = await readInput(req, url);
        const r = app.addFood({
          food: pick(input, 'food', 'name', 'item'),
          eatBy: pick(input, 'eatby', 'by', 'useby', 'date'),
          remind: pick(input, 'remind', 'reminder'),
        });
        return json(res, r.ok ? 200 : 400, r);
      }
      const one = /^\/api\/food\/([a-f0-9]+)$/.exec(route);
      if (one && req.method === 'DELETE') {
        const r = app.removeFood(one[1]);
        return json(res, r.ok ? 200 : 404, r);
      }
      if (route === '/api/status' && req.method === 'GET') {
        return json(res, 200, app.status());
      }
      if (route === '/api/speakers' && req.method === 'GET') {
        return json(res, 200, await app.speakers());
      }
      if (route === '/api/remind-now' && req.method === 'POST') {
        return json(res, 200, await app.remindNow());
      }
      if (route === '/api/test-speaker' && req.method === 'POST') {
        const r = await app.testSpeaker();
        return json(res, r.ok ? 200 : 500, r);
      }
      return json(res, 404, { error: 'Not found. See /api for the list of links.' });
    } catch (err) {
      log.warn(`Web request ${req.method} ${route} failed: ${err.message || err}`);
      if (route.startsWith('/siri/')) {
        return text(res, 'Sorry, the food list had a problem. Check the Homebridge log.');
      }
      return json(res, 500, { error: String(err.message || err) });
    }
  });

  server.on('error', err => {
    log.error(`Couldn't start the web page on port ${port}: ${err.message}. Pick another port in the settings.`);
  });
  server.listen(port);
  return server;
}

module.exports = { startServer };
