const boxList = document.getElementById('boxList');
const addBoxBtn = document.getElementById('addBoxBtn');
const historyList = document.getElementById('historyList');
const boxTemplate = document.getElementById('boxTemplate');

function renderHistory(printHistory) {
  historyList.innerHTML = '';
  printHistory.forEach((item) => {
    const li = document.createElement('li');
    const printerLabel = item.printerName ? `（${item.printerName}）` : '';
    li.textContent = `・${item.time}　${item.filename}${printerLabel}`;
    historyList.appendChild(li);
  });
}

function showBoxStatus(boxEl, message, type) {
  const statusEl = boxEl.querySelector('.box-status');
  statusEl.textContent = message;
  statusEl.className = `box-status ${type}`;
  if (type === 'success') {
    setTimeout(() => {
      statusEl.textContent = '';
      statusEl.className = 'box-status';
    }, 2000);
  }
}

async function renderAll() {
  const [config, printers] = await Promise.all([
    window.dropprint.getConfig(),
    window.dropprint.getPrinters()
  ]);

  boxList.innerHTML = '';

  if (config.boxes.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent = 'ボックスがありません。「＋ 追加」で作成してください。';
    boxList.appendChild(empty);
  }

  config.boxes.forEach((box) => {
    const boxEl = boxTemplate.content.firstElementChild.cloneNode(true);
    boxEl.dataset.id = box.id;

    const select = boxEl.querySelector('.box-printer');
    printers.forEach((p) => {
      const opt = document.createElement('option');
      opt.value = p.name;
      opt.textContent = p.displayName || p.name;
      if (p.name === box.printerName) opt.selected = true;
      select.appendChild(opt);
    });
    if (printers.length === 0) {
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = '(利用可能なプリンタがありません)';
      select.appendChild(opt);
    } else if (!box.printerName) {
      // 未設定状態を保つため、先頭の自動選択を明示的に解除
      select.value = '';
      const placeholder = document.createElement('option');
      placeholder.value = '';
      placeholder.textContent = 'プリンタを選択してください';
      placeholder.selected = true;
      select.insertBefore(placeholder, select.firstChild);
    }

    select.addEventListener('change', async () => {
      const result = await window.dropprint.setBoxPrinter(box.id, select.value);
      if (!result.ok) {
        window.alert(result.message);
        renderAll();
      }
    });

    boxEl.querySelector('.box-remove').addEventListener('click', async () => {
      const result = await window.dropprint.removeBox(box.id);
      if (!result.ok) window.alert(result.message);
      renderAll();
    });

    const dropZone = boxEl.querySelector('.box-drop');

    async function handleFilePath(filePath) {
      if (!filePath) return;
      const result = await window.dropprint.printFile(box.id, filePath);
      if (result.ok) {
        showBoxStatus(boxEl, `✓ 印刷しました：${result.filename}`, 'success');
        renderHistory(result.config.printHistory);
      } else {
        showBoxStatus(boxEl, result.message, 'error');
        window.alert(result.message);
      }
    }

    dropZone.addEventListener('click', async () => {
      const filePath = await window.dropprint.chooseFile();
      if (filePath) handleFilePath(filePath);
    });

    dropZone.addEventListener('dragover', (e) => {
      e.preventDefault();
      dropZone.classList.add('drag-over');
    });

    dropZone.addEventListener('dragleave', () => {
      dropZone.classList.remove('drag-over');
    });

    dropZone.addEventListener('drop', (e) => {
      e.preventDefault();
      dropZone.classList.remove('drag-over');
      const files = Array.from(e.dataTransfer.files);
      files.forEach((file) => {
        if (file.path) handleFilePath(file.path);
      });
    });

    boxList.appendChild(boxEl);
  });

  renderHistory(config.printHistory);
}

addBoxBtn.addEventListener('click', async () => {
  const result = await window.dropprint.addBox();
  if (!result.ok) window.alert(result.message);
  renderAll();
});

renderAll().catch((err) => console.error('renderAll failed:', err.message, err.stack));
