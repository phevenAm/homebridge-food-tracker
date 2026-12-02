'use strict';
// Sends a message to phones with ntfy (https://ntfy.sh), a free push app.
// Install the ntfy app on each phone and subscribe to the same topic name.

async function sendNtfy({ server, topic, token }, { title, body, click }) {
  const base = String(server || 'https://ntfy.sh').replace(/\/+$/, '');
  const headers = { 'Content-Type': 'application/json' };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  // JSON publishing keeps any characters in food names safe.
  const message = { topic, title, message: body, tags: ['fork_and_knife'] };
  if (click) {
    message.click = click;
  }
  const res = await fetch(base, {
    method: 'POST',
    headers,
    body: JSON.stringify(message),
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) {
    throw new Error(`ntfy replied HTTP ${res.status}`);
  }
}

module.exports = { sendNtfy };
