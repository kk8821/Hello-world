#!/usr/bin/env node
'use strict';

const express = require('express');
const { McpServer } = require('@modelcontextprotocol/sdk/server/mcp.js');
const { StreamableHTTPServerTransport } = require('@modelcontextprotocol/sdk/server/streamableHttp.js');
const Database = require('better-sqlite3');
const path = require('path');
const os = require('os');
const fs = require('fs');
const crypto = require('crypto');
const { z } = require('zod');

const PORT = parseInt(process.env.OPENMEMORY_PORT || '8080', 10);
const DB_DIR = path.join(os.homedir(), '.openmemory');
const DB_PATH = path.join(DB_DIR, 'memories.db');

// ── Database setup ──────────────────────────────────────────────────────────

if (!fs.existsSync(DB_DIR)) {
  fs.mkdirSync(DB_DIR, { recursive: true });
}

const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');

db.exec(`
  CREATE TABLE IF NOT EXISTS memories (
    id      INTEGER PRIMARY KEY AUTOINCREMENT,
    content TEXT    NOT NULL,
    tags    TEXT    NOT NULL DEFAULT '',
    source  TEXT    NOT NULL DEFAULT 'unknown',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
`);

// Prepared statements
const stmtInsert = db.prepare(
  `INSERT INTO memories (content, tags, source) VALUES (?, ?, ?)`
);
const stmtSearch = db.prepare(
  `SELECT * FROM memories
   WHERE content LIKE ? OR tags LIKE ?
   ORDER BY updated_at DESC
   LIMIT 20`
);
const stmtList = db.prepare(
  `SELECT * FROM memories ORDER BY updated_at DESC LIMIT 50`
);
const stmtDelete = db.prepare(`DELETE FROM memories WHERE id = ?`);
const stmtGet    = db.prepare(`SELECT * FROM memories WHERE id = ?`);

// ── MCP server factory ───────────────────────────────────────────────────────

function createServer() {
  const server = new McpServer({
    name: 'openmemory',
    version: '1.0.0',
  });

  // Tool: remember
  server.tool(
    'remember',
    'Save a piece of information to shared memory so other AI tools can access it.',
    {
      content: z.string().describe('The information to remember'),
      tags: z.string().optional().describe('Comma-separated tags for categorisation (e.g. "project,python")'),
      source: z.string().optional().describe('Which tool is saving this (auto-detected if omitted)'),
    },
    async ({ content, tags = '', source = 'unknown' }) => {
      const result = stmtInsert.run(content, tags, source);
      return {
        content: [{
          type: 'text',
          text: `Memory saved (id: ${result.lastInsertRowid}):\n"${content}"${tags ? `\nTags: ${tags}` : ''}`,
        }],
      };
    }
  );

  // Tool: recall
  server.tool(
    'recall',
    'Search shared memory for relevant information.',
    {
      query: z.string().describe('Keywords to search for in memories'),
    },
    async ({ query }) => {
      const like = `%${query}%`;
      const rows = stmtSearch.all(like, like);
      if (rows.length === 0) {
        return {
          content: [{ type: 'text', text: `No memories found for: "${query}"` }],
        };
      }
      const formatted = rows
        .map(r => `[${r.id}] ${r.content}${r.tags ? ` (tags: ${r.tags})` : ''} — ${r.source} @ ${r.created_at}`)
        .join('\n');
      return {
        content: [{ type: 'text', text: `Found ${rows.length} memories:\n\n${formatted}` }],
      };
    }
  );

  // Tool: list_memories
  server.tool(
    'list_memories',
    'List the most recent memories stored in shared memory.',
    {},
    async () => {
      const rows = stmtList.all();
      if (rows.length === 0) {
        return { content: [{ type: 'text', text: 'No memories stored yet.' }] };
      }
      const formatted = rows
        .map(r => `[${r.id}] ${r.content}${r.tags ? ` (tags: ${r.tags})` : ''} — ${r.source} @ ${r.created_at}`)
        .join('\n');
      return {
        content: [{ type: 'text', text: `${rows.length} memories:\n\n${formatted}` }],
      };
    }
  );

  // Tool: forget
  server.tool(
    'forget',
    'Delete a memory by its ID.',
    {
      id: z.number().int().describe('The memory ID to delete (use list_memories or recall to find the ID)'),
    },
    async ({ id }) => {
      const existing = stmtGet.get(id);
      if (!existing) {
        return { content: [{ type: 'text', text: `Memory ${id} not found.` }] };
      }
      stmtDelete.run(id);
      return {
        content: [{ type: 'text', text: `Deleted memory ${id}: "${existing.content}"` }],
      };
    }
  );

  return server;
}

// ── Express HTTP server ──────────────────────────────────────────────────────

const app = express();
app.use(express.json());

// Session store: sessionId → transport
const transports = new Map();

// MCP endpoint (Streamable HTTP transport)
app.post('/mcp', async (req, res) => {
  try {
    const sessionId = req.headers['mcp-session-id'] || crypto.randomUUID();

    let transport = transports.get(sessionId);
    if (!transport) {
      transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: () => sessionId,
        onsessioninitialized: (id) => transports.set(id, transport),
      });
      const mcpServer = createServer();
      await mcpServer.connect(transport);
      transports.set(sessionId, transport);
    }

    await transport.handleRequest(req, res, req.body);
  } catch (err) {
    console.error('[openmemory] POST /mcp error:', err.message);
    if (!res.headersSent) {
      res.status(500).json({ error: err.message });
    }
  }
});

// GET /mcp — SSE stream for server-initiated messages
app.get('/mcp', async (req, res) => {
  const sessionId = req.headers['mcp-session-id'];
  const transport = sessionId && transports.get(sessionId);
  if (!transport) {
    return res.status(400).json({ error: 'Unknown session. Send a POST /mcp initialize first.' });
  }
  try {
    await transport.handleRequest(req, res);
  } catch (err) {
    console.error('[openmemory] GET /mcp error:', err.message);
    if (!res.headersSent) res.status(500).json({ error: err.message });
  }
});

// DELETE /mcp — clean up session
app.delete('/mcp', (req, res) => {
  const sessionId = req.headers['mcp-session-id'];
  if (sessionId && transports.has(sessionId)) {
    transports.delete(sessionId);
  }
  res.status(200).json({ ok: true });
});

// Health check
app.get('/health', (_req, res) => {
  const count = db.prepare('SELECT COUNT(*) as n FROM memories').get();
  res.json({ status: 'ok', memories: count.n, db: DB_PATH });
});

app.listen(PORT, '127.0.0.1', () => {
  console.log(`[openmemory] MCP server running on http://127.0.0.1:${PORT}`);
  console.log(`[openmemory] Memory DB: ${DB_PATH}`);
  console.log(`[openmemory] MCP endpoint: http://127.0.0.1:${PORT}/mcp`);
});
