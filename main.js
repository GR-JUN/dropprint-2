const { app, BrowserWindow, ipcMain, dialog, nativeTheme } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const { PDFiumLibrary } = require('@hyzyla/pdfium');
const { PNG } = require('pngjs');

// フォームフィールド付きPDFを印刷すると黒塗りになるPDFium/GPU描画バグの回避策
app.disableHardwareAcceleration();

// WindowsがダークモードだとChromiumがPDF内容を自動反転（白背景→黒）して
// 描画・印刷してしまうことがあるため、OS設定に関わらず常にライトモードで描画する
nativeTheme.themeSource = 'light';

const CONFIG_FILENAME = 'config.json';
const HISTORY_MAX = 5;

function getInstanceDir() {
  return app.isPackaged ? path.dirname(process.execPath) : __dirname;
}

function getConfigPath() {
  return path.join(getInstanceDir(), CONFIG_FILENAME);
}

function makeBoxId() {
  return `box_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
}

function loadConfig() {
  const configPath = getConfigPath();
  try {
    const raw = fs.readFileSync(configPath, 'utf-8');
    const parsed = JSON.parse(raw);
    const boxes = Array.isArray(parsed.boxes) && parsed.boxes.length > 0
      ? parsed.boxes.map((b) => ({ id: b.id || makeBoxId(), printerName: b.printerName || '' }))
      : [{ id: makeBoxId(), printerName: '' }];
    const config = {
      boxes,
      paperSize: 'A4',
      printHistory: Array.isArray(parsed.printHistory) ? parsed.printHistory : [],
      windowBounds: parsed.windowBounds || null
    };
    // 既存ファイルにIDが無かった/boxesが空だった場合、新規生成したIDをすぐ
    // 保存しないと、次にloadConfig()を呼んだ時に別のIDが再生成されて
    // 画面に表示中のボックスIDと食い違ってしまう（保存が効かなくなるバグ）
    if (JSON.stringify(boxes) !== JSON.stringify(parsed.boxes)) {
      saveConfig(config);
    }
    return config;
  } catch (e) {
    const config = { boxes: [{ id: makeBoxId(), printerName: '' }], paperSize: 'A4', printHistory: [], windowBounds: null };
    saveConfig(config);
    return config;
  }
}

function saveConfig(config) {
  const configPath = getConfigPath();
  fs.writeFileSync(configPath, JSON.stringify(config, null, 2), 'utf-8');
}

function saveWindowBounds(bounds) {
  const config = loadConfig();
  config.windowBounds = bounds;
  try {
    saveConfig(config);
  } catch (e) {}
}

let mainWindow;

function createMainWindow() {
  const saved = loadConfig().windowBounds;
  mainWindow = new BrowserWindow({
    width: (saved && saved.width) || 320,
    height: (saved && saved.height) || 720,
    x: saved ? saved.x : undefined,
    y: saved ? saved.y : undefined,
    resizable: true,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  let saveBoundsTimer = null;
  const scheduleSaveBounds = () => {
    clearTimeout(saveBoundsTimer);
    saveBoundsTimer = setTimeout(() => saveWindowBounds(mainWindow.getBounds()), 500);
  };
  mainWindow.on('resize', scheduleSaveBounds);
  mainWindow.on('move', scheduleSaveBounds);
  mainWindow.on('close', () => saveWindowBounds(mainWindow.getBounds()));
}

const gotLock = app.requestSingleInstanceLock();

if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    // [検証用・一時的] --rendertest=<pdfpath> で起動すると、GUI無しでPDFium(WASM)
    // 経由のラスタライズ結果をPNGとして保存して終了する（印刷はしない）
    const rendertestArg = process.argv.find((a) => a.startsWith('--rendertest='));
    if (rendertestArg) {
      const pdfPath = rendertestArg.slice('--rendertest='.length);
      const outDir = getInstanceDir();
      (async () => {
        try {
          const { pages } = await renderPdfToPngPages(pdfPath);
          pages.forEach((p, i) => fs.copyFileSync(p, path.join(outDir, `rendertest-page-${i}.png`)));
          fs.writeFileSync(path.join(outDir, 'rendertest-result.log'), `OK: ${pages.length} pages\n`);
        } catch (err) {
          fs.writeFileSync(path.join(outDir, 'rendertest-result.log'), `ERROR: ${err.stack || err.message}\n`);
        } finally {
          setTimeout(() => app.quit(), 500);
        }
      })();
      return;
    }

    createMainWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}

ipcMain.handle('get-config', () => {
  return loadConfig();
});

ipcMain.handle('get-printers', async () => {
  if (!mainWindow) return [];
  const printers = await mainWindow.webContents.getPrintersAsync();
  return printers.map((p) => ({ name: p.name, displayName: p.displayName, isDefault: p.isDefault }));
});

function saveConfigSafely(config) {
  try {
    saveConfig(config);
    return { ok: true, config };
  } catch (err) {
    return { ok: false, error: 'SAVE_FAILED', message: `設定の保存に失敗しました：${err.message}`, config };
  }
}

ipcMain.handle('add-box', () => {
  const config = loadConfig();
  config.boxes.push({ id: makeBoxId(), printerName: '' });
  return saveConfigSafely(config);
});

ipcMain.handle('remove-box', (event, boxId) => {
  const config = loadConfig();
  config.boxes = config.boxes.filter((b) => b.id !== boxId);
  return saveConfigSafely(config);
});

ipcMain.handle('set-box-printer', (event, boxId, printerName) => {
  const config = loadConfig();
  const box = config.boxes.find((b) => b.id === boxId);
  if (box) box.printerName = printerName;
  return saveConfigSafely(config);
});

ipcMain.handle('choose-file', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    properties: ['openFile'],
    filters: [{ name: 'PDF', extensions: ['pdf'] }]
  });
  if (result.canceled || result.filePaths.length === 0) return null;
  return result.filePaths[0];
});

function appendHistory(config, filename, printerName) {
  const time = new Date().toISOString().slice(0, 19).replace('T', ' ');
  config.printHistory.unshift({ time, filename, printerName });
  config.printHistory = config.printHistory.slice(0, HISTORY_MAX);
}

// PDFiumには「印刷モードでレンダリングする際、ウィジェット(フォームフィールド)注釈を
// 意図的に描画しない」という仕様があり、本文がフィールドとして埋め込まれたPDF
// （帳票生成ツールがよく使う手法）を印刷すると白紙・黒塗りになるバグの原因になる。
// これを回避するため、PDFium(WASM版Node実装)の通常（非印刷）モードでページを
// 画像化してから、その画像を印刷する＝Chromiumの「PDFを直接印刷する」経路を
// 完全に迂回する。
// 【重要】page.render()に colorSpace:'RGBA' を明示指定すると、このライブラリの
// バージョンではdataが常に0バイトになる既知の不具合がある。デフォルト(BGRA)の
// まま使い、PNG化する際にR/Bチャンネルを手動で入れ替えること。
let pdfiumLibraryPromise = null;
function getPdfiumLibrary() {
  if (!pdfiumLibraryPromise) pdfiumLibraryPromise = PDFiumLibrary.init();
  return pdfiumLibraryPromise;
}

async function renderPdfToPngPages(filePath) {
  const library = await getPdfiumLibrary();
  const buff = fs.readFileSync(filePath);
  const document = await library.loadDocument(buff);
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dropprint2-'));
  const pages = [];
  try {
    const pageCount = document.getPageCount();
    for (let i = 0; i < pageCount; i++) {
      const page = document.getPage(i);
      const bitmap = await page.render({ scale: 3 }); // colorSpaceは指定しない(BGRA)
      const src = Buffer.from(bitmap.data);
      const png = new PNG({ width: bitmap.width, height: bitmap.height });
      // BGRA -> RGBA に変換しながらコピー
      for (let px = 0; px < src.length; px += 4) {
        png.data[px] = src[px + 2];
        png.data[px + 1] = src[px + 1];
        png.data[px + 2] = src[px];
        png.data[px + 3] = src[px + 3];
      }
      const outPath = path.join(tempDir, `page-${i}.png`);
      fs.writeFileSync(outPath, PNG.sync.write(png));
      pages.push(outPath);
    }
  } finally {
    document.destroy();
  }
  return { tempDir, pages };
}

function buildPrintHtml(pagePaths) {
  const imgs = pagePaths
    .map((p) => `<div class="page"><img src="file:///${p.replace(/\\/g, '/')}" /></div>`)
    .join('\n');
  return `<!DOCTYPE html>
<html><head><meta charset="UTF-8">
<style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  @page { size: A4; margin: 0; }
  .page { width: 210mm; height: 297mm; page-break-after: always; overflow: hidden; }
  .page:last-child { page-break-after: auto; }
  img { display: block; width: 100%; height: 100%; object-fit: contain; }
</style>
</head><body>${imgs}</body></html>`;
}

function printPdfFile(filePath, deviceName) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let printWin = null;
    let tempDir = null;
    const finish = (fn, arg) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutId);
      if (printWin && !printWin.isDestroyed()) printWin.destroy();
      if (tempDir) fs.rm(tempDir, { recursive: true, force: true }, () => {});
      fn(arg);
    };

    // 印刷サブシステムの初期化待ちなどで応答が返らない場合に備えたタイムアウト
    const timeoutId = setTimeout(() => {
      finish(reject, new Error('印刷がタイムアウトしました'));
    }, 30000);

    renderPdfToPngPages(filePath)
      .then(({ tempDir: dir, pages }) => {
        tempDir = dir;
        const htmlPath = path.join(dir, 'print.html');
        fs.writeFileSync(htmlPath, buildPrintHtml(pages), 'utf-8');

        printWin = new BrowserWindow({ show: false, webPreferences: { sandbox: true } });
        printWin.loadFile(htmlPath).catch((err) => finish(reject, err));
        printWin.webContents.on('did-finish-load', () => {
          setTimeout(() => {
            printWin.webContents.print(
              {
                silent: true,
                deviceName,
                printBackground: true,
                margins: { marginType: 'none' },
                pageSize: 'A4'
              },
              (success, failureReason) => {
                if (success) finish(resolve);
                else finish(reject, new Error(failureReason || 'print failed'));
              }
            );
          }, 300);
        });
        printWin.webContents.on('did-fail-load', (event, errorCode, errorDescription) => {
          finish(reject, new Error(errorDescription || `failed to load print page (${errorCode})`));
        });
      })
      .catch((err) => finish(reject, err));
  });
}

ipcMain.handle('print-file', async (event, boxId, filePath) => {
  try {
    const config = loadConfig();
    const box = config.boxes.find((b) => b.id === boxId);

    if (!filePath.toLowerCase().endsWith('.pdf')) {
      return { ok: false, error: 'NOT_PDF', message: 'PDFファイルのみ対応しています' };
    }

    if (!box || !box.printerName) {
      return { ok: false, error: 'NO_PRINTER', message: '設定されたプリンタが見つかりません' };
    }

    const printers = await mainWindow.webContents.getPrintersAsync();
    const found = printers.some((p) => p.name === box.printerName);
    if (!found) {
      return { ok: false, error: 'NO_PRINTER', message: '設定されたプリンタが見つかりません' };
    }

    await printPdfFile(filePath, box.printerName);
    const filename = path.basename(filePath);
    appendHistory(config, filename, box.printerName);
    saveConfig(config);
    return { ok: true, filename, config };
  } catch (err) {
    return { ok: false, error: 'PRINT_ERROR', message: `プリンタエラーが発生しました：${err.message}` };
  }
});
