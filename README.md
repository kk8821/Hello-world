# OpenMemory — Shared Memory for AI CLI Tools

Claude Code 存的記憶，Gemini CLI 也讀得到。一個本地 MCP server，讓所有 AI CLI 共用同一個記憶庫。

## 特色

- **完全本地** — 不需要 API Key、不需要 Docker，SQLite 儲存在 `~/.openmemory/`
- **自動啟停** — 打開 AI CLI 自動啟動，所有視窗關閉自動停止
- **跨工具共享** — Claude Code、Gemini CLI、Codex 共用同一份記憶
- **零設定** — clone 下來跑 `install.sh` 就好

## 架構

```
claude / gemini / codex
       ↓  (shell wrapper)
openmemory-manager.sh   ← reference counting (只啟一個 server)
       ↓
Node.js MCP server (localhost:8080)
       ↓
SQLite  ~/.openmemory/memories.db
```

AI CLI 透過 **MCP HTTP transport** 存取 server。每個工具都能：
- `remember` — 儲存一段記憶
- `recall` — 用關鍵字搜尋記憶
- `list_memories` — 列出最近的記憶
- `forget` — 刪除指定記憶

## 安裝

**需求：** Node.js 18+

```bash
git clone <this-repo>
cd openmemory
bash install.sh
source ~/.zshrc   # 或 ~/.bashrc
```

`install.sh` 會：
1. 安裝 Node.js 依賴
2. 把 MCP server 寫入 `~/.claude.json`（Claude Code 自動讀取）
3. 在 shell rc 檔加入 wrapper，讓 `claude` / `gemini` / `codex` 自動管理 server 生命週期
4. 立刻啟動 server

## 手動管理

```bash
bash scripts/manager.sh start    # 啟動
bash scripts/manager.sh stop     # 停止
bash scripts/manager.sh restart  # 重啟
bash scripts/manager.sh status   # 狀態 + 記憶數量
```

## 驗證

```bash
# 健康檢查
curl http://localhost:8080/health

# 直接測試 MCP（存一個記憶）
curl -s -X POST http://localhost:8080/mcp \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"remember","arguments":{"content":"我用 Python 寫後端，偏好 FastAPI","tags":"python,backend"}}}'
```

## 專案結構

```
.
├── server/
│   └── index.js          # MCP HTTP server（Express + better-sqlite3）
├── scripts/
│   └── manager.sh        # 啟停 + reference counting
├── install.sh            # 一鍵安裝
└── package.json
```

## MCP 工具說明

| 工具 | 說明 | 參數 |
|------|------|------|
| `remember` | 儲存記憶 | `content`（必填）、`tags`、`source` |
| `recall` | 關鍵字搜尋 | `query` |
| `list_memories` | 列出最近 50 筆 | 無 |
| `forget` | 刪除記憶 | `id` |
