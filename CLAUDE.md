# ドロッププリント2 開発メモ

Electron 31。使い方とビルド方法は README.md。

## 構成
- `main.js` … ウィンドウ、設定の保存、PDFの画像化と印刷
- `preload.js` … 画面と main.js の橋渡し
- `renderer/` … 画面

## 印刷の仕組み（変えるときは注意）
PDFを PDFium（`@hyzyla/pdfium`）でPNG画像にし、それを並べたHTMLを印刷する。PDFを直接印刷すると、入力欄に本文が入った送り状などが白紙や真っ黒になるため。

- `page.render()` に `colorSpace: 'RGBA'` を指定しない。データが空になる。初期値のBGRAで受け取り、RとBを入れ替える。
- 印刷前に `printToPDF()` を呼ばない。描画が壊れて白紙になったことがある。

## 守ること
- 配布はフォルダ形式（`target: dir`）。1つのexeにまとめる形式は起動が遅いので戻さない。
- 設定画面は作らない。プリンタは枠の中で選ぶ。
- 送り状などの実物のPDFをコミットしない（個人情報を含む）。

## 動作確認
`DropPrint2.exe --rendertest=<PDFのパス>` で、印刷せずに画像化の結果だけを確認できる。exeのフォルダに `rendertest-page-0.png` と `rendertest-result.log` ができる。

## 残っていること
- `asar` は開発用に `false` のまま。`true` に戻すか検討する。
