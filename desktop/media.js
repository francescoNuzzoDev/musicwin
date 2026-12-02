// Runs MusicWin.Media.exe (see ../media-helper) and turns its JSON lines into callbacks.
// The helper sees every app that Windows lists in its media flyout: Spotify, browsers,
// Media Player, VLC, foobar2000, Apple Music... It is restarted if it ever exits.
const { spawn } = require('child_process');
const fs = require('fs');
const readline = require('readline');

function createMedia({ exePath, onState, onArt }) {
  let proc = null;
  let stopped = false;
  let failures = 0;

  function start() {
    if (stopped) return;
    if (!fs.existsSync(exePath)) {
      console.error('media helper not found:', exePath);
      return;
    }
    const startedAt = Date.now();
    proc = spawn(exePath, [], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    proc.stdin.on('error', () => {});
    readline.createInterface({ input: proc.stdout }).on('line', (line) => {
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        return;
      }
      if (msg.type === 'state') onState(msg);
      else if (msg.type === 'art') onArt(msg);
      else if (msg.type === 'error') console.error('media helper:', msg.message);
    });
    proc.stderr.on('data', (d) => console.error('[media]', d.toString().trim()));
    proc.on('exit', () => {
      proc = null;
      if (stopped) return;
      // A helper that ran for a while is restarted at once; one that keeps failing, less and less often
      failures = Date.now() - startedAt > 60000 ? 0 : failures + 1;
      setTimeout(start, Math.min(30000, 500 * 2 ** failures));
    });
  }

  function send(cmd) {
    if (proc && proc.stdin.writable) proc.stdin.write(`${JSON.stringify(cmd)}\n`);
  }

  start();
  return {
    send,
    pid: () => proc?.pid,
    stop() {
      stopped = true;
      if (proc) {
        proc.stdin.end();
        proc.kill();
      }
    },
  };
}

module.exports = { createMedia };
