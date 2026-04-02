/**
 * Google Apps Script - Mail Merge
 * 類似 Excel + Word 合併列印功能
 *
 * 使用方式：
 * 1. 在 Google Sheets 建立資料表（第一行為欄位名稱）
 * 2. 在 Google Docs 建立範本，用 {{欄位名稱}} 標記佔位符
 * 3. 設定下方 CONFIG 後執行 runMailMerge()
 */

// ── 設定區 ──────────────────────────────────────────────
const CONFIG = {
  // Google Sheets 試算表 ID（從網址列取得）
  SPREADSHEET_ID: 'YOUR_SPREADSHEET_ID',

  // 工作表名稱（預設為第一個工作表）
  SHEET_NAME: '',

  // Google Docs 範本文件 ID（從網址列取得）
  TEMPLATE_DOC_ID: 'YOUR_TEMPLATE_DOC_ID',

  // 輸出文件存放的 Google Drive 資料夾 ID（留空則存在根目錄）
  OUTPUT_FOLDER_ID: '',

  // 輸出文件名稱規則，可用 {{欄位名稱}} 動態命名
  OUTPUT_FILE_NAME_TEMPLATE: '合併列印_{{姓名}}_{{日期}}',

  // 是否同時轉存 PDF
  EXPORT_PDF: true,

  // 是否刪除中間產生的 Google Docs（只保留 PDF）
  DELETE_DOC_AFTER_PDF: false,

  // 是否寄送 Email（需要 EMAIL_COLUMN 欄位）
  SEND_EMAIL: false,

  // 資料中代表 Email 的欄位名稱
  EMAIL_COLUMN: 'Email',

  // Email 主旨（可用 {{欄位名稱}}）
  EMAIL_SUBJECT: '您的文件 - {{姓名}}',

  // Email 內文（可用 {{欄位名稱}}）
  EMAIL_BODY: '親愛的 {{姓名}} 您好，\n\n請見附件文件。\n\n敬上',

  // 是否將 PDF 附加於 Email
  ATTACH_PDF_TO_EMAIL: true,

  // 跳過第一行以外的「狀態」欄（留空則不使用）
  STATUS_COLUMN: '狀態',

  // 只處理狀態欄為此值的列（留空則處理所有列）
  PROCESS_IF_STATUS: '',

  // 處理完成後將狀態欄更新為此值
  DONE_STATUS: '已完成',
};
// ────────────────────────────────────────────────────────

/**
 * 主程式：執行合併列印
 */
function runMailMerge() {
  const ss = CONFIG.SPREADSHEET_ID
    ? SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID)
    : SpreadsheetApp.getActiveSpreadsheet();

  const sheet = CONFIG.SHEET_NAME
    ? ss.getSheetByName(CONFIG.SHEET_NAME)
    : ss.getSheets()[0];

  if (!sheet) throw new Error(`找不到工作表：${CONFIG.SHEET_NAME}`);

  const data = sheet.getDataRange().getValues();
  if (data.length < 2) {
    SpreadsheetApp.getUi().alert('試算表沒有資料列（至少需要標題列 + 一筆資料）');
    return;
  }

  const headers = data[0].map(h => String(h).trim());
  const rows = data.slice(1);

  // 確認範本文件存在
  const templateDoc = DocumentApp.openById(CONFIG.TEMPLATE_DOC_ID);

  // 取得或建立輸出資料夾
  const outputFolder = CONFIG.OUTPUT_FOLDER_ID
    ? DriveApp.getFolderById(CONFIG.OUTPUT_FOLDER_ID)
    : DriveApp.getRootFolder();

  // 找出狀態欄索引
  const statusIdx = CONFIG.STATUS_COLUMN
    ? headers.indexOf(CONFIG.STATUS_COLUMN)
    : -1;

  let processed = 0;
  let skipped = 0;

  rows.forEach((row, rowIndex) => {
    // 跳過空白列
    if (row.every(cell => cell === '' || cell === null || cell === undefined)) {
      skipped++;
      return;
    }

    // 依狀態欄篩選
    if (statusIdx >= 0 && CONFIG.PROCESS_IF_STATUS !== '') {
      const currentStatus = String(row[statusIdx] || '').trim();
      if (currentStatus !== CONFIG.PROCESS_IF_STATUS) {
        skipped++;
        return;
      }
    }

    // 跳過已完成的列
    if (statusIdx >= 0 && CONFIG.DONE_STATUS) {
      const currentStatus = String(row[statusIdx] || '').trim();
      if (currentStatus === CONFIG.DONE_STATUS) {
        skipped++;
        return;
      }
    }

    // 建立該列的資料映射表
    const dataMap = buildDataMap(headers, row);

    // 合併並產生文件
    const outputDoc = mergeTemplate(templateDoc, dataMap, outputFolder);

    let pdfFile = null;

    if (CONFIG.EXPORT_PDF) {
      pdfFile = exportToPdf(outputDoc, outputFolder);
      if (CONFIG.DELETE_DOC_AFTER_PDF) {
        DriveApp.getFileById(outputDoc.getId()).setTrashed(true);
      }
    }

    // 寄送 Email
    if (CONFIG.SEND_EMAIL) {
      const emailIdx = headers.indexOf(CONFIG.EMAIL_COLUMN);
      if (emailIdx >= 0 && row[emailIdx]) {
        sendMergeEmail(dataMap, row[emailIdx], pdfFile, outputDoc);
      }
    }

    // 更新狀態欄
    if (statusIdx >= 0 && CONFIG.DONE_STATUS) {
      sheet.getRange(rowIndex + 2, statusIdx + 1).setValue(CONFIG.DONE_STATUS);
    }

    processed++;
    Logger.log(`✅ 已處理：${JSON.stringify(dataMap)}`);
  });

  const message = `合併列印完成！\n已處理：${processed} 筆\n跳過：${skipped} 筆`;
  Logger.log(message);

  try {
    SpreadsheetApp.getUi().alert(message);
  } catch (e) {
    // 若從 Apps Script 編輯器執行則無 UI，忽略此錯誤
  }
}

/**
 * 將標題列與資料列合併成 { 欄位名稱: 值 } 的物件
 */
function buildDataMap(headers, row) {
  const map = {};
  headers.forEach((header, i) => {
    if (!header) return;
    const value = row[i];
    // 處理日期格式
    if (value instanceof Date) {
      map[header] = Utilities.formatDate(value, Session.getScriptTimeZone(), 'yyyy/MM/dd');
    } else {
      map[header] = value !== null && value !== undefined ? String(value) : '';
    }
  });
  return map;
}

/**
 * 複製範本文件並替換佔位符，回傳新文件物件
 */
function mergeTemplate(templateDoc, dataMap, outputFolder) {
  // 決定輸出檔名
  let fileName = CONFIG.OUTPUT_FILE_NAME_TEMPLATE || '合併列印_輸出';
  fileName = replacePlaceholders(fileName, dataMap);

  // 複製範本
  const templateFile = DriveApp.getFileById(templateDoc.getId());
  const newFile = templateFile.makeCopy(fileName, outputFolder);
  const newDoc = DocumentApp.openById(newFile.getId());

  // 替換文件內容
  replaceInDocument(newDoc, dataMap);

  newDoc.saveAndClose();
  return newDoc;
}

/**
 * 在 Google Docs 文件中替換所有 {{佔位符}}
 * 支援：內文、頁首、頁尾、表格
 */
function replaceInDocument(doc, dataMap) {
  const body = doc.getBody();
  const header = doc.getHeader();
  const footer = doc.getFooter();

  replaceInElement(body, dataMap);
  if (header) replaceInElement(header, dataMap);
  if (footer) replaceInElement(footer, dataMap);
}

/**
 * 遞迴替換元素（段落、表格、清單等）中的佔位符
 */
function replaceInElement(element, dataMap) {
  Object.entries(dataMap).forEach(([key, value]) => {
    const placeholder = `{{${key}}}`;
    element.replaceText(placeholder, value);
  });
}

/**
 * 將 {{key}} 替換為實際值的通用函式（用於字串）
 */
function replacePlaceholders(template, dataMap) {
  let result = template;
  Object.entries(dataMap).forEach(([key, value]) => {
    result = result.replace(new RegExp(`\\{\\{${key}\\}\\}`, 'g'), value);
  });
  return result;
}

/**
 * 將 Google Docs 文件匯出為 PDF 並儲存到指定資料夾
 */
function exportToPdf(doc, outputFolder) {
  const docFile = DriveApp.getFileById(doc.getId());
  const pdfBlob = docFile.getAs('application/pdf');
  pdfBlob.setName(doc.getName() + '.pdf');
  return outputFolder.createFile(pdfBlob);
}

/**
 * 寄送合併列印 Email
 */
function sendMergeEmail(dataMap, toEmail, pdfFile, doc) {
  const subject = replacePlaceholders(CONFIG.EMAIL_SUBJECT, dataMap);
  const body = replacePlaceholders(CONFIG.EMAIL_BODY, dataMap);

  const options = { name: '合併列印系統' };

  if (CONFIG.ATTACH_PDF_TO_EMAIL && pdfFile) {
    options.attachments = [pdfFile.getAs('application/pdf')];
  } else if (CONFIG.ATTACH_PDF_TO_EMAIL && doc) {
    const docFile = DriveApp.getFileById(doc.getId());
    options.attachments = [docFile.getAs('application/pdf')];
  }

  GmailApp.sendEmail(toEmail, subject, body, options);
  Logger.log(`📧 已寄送 Email 至：${toEmail}`);
}

// ── 工具函式 ─────────────────────────────────────────────

/**
 * 預覽第一筆資料（測試用）
 */
function previewFirstRow() {
  const ss = CONFIG.SPREADSHEET_ID
    ? SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID)
    : SpreadsheetApp.getActiveSpreadsheet();

  const sheet = CONFIG.SHEET_NAME
    ? ss.getSheetByName(CONFIG.SHEET_NAME)
    : ss.getSheets()[0];

  const data = sheet.getDataRange().getValues();
  if (data.length < 2) {
    Logger.log('沒有資料列');
    return;
  }

  const headers = data[0].map(h => String(h).trim());
  const dataMap = buildDataMap(headers, data[1]);

  Logger.log('=== 第一筆資料預覽 ===');
  Logger.log(JSON.stringify(dataMap, null, 2));

  const templateDoc = DocumentApp.openById(CONFIG.TEMPLATE_DOC_ID);
  const body = templateDoc.getBody().getText();

  Logger.log('\n=== 範本合併預覽 ===');
  let preview = body;
  Object.entries(dataMap).forEach(([key, value]) => {
    preview = preview.replace(new RegExp(`\\{\\{${key}\\}\\}`, 'g'), `[${value}]`);
  });
  Logger.log(preview);
}

/**
 * 列出試算表中所有欄位名稱（用來確認範本佔位符是否正確）
 */
function listColumns() {
  const ss = CONFIG.SPREADSHEET_ID
    ? SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID)
    : SpreadsheetApp.getActiveSpreadsheet();

  const sheet = CONFIG.SHEET_NAME
    ? ss.getSheetByName(CONFIG.SHEET_NAME)
    : ss.getSheets()[0];

  const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
  Logger.log('=== 可用的欄位名稱（佔位符）===');
  headers.forEach(h => {
    if (h) Logger.log(`  {{${h}}}`);
  });
}

/**
 * 建立自訂選單（在 Google Sheets 開啟時顯示）
 */
function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('📄 合併列印')
    .addItem('▶ 執行合併列印', 'runMailMerge')
    .addSeparator()
    .addItem('👁 預覽第一筆資料', 'previewFirstRow')
    .addItem('📋 列出所有欄位', 'listColumns')
    .addSeparator()
    .addItem('⚙ 開啟設定說明', 'showHelp')
    .addToUi();
}

/**
 * 顯示使用說明
 */
function showHelp() {
  const html = HtmlService.createHtmlOutput(`
    <style>
      body { font-family: Arial, sans-serif; padding: 16px; }
      h2 { color: #1a73e8; }
      code { background: #f1f3f4; padding: 2px 6px; border-radius: 3px; }
      .step { margin-bottom: 12px; }
      .step span { display: inline-block; background: #1a73e8; color: white;
                   border-radius: 50%; width: 22px; height: 22px;
                   text-align: center; line-height: 22px; margin-right: 8px; }
    </style>
    <h2>📄 合併列印使用說明</h2>

    <div class="step"><span>1</span> 在 Google Sheets 建立資料表，<b>第一行為欄位名稱</b>。</div>

    <div class="step"><span>2</span> 在 Google Docs 建立範本，用 <code>{{欄位名稱}}</code> 標記佔位符。<br>
    例如：親愛的 <code>{{姓名}}</code> 您好，您的訂單編號為 <code>{{訂單號}}</code>。</div>

    <div class="step"><span>3</span> 在 <code>Code.gs</code> 的 <code>CONFIG</code> 中填入：
      <ul>
        <li><code>SPREADSHEET_ID</code>：試算表網址中的 ID</li>
        <li><code>TEMPLATE_DOC_ID</code>：範本文件網址中的 ID</li>
        <li><code>OUTPUT_FOLDER_ID</code>：輸出資料夾 ID（可選）</li>
      </ul>
    </div>

    <div class="step"><span>4</span> 點選選單 <b>▶ 執行合併列印</b>。</div>

    <hr>
    <h3>進階功能</h3>
    <ul>
      <li>✅ 自動匯出 PDF</li>
      <li>✅ 自動寄送 Email（附件為 PDF）</li>
      <li>✅ 狀態欄：避免重複處理</li>
      <li>✅ 動態文件名稱（含欄位值）</li>
    </ul>
  `)
    .setWidth(500)
    .setHeight(480)
    .setTitle('合併列印說明');

  SpreadsheetApp.getUi().showModalDialog(html, '合併列印說明');
}
