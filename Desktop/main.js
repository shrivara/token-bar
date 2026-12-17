const { Worker, isMainThread, parentPort } = require('node:worker_threads');
const path = require('node:path');
const os = require('node:os');

if (!isMainThread) {
  const { scan } = require('./usage');
  parentPort.on('message', ({ home, period, rolling }) => {
    parentPort.postMessage(scan(home, period, rolling));
  });
} else {
  const { app, BrowserWindow, ipcMain, Menu, Tray, nativeImage } = require('electron');
  const smoke = process.argv.includes('--smoke-test');
  let window, tray, worker, quitting = false, busy = false, pending = false;
  let period = 'day', rolling = false;
  const home = smoke ? path.join(app.getPath('temp'), `token-bar-empty-${process.pid}`) : os.homedir();
  function show() { window?.show(); window?.focus(); }
  function updateTray(label) {
    tray.setToolTip(label);
    // Some Linux indicator hosts display the context menu but not tooltips.
    tray.setContextMenu(Menu.buildFromTemplate([
      { label, enabled: false }, { type: 'separator' },
      { label: 'Show Token Bar', click: show }, { label: 'Refresh', click: () => refresh() },
      { type: 'separator' }, { label: 'Quit', click: () => app.quit() }
    ]));
  }
  function refresh() {
    if (busy) { pending = true; return; }
    if (!worker) startWorker();
    busy = true;
    worker.postMessage({ home, period, rolling });
  }
  function startWorker() {
    worker = new Worker(__filename);
    worker.on('message', data => {
      busy = false;
      if (pending) { pending = false; refresh(); return; }
      const total = data.total;
      const amount = `${total.approximate ? '~' : ''}$${total.cost.toFixed(2)}`;
      const hit = Math.round(100 * total.read / (total.input + total.read + total.write || 1));
      updateTray(`Token Bar · ${period} · ${amount} · ${total.input} in / ${total.output} out · ${hit}% hit`);
      window.webContents.send('usage', data);
    });
    worker.on('error', error => {
      console.error(error);
      if (smoke) return app.exit(1);
      busy = pending = false;
      window.webContents.send('failed');
      worker = null;
    });
  }
  if (!smoke && !app.requestSingleInstanceLock()) return app.quit();
  app.on('second-instance', show);
  app.on('before-quit', () => { quitting = true; });
  app.whenReady().then(async () => {
    const icon = nativeImage.createFromPath(path.join(__dirname, '../docs/app-icon.png'));
    if (icon.isEmpty()) throw Error('Missing app icon');
    window = new BrowserWindow({ width: 500, height: 620, minWidth: 390, minHeight: 420,
      show: !smoke, icon, autoHideMenuBar: true,
      webPreferences: { preload: path.join(__dirname, 'preload.js'), sandbox: true, contextIsolation: true } });
    window.setMenu(null);
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', e => e.preventDefault());
    window.on('close', e => {
      if (!quitting) { e.preventDefault(); window.hide(); }
    });
    tray = new Tray(icon.resize({ width: 24, height: 24 }));
    tray.on('click', show);
    updateTray('Token Bar · Scanning…');
    ipcMain.on('refresh', (_, next, relative) => {
      if (!['day', 'week', 'month', 'year'].includes(next)) return;
      period = next;
      rolling = relative === true;
      refresh();
    });
    ipcMain.on('quit', () => app.quit());
    if (smoke) {
      setTimeout(() => app.exit(1), 30000);
      ipcMain.once('rendered', () => app.exit(0));
    }
    await window.loadFile(path.join(__dirname, 'index.html'));
    // A slow initial scan should still finish and render before another poll.
    setInterval(() => { if (!busy) refresh(); }, 60000);
  }).catch(error => { console.error(error); app.exit(1); });
}
