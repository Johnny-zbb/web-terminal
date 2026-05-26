# Web Terminal

基于 **xterm.js + node-pty + WebSocket** 的浏览器终端，可接入 ECS 实例。

## 快速开始

### 1. ECS 上安装依赖

```bash
# Node.js >= 18（推荐用 nvm）
node -v

# 安装项目依赖（node-pty 需要编译，确保有 python3 / make / g++）
# Ubuntu/Debian:
sudo apt install -y build-essential python3

npm install
```

### 2. 启动服务

```bash
# 普通启动
npm start

# 带 token 鉴权启动
AUTH_TOKEN=mysecret npm start

# 自定义端口
PORT=8080 npm start
```

### 3. 访问

浏览器打开 `http://<ECS公网IP>:3000`

启用鉴权时访问 `http://<ECS公网IP>:3000?token=mysecret`

---

## nginx 反向代理（推荐）

在已有的 noVNC nginx 配置里追加：

```nginx
location /terminal/ {
    proxy_pass http://127.0.0.1:3000/;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $host;
    proxy_read_timeout 86400s;
}
```

---

## 环境变量

| 变量         | 默认值                   | 说明                            |
|--------------|--------------------------|-------------------------------|
| `PORT`       | `3000`                   | 监听端口                        |
| `AUTH_TOKEN` | `''`（空则不鉴权）       | WS 连接 token                   |
| `SHELL`      | `bash` / `powershell`    | 启动的 shell 程序               |

---

## 功能

- xterm.js 5.x，256 色 + 真彩色
- 窗口 resize 自动同步 PTY 大小
- Ctrl+F 全文搜索
- 断线自动重连（指数退避）
- token 鉴权
- 最多 10 个并发 session

---

## 使用 systemd 常驻

```ini
# /etc/systemd/system/web-terminal.service
[Unit]
Description=Web Terminal
After=network.target

[Service]
Type=simple
User=ubuntu
WorkingDirectory=/home/ubuntu/web-terminal
ExecStart=/usr/bin/node server.js
Environment=PORT=3000
Environment=AUTH_TOKEN=mysecret
Restart=on-failure

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now web-terminal
sudo systemctl status web-terminal
```
