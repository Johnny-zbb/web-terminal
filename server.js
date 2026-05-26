'use strict'

const { WebSocketServer } = require('ws')
const pty = require('node-pty')
const express = require('express')
const path = require('path')
const http = require('http')
const crypto = require('crypto')

// ─── Config ──────────────────────────────────────────────────────────────────
const PORT = process.env.PORT || 3000
const AUTH_TOKEN = process.env.AUTH_TOKEN || ''   // 留空则跳过鉴权
const SHELL = process.env.SHELL || (process.platform === 'win32' ? 'powershell.exe' : 'bash')
const MAX_SESSIONS = 10                            // 最多同时连接数

// ─── HTTP + static ────────────────────────────────────────────────────────────
const app = express()
app.use(express.static(path.join(__dirname, 'public')))

// 健康检查
app.get('/healthz', (_req, res) => res.json({ ok: true, sessions: sessions.size }))

const server = http.createServer(app)

// ─── Session 管理 ─────────────────────────────────────────────────────────────
/** @type {Map<string, {pty: import('node-pty').IPty, ws: import('ws').WebSocket}>} */
const sessions = new Map()

function createSessionId() {
  return crypto.randomBytes(8).toString('hex')
}

// ─── WebSocket 服务 ───────────────────────────────────────────────────────────
const wss = new WebSocketServer({ server, path: '/ws' })

wss.on('connection', (ws, req) => {
  // ── 鉴权 ──────────────────────────────────────────────────────────────────
  if (AUTH_TOKEN) {
    const url = new URL(req.url, `http://${req.headers.host}`)
    const token = url.searchParams.get('token')
    if (token !== AUTH_TOKEN) {
      ws.close(1008, 'Unauthorized')
      console.warn('[auth] rejected connection from', req.socket.remoteAddress)
      return
    }
  }

  // ── 限制并发 ───────────────────────────────────────────────────────────────
  if (sessions.size >= MAX_SESSIONS) {
    ws.close(1013, 'Server full')
    return
  }

  const sessionId = createSessionId()
  const ip = req.socket.remoteAddress

  console.log(`[session:${sessionId}] connected from ${ip}`)

  // ── 启动 PTY ───────────────────────────────────────────────────────────────
  const shell = pty.spawn(SHELL, [], {
    name: 'xterm-256color',
    cols: 80,
    rows: 24,
    cwd: process.env.HOME || process.cwd(),
    env: { ...process.env, TERM: 'xterm-256color' },
  })

  sessions.set(sessionId, { pty: shell, ws })

  // PTY 输出 → 推送前端（二进制安全）
  shell.onData((data) => {
    if (ws.readyState === ws.OPEN) {
      ws.send(data)
    }
  })

  shell.onExit(({ exitCode, signal }) => {
    console.log(`[session:${sessionId}] shell exited code=${exitCode} signal=${signal}`)
    if (ws.readyState === ws.OPEN) {
      ws.send(`\r\n\x1b[31m[Process exited with code ${exitCode}]\x1b[0m\r\n`)
      ws.close(1000, 'Shell exited')
    }
    sessions.delete(sessionId)
  })

  // ── 接收前端消息 ───────────────────────────────────────────────────────────
  ws.on('message', (raw) => {
    let msg
    try {
      msg = JSON.parse(raw.toString())
    } catch {
      // 如果不是 JSON，直接透传为输入（兼容简单客户端）
      shell.write(raw.toString())
      return
    }

    switch (msg.type) {
      case 'input':
        if (typeof msg.data === 'string') shell.write(msg.data)
        break
      case 'resize': {
        const cols = Math.max(1, Math.min(parseInt(msg.cols) || 80, 500))
        const rows = Math.max(1, Math.min(parseInt(msg.rows) || 24, 200))
        shell.resize(cols, rows)
        break
      }
      default:
        break
    }
  })

  // ── 连接关闭 ───────────────────────────────────────────────────────────────
  ws.on('close', () => {
    console.log(`[session:${sessionId}] disconnected`)
    try { shell.kill() } catch {}
    sessions.delete(sessionId)
  })

  ws.on('error', (err) => {
    console.error(`[session:${sessionId}] ws error:`, err.message)
  })
})

// ─── 启动 ────────────────────────────────────────────────────────────────────
server.listen(PORT, '0.0.0.0', () => {
  console.log(`\nWeb Terminal started`)
  console.log(`  http://localhost:${PORT}`)
  if (AUTH_TOKEN) {
    console.log(`  token auth enabled — ws://<host>:${PORT}/ws?token=<AUTH_TOKEN>`)
  } else {
    console.log(`  token auth disabled (set AUTH_TOKEN env to enable)`)
  }
  console.log(`  shell: ${SHELL}`)
  console.log(`  max sessions: ${MAX_SESSIONS}\n`)
})

// ─── 优雅退出 ─────────────────────────────────────────────────────────────────
process.on('SIGTERM', () => {
  console.log('SIGTERM received, shutting down...')
  for (const { pty: p, ws } of sessions.values()) {
    try { ws.close(); p.kill() } catch {}
  }
  server.close(() => process.exit(0))
})
