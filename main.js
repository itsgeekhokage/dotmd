const { app, BrowserWindow, ipcMain, dialog, screen, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const fsp = require('fs/promises');

let mainWindow;

function createWindow() {
  const primary = screen.getPrimaryDisplay();
  const { width, height } = primary.workAreaSize;

  mainWindow = new BrowserWindow({
    width,
    height,
    minWidth: 800,
    minHeight: 500,
    x: 0,
    y: 0,
    backgroundColor: '#1e1e1e',
    title: 'MD Reader',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  // Force maximize after creation in case the above is ignored.
  mainWindow.maximize();
  mainWindow.focus();

  mainWindow.loadFile('index.html');
  if (process.argv.includes('--dev')) {
    mainWindow.webContents.openDevTools();
  }

  // Open external links in the OS default browser; block in-window navigation.
  mainWindow.webContents.on('will-navigate', (e, url) => {
    if (url && !url.startsWith('file://')) {
      e.preventDefault();
      shell.openExternal(url);
    }
  });
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url && !url.startsWith('file://')) shell.openExternal(url);
    return { action: 'deny' };
  });

  // Zoom controls
  ipcMain.handle('win:zoomIn', () => {
    const lvl = mainWindow.webContents.getZoomLevel();
    mainWindow.webContents.setZoomLevel(Math.min(5, lvl + 0.5));
  });
  ipcMain.handle('win:zoomOut', () => {
    const lvl = mainWindow.webContents.getZoomLevel();
    mainWindow.webContents.setZoomLevel(Math.max(-3, lvl - 0.5));
  });
  ipcMain.handle('win:zoomReset', () => {
    mainWindow.webContents.setZoomLevel(0);
  });
  ipcMain.handle('shell:openExternal', (e, url) => {
    if (url && /^https?:\/\//i.test(url)) shell.openExternal(url);
  });
}

app.whenReady().then(createWindow);

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});

// IPC: open folder dialog
ipcMain.handle('dialog:openFolder', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    properties: ['openDirectory']
  });
  if (result.canceled) return null;
  return result.filePaths[0];
});

// Recursively build a tree of the folder, skipping ignored dirs.
const IGNORED = new Set(['node_modules', '.git', 'dist', 'build', '.next', '__pycache__']);
const MAX_DEPTH = 15;

async function buildTree(dirPath, baseDepth = 0) {
  if (baseDepth > MAX_DEPTH) return [];
  let entries = [];
  try {
    entries = await fsp.readdir(dirPath, { withFileTypes: true });
  } catch (e) {
    return [];
  }
  // sort: directories first, then alphabetical, case-insensitive
  entries.sort((a, b) => {
    const aDir = a.isDirectory();
    const bDir = b.isDirectory();
    if (aDir !== bDir) return aDir ? -1 : 1;
    return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
  });

  const nodes = [];
  for (const entry of entries) {
    if (IGNORED.has(entry.name)) continue;
    if (entry.name.startsWith('.')) continue;
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      const children = await buildTree(fullPath, baseDepth + 1);
      if (children.length > 0 || true) {
        nodes.push({
          type: 'dir',
          name: entry.name,
          path: fullPath,
          children
        });
      }
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name).toLowerCase();
      if (ext === '.md' || ext === '.markdown') {
        nodes.push({ type: 'file', name: entry.name, path: fullPath, ext });
      }
    }
  }
  return nodes;
}

ipcMain.handle('fs:listFolder', async (evt, folderPath) => {
  if (!folderPath) return null;
  const tree = await buildTree(folderPath);
  return { root: folderPath, tree };
});

ipcMain.handle('fs:readFile', async (evt, filePath) => {
  const content = await fsp.readFile(filePath, 'utf-8');
  return content;
});

ipcMain.handle('fs:writeFile', async (evt, filePath, content) => {
  await fsp.writeFile(filePath, content, 'utf-8');
  return true;
});

ipcMain.handle('fs:stat', async (evt, filePath) => {
  try {
    const stat = await fsp.stat(filePath);
    return { mtime: stat.mtimeMs, size: stat.size };
  } catch (e) {
    return null;
  }
});