# Google Apps Script - 合併列印（Mail Merge）

類似 Excel + Word 合併列印的 Google Workspace 解決方案。

## 功能

- 以 **Google Sheets** 作為資料來源
- 以 **Google Docs** 作為文件範本，使用 `{{欄位名稱}}` 佔位符
- 自動產生每筆資料對應的 **獨立 Google Docs 文件**
- 可選：自動轉存 **PDF**
- 可選：自動寄送 **Email**（含 PDF 附件）
- 狀態欄管理，**避免重複處理**
- 在 Google Sheets 顯示**自訂選單**

## 快速開始

### 1. 準備資料（Google Sheets）

| 姓名 | 公司 | 金額 | Email | 狀態 |
|------|------|------|-------|------|
| 王小明 | ABC 公司 | 50,000 | wang@example.com | |
| 李美華 | XYZ 企業 | 30,000 | li@example.com | |

### 2. 建立範本（Google Docs）

```
親愛的 {{姓名}} 您好，

感謝 {{公司}} 長期以來的支持。

本次服務費用為 NT$ {{金額}} 元。

敬上
```

### 3. 設定 CONFIG

在 `Code.gs` 頂部填入：

```javascript
const CONFIG = {
  SPREADSHEET_ID: '試算表網址中的ID字串',
  TEMPLATE_DOC_ID: '範本文件網址中的ID字串',
  OUTPUT_FOLDER_ID: '輸出資料夾ID（可選）',
  OUTPUT_FILE_NAME_TEMPLATE: '通知書_{{姓名}}',
  EXPORT_PDF: true,
  SEND_EMAIL: true,
  EMAIL_COLUMN: 'Email',
  EMAIL_SUBJECT: '{{公司}} 費用通知',
  EMAIL_BODY: '親愛的 {{姓名}} 您好，請見附件。',
  STATUS_COLUMN: '狀態',
  DONE_STATUS: '已完成',
};
```

### 4. 部署

1. 開啟 [Google Apps Script](https://script.google.com)
2. 建立新專案
3. 貼上 `Code.gs` 內容（或使用 `clasp` 部署）
4. 儲存後回到 Google Sheets，點選選單 **📄 合併列印 → ▶ 執行合併列印**

## 如何取得 ID

- **Spreadsheet ID**：`https://docs.google.com/spreadsheets/d/`**`這段就是ID`**`/edit`
- **Document ID**：`https://docs.google.com/document/d/`**`這段就是ID`**`/edit`
- **Folder ID**：`https://drive.google.com/drive/folders/`**`這段就是ID`**

## 使用 clasp 部署（進階）

```bash
npm install -g @google/clasp
clasp login
clasp create --title "合併列印" --type sheets
clasp push
```

## 檔案說明

| 檔案 | 說明 |
|------|------|
| `Code.gs` | 主程式，含所有邏輯與 CONFIG 設定 |
| `appsscript.json` | 專案設定（時區、權限範圍） |

## 流程圖

```
Google Sheets（資料）
       ↓ 讀取每一列
  buildDataMap()
       ↓ { 姓名: "王小明", ... }
  mergeTemplate()
       ↓ 複製範本 + 替換 {{佔位符}}
  Google Docs（輸出文件）
       ↓（若 EXPORT_PDF = true）
  exportToPdf()
       ↓（若 SEND_EMAIL = true）
  sendMergeEmail()
       ↓
  更新狀態欄 → "已完成"
```
