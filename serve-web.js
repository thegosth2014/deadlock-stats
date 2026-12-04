// Petit serveur local pour essayer le site : npm run web, puis http://localhost:5178
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');

const dir = path.join(__dirname, 'docs');
const port = Number(process.env.PORT) || 5178;
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.png': 'image/png', '.exe': 'application/vnd.microsoft.portable-executable',
};

http.createServer((req, res) => {
  const url = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  const file = path.join(dir, url === '/' ? 'index.html' : url);
  if (!file.startsWith(dir + path.sep) && file !== dir) { res.writeHead(403); return res.end(); }
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404); return res.end('Introuvable'); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Content-Length': st.size });
    fs.createReadStream(file).pipe(res);
  });
}).listen(port, () => console.log(`Site Deadlock Stats : http://localhost:${port}`));
