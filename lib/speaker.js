'use strict';
// Speaking on the HomePod.
//
// 1. Piper (a free voice that runs on the Pi) turns the words into a sound file.
// 2. pyatv plays that file on the HomePod over AirPlay.
//
// Both are Python tools. The first time it runs, the plugin installs them into
// its own Python folder inside the Homebridge folder. Nothing else on the Pi changes.

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const SPEAK_PY = path.join(__dirname, 'speak.py');

/** Runs a command. Resolves { code, stdout, stderr }. */
function run(cmd, args, { input, timeoutMs = 60_000, cwd } = {}) {
  return new Promise(resolve => {
    let stdout = '';
    let stderr = '';
    let done = false;
    let child;
    try {
      child = spawn(cmd, args, { cwd, env: { ...process.env, PYTHONUNBUFFERED: '1' } });
    } catch (err) {
      resolve({ code: -1, stdout, stderr: String(err.message || err) });
      return;
    }
    const timer = setTimeout(() => {
      if (!done) {
        child.kill('SIGKILL');
        stderr += `\nTimed out after ${Math.round(timeoutMs / 1000)}s`;
      }
    }, timeoutMs);
    child.stdout.on('data', d => (stdout += d));
    child.stderr.on('data', d => (stderr += d));
    child.on('error', err => {
      stderr += String(err.message || err);
    });
    child.on('close', code => {
      done = true;
      clearTimeout(timer);
      resolve({ code: code ?? -1, stdout, stderr });
    });
    if (input !== undefined) {
      child.stdin.on('error', () => undefined);
      child.stdin.end(input);
    }
  });
}

function lastLine(text) {
  const lines = String(text || '').trim().split('\n').map(l => l.trim()).filter(Boolean);
  return lines[lines.length - 1] || 'no details';
}

class Speaker {
  /**
   * @param log Homebridge log
   * @param opts { dir, speaker, voice, volume, enabled }
   */
  constructor(log, opts) {
    this.log = log;
    this.dir = opts.dir;
    this.speaker = opts.speaker || 'Kitchen';
    this.voice = opts.voice || 'en_GB-cori-medium';
    this.volume = opts.volume;
    this.enabled = opts.enabled !== false;
    this.venv = path.join(this.dir, 'venv');
    this.python = path.join(this.venv, 'bin', 'python');
    this.voices = path.join(this.dir, 'voices');
    this.engine = undefined; // 'piper' or 'espeak-ng'
    this.status = this.enabled ? 'starting' : 'off';
    this.detail = this.enabled ? '' : 'Turned off in settings';
    this.queue = Promise.resolve();
  }

  get ready() {
    return this.status === 'ready';
  }

  setStatus(status, detail) {
    this.status = status;
    this.detail = detail || '';
  }

  /** Checks the tools are there, and installs them if not. Safe to call again. */
  async init() {
    if (!this.enabled) {
      return;
    }
    if (this.status === 'setting-up') {
      return;
    }
    try {
      fs.mkdirSync(this.dir, { recursive: true });
      if (await this.check()) {
        this.setStatus('ready', `${this.speaker}, ${this.engine === 'piper' ? this.voice : 'espeak-ng voice'}`);
        this.log.info(`Speaker ready: "${this.speaker}" (${this.detail.split(', ')[1]}).`);
        return;
      }
      await this.setup();
    } catch (err) {
      this.setStatus('problem', String(err.message || err));
      this.log.error(`Speaker set-up stopped: ${this.detail}`);
    }
  }

  async hasModule(name) {
    if (!fs.existsSync(this.python)) {
      return false;
    }
    const r = await run(this.python, ['-c', `import ${name}`], { timeoutMs: 60_000 });
    return r.code === 0;
  }

  voiceFile() {
    return path.join(this.voices, `${this.voice}.onnx`);
  }

  async hasEspeak() {
    const r = await run('espeak-ng', ['--version'], { timeoutMs: 10_000 });
    return r.code === 0;
  }

  /** True if everything needed is already installed. */
  async check() {
    if (!(await this.hasModule('pyatv'))) {
      return false;
    }
    if ((await this.hasModule('piper')) && fs.existsSync(this.voiceFile())) {
      this.engine = 'piper';
      return true;
    }
    if ((await this.hasModule('piper')) === false && (await this.hasEspeak()) && fs.existsSync(path.join(this.dir, 'no-piper'))) {
      this.engine = 'espeak-ng';
      return true;
    }
    return false;
  }

  async setup() {
    this.setStatus('setting-up', 'Installing the speaker tools (one-off)');
    this.log.info('Speaker set-up: this happens once and can take 5 to 15 minutes on a Pi. Homebridge keeps working meanwhile.');

    if (!fs.existsSync(this.python)) {
      this.log.info('Speaker set-up 1 of 3: making a Python folder for the speaker tools…');
      const r = await run('python3', ['-m', 'venv', this.venv], { timeoutMs: 5 * 60_000 });
      if (r.code !== 0) {
        fs.rmSync(this.venv, { recursive: true, force: true });
        throw new Error(
          `Couldn't make the Python folder (${lastLine(r.stderr)}). ` +
            'Run this once in the Homebridge Terminal, then restart Homebridge: sudo apt-get install -y python3-venv',
        );
      }
    }

    if (!(await this.hasModule('pyatv'))) {
      this.log.info('Speaker set-up 2 of 3: installing pyatv, which plays sound on the HomePod…');
      const r = await run(this.python, ['-m', 'pip', 'install', '--disable-pip-version-check', 'pyatv'], { timeoutMs: 30 * 60_000 });
      if (r.code !== 0) {
        throw new Error(`Couldn't install pyatv: ${lastLine(r.stderr)}`);
      }
    }

    if (!(await this.hasModule('piper'))) {
      this.log.info('Speaker set-up 2 of 3: installing Piper, the voice…');
      const r = await run(this.python, ['-m', 'pip', 'install', '--disable-pip-version-check', 'piper-tts'], { timeoutMs: 30 * 60_000 });
      if (r.code !== 0) {
        // Piper needs a 64-bit Pi. Fall back to the simpler espeak-ng voice.
        this.log.warn(`Couldn't install Piper (${lastLine(r.stderr)}). Piper needs a 64-bit Pi.`);
        if (await this.hasEspeak()) {
          fs.writeFileSync(path.join(this.dir, 'no-piper'), 'Piper would not install; using espeak-ng.\n');
          this.engine = 'espeak-ng';
          this.setStatus('ready', `${this.speaker}, espeak-ng voice`);
          this.log.info(`Speaker ready: "${this.speaker}" with the basic espeak-ng voice.`);
          return;
        }
        throw new Error(
          'No voice available. Run this once in the Homebridge Terminal, then restart Homebridge: sudo apt-get install -y espeak-ng',
        );
      }
    }

    if (!fs.existsSync(this.voiceFile())) {
      this.log.info(`Speaker set-up 3 of 3: downloading the ${this.voice} voice…`);
      fs.mkdirSync(this.voices, { recursive: true });
      const r = await run(this.python, ['-m', 'piper.download_voices', this.voice, '--data-dir', this.voices], {
        timeoutMs: 10 * 60_000,
      });
      if (r.code !== 0 || !fs.existsSync(this.voiceFile())) {
        throw new Error(`Couldn't download the voice "${this.voice}": ${lastLine(r.stderr)}`);
      }
    }

    this.engine = 'piper';
    this.setStatus('ready', `${this.speaker}, ${this.voice}`);
    this.log.info(`Speaker set-up done. Ready to speak on "${this.speaker}".`);
  }

  /** Makes the sound file. */
  async makeAudio(text, file) {
    const clean = String(text).replace(/\s+/g, ' ').trim();
    let r;
    if (this.engine === 'piper') {
      r = await run(this.python, ['-m', 'piper', '-m', this.voice, '--data-dir', this.voices, '-f', file], {
        input: clean + '\n',
        timeoutMs: 120_000,
      });
    } else {
      r = await run('espeak-ng', ['-v', 'en-gb', '-s', '150', '-w', file, clean], { timeoutMs: 60_000 });
    }
    if (r.code !== 0 || !fs.existsSync(file)) {
      throw new Error(`Couldn't make the speech: ${lastLine(r.stderr)}`);
    }
  }

  /** Says the text on the HomePod. Rejects if it couldn't. One at a time. */
  say(text) {
    const job = this.queue.then(() => this.sayNow(text));
    this.queue = job.catch(() => undefined);
    return job;
  }

  async sayNow(text) {
    if (!this.ready) {
      throw new Error(`Speaker not ready (${this.status}${this.detail ? ': ' + this.detail : ''})`);
    }
    const file = path.join(this.dir, 'speech.wav');
    fs.rmSync(file, { force: true });
    await this.makeAudio(text, file);
    const args = [SPEAK_PY, '--speaker', this.speaker, '--file', file];
    if (this.volume !== undefined && this.volume !== null && this.volume !== '') {
      args.push('--volume', String(this.volume));
    }
    const r = await run(this.python, args, { timeoutMs: 120_000 });
    if (r.code !== 0) {
      throw new Error(lastLine(r.stderr));
    }
  }

  /** Lists AirPlay speakers on the network: [{ name, address, model }]. */
  async list() {
    if (!(await this.hasModule('pyatv'))) {
      throw new Error('The speaker tools are not installed yet');
    }
    const r = await run(this.python, [SPEAK_PY, '--list'], { timeoutMs: 60_000 });
    if (r.code !== 0) {
      throw new Error(lastLine(r.stderr));
    }
    return JSON.parse(r.stdout.trim() || '[]');
  }
}

module.exports = { Speaker, run };
