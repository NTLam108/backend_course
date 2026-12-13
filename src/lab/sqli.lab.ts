/**
 * ============================================================================
 *  SQL INJECTION LAB  —  CHỈ DÙNG ĐỂ HỌC, KHÔNG BAO GIỜ DEPLOY
 * ============================================================================
 *
 *  Module này cố ý chứa lỗ hổng SQL injection để bạn tự tay khai thác và so
 *  sánh với phiên bản an toàn. Nó:
 *
 *   - Chỉ được mount khi NODE_ENV !== 'production' (xem src/app.ts).
 *     Railway đặt NODE_ENV=production nên lab KHÔNG BAO GIỜ chạy trên bản deploy.
 *   - Dùng bảng riêng `lab_users` và `lab_secrets`. Mọi đòn tấn công chỉ chạm
 *     vào dữ liệu giả trong hai bảng này, không đụng vào bảng `users` thật
 *     (vốn chứa mật khẩu đã hash) hay bất cứ bảng nghiệp vụ nào.
 *
 *  Xem hướng dẫn và payload trong file SQLI-LAB.md ở thư mục gốc dự án.
 * ============================================================================
 */

import { Express, Request, Response } from "express";
import { prisma } from "config/client";

// ---------------------------------------------------------------------------
// Seed dữ liệu giả cho lab (chạy 1 lần khi khởi động, idempotent)
// ---------------------------------------------------------------------------
const seedLabData = async () => {
    await prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS lab_users (
            id INT PRIMARY KEY,
            username VARCHAR(100),
            password VARCHAR(100),
            role VARCHAR(50)
        )
    `);
    await prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS lab_secrets (
            id INT PRIMARY KEY,
            title VARCHAR(100),
            flag VARCHAR(200)
        )
    `);

    // Mật khẩu để PLAINTEXT (cố ý, cho dễ học). Đây là dữ liệu giả.
    await prisma.$executeRawUnsafe(`
        INSERT IGNORE INTO lab_users (id, username, password, role) VALUES
            (1, 'admin', 'S3cr3t_admin_pw!', 'admin'),
            (2, 'alice', 'alice123',         'user'),
            (3, 'bob',   'bob123',           'user')
    `);
    await prisma.$executeRawUnsafe(`
        INSERT IGNORE INTO lab_secrets (id, title, flag) VALUES
            (1, 'Internal API Key', 'FLAG{union_based_sqli_pwned}'),
            (2, 'DB Root Note',     'FLAG{you_can_read_other_tables}')
    `);
};

// ---------------------------------------------------------------------------
// Tiện ích: trả JSON kèm câu SQL đã chạy để bạn nhìn thấy chuyện gì xảy ra
// ---------------------------------------------------------------------------
const ok = (res: Response, sql: string, rows: any) =>
    res.json({ ok: true, sql, rowCount: Array.isArray(rows) ? rows.length : 0, rows });

const fail = (res: Response, sql: string, err: any) =>
    res.json({ ok: false, sql, error: String(err?.message ?? err) });

// ---------------------------------------------------------------------------
// Đăng ký các route của lab
// ---------------------------------------------------------------------------
const registerSqliLab = (app: Express) => {
    seedLabData().catch((e) => console.error("[sqli-lab] seed error:", e));

    // --- Giao diện lab ---------------------------------------------------
    app.get("/lab/sqli", (_req: Request, res: Response) => {
        res.type("html").send(LAB_PAGE_HTML);
    });

    // =====================================================================
    //  LOGIN
    // =====================================================================

    // ❌ DỄ BỊ TẤN CÔNG: ghép thẳng input vào chuỗi SQL ($queryRawUnsafe)
    app.post("/lab/sqli/login-vuln", async (req: Request, res: Response) => {
        const { username = "", password = "" } = req.body ?? {};
        const sql =
            `SELECT id, username, role FROM lab_users ` +
            `WHERE username = '${username}' AND password = '${password}'`;
        try {
            const rows = await prisma.$queryRawUnsafe(sql);
            ok(res, sql, rows);
        } catch (e) {
            fail(res, sql, e);
        }
    });

    // ✅ AN TOÀN: tham số hóa bằng tagged template ($queryRaw)
    app.post("/lab/sqli/login-safe", async (req: Request, res: Response) => {
        const { username = "", password = "" } = req.body ?? {};
        const sql =
            "SELECT id, username, role FROM lab_users " +
            "WHERE username = ? AND password = ?   -- (${username}, ${password})";
        try {
            const rows = await prisma.$queryRaw`
                SELECT id, username, role FROM lab_users
                WHERE username = ${username} AND password = ${password}
            `;
            ok(res, sql, rows);
        } catch (e) {
            fail(res, sql, e);
        }
    });

    // =====================================================================
    //  SEARCH (mục tiêu cho UNION-based)
    //  lab_users có 3 cột được select: id, username, role
    // =====================================================================

    // ❌ DỄ BỊ TẤN CÔNG
    app.get("/lab/sqli/search-vuln", async (req: Request, res: Response) => {
        const q = String(req.query.q ?? "");
        const sql =
            `SELECT id, username, role FROM lab_users ` +
            `WHERE username LIKE '%${q}%'`;
        try {
            const rows = await prisma.$queryRawUnsafe(sql);
            ok(res, sql, rows);
        } catch (e) {
            fail(res, sql, e);
        }
    });

    // ✅ AN TOÀN
    app.get("/lab/sqli/search-safe", async (req: Request, res: Response) => {
        const q = String(req.query.q ?? "");
        const sql = "SELECT id, username, role FROM lab_users WHERE username LIKE ?   -- %${q}%";
        try {
            const like = `%${q}%`;
            const rows = await prisma.$queryRaw`
                SELECT id, username, role FROM lab_users WHERE username LIKE ${like}
            `;
            ok(res, sql, rows);
        } catch (e) {
            fail(res, sql, e);
        }
    });

    console.log(">>> [sqli-lab] Lab đã bật tại  http://localhost:" + (process.env.PORT || 8080) + "/lab/sqli");
};

// ---------------------------------------------------------------------------
// Trang HTML đơn giản (không cần EJS) để thao tác bằng trình duyệt
// ---------------------------------------------------------------------------
const LAB_PAGE_HTML = /* html */ `<!DOCTYPE html>
<html lang="vi">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1"/>
<title>SQL Injection Lab</title>
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  body { margin:0; font-family: ui-monospace, "Cascadia Code", Consolas, monospace;
         background:#0d1117; color:#e6edf3; line-height:1.5; }
  header { padding:20px 24px; border-bottom:1px solid #30363d; background:#161b22; }
  header h1 { margin:0; font-size:18px; }
  header p  { margin:6px 0 0; color:#8b949e; font-size:13px; }
  .warn { color:#f85149; }
  main { display:grid; grid-template-columns:1fr 1fr; gap:16px; padding:24px; }
  @media (max-width:860px){ main{ grid-template-columns:1fr; } }
  .card { background:#161b22; border:1px solid #30363d; border-radius:10px; padding:16px; }
  .card h2 { margin:0 0 12px; font-size:15px; }
  label { display:block; font-size:12px; color:#8b949e; margin:10px 0 4px; }
  input { width:100%; padding:8px 10px; background:#0d1117; border:1px solid #30363d;
          border-radius:6px; color:#e6edf3; font-family:inherit; font-size:13px; }
  .row { display:flex; gap:8px; margin-top:14px; }
  button { flex:1; padding:9px; border:none; border-radius:6px; cursor:pointer;
           font-family:inherit; font-size:13px; font-weight:600; }
  .vuln { background:#7d2222; color:#ffdede; }
  .vuln:hover { background:#9b2a2a; }
  .safe { background:#1f6f3f; color:#defae8; }
  .safe:hover { background:#258049; }
  pre { background:#010409; border:1px solid #30363d; border-radius:6px; padding:12px;
        overflow:auto; font-size:12px; margin-top:14px; white-space:pre-wrap; word-break:break-word; }
  .sql { color:#79c0ff; }
  .tag { font-size:11px; padding:2px 7px; border-radius:20px; margin-left:6px; }
  .tag.v { background:#7d2222; color:#ffdede; }
  .tag.s { background:#1f6f3f; color:#defae8; }
  code { background:#010409; padding:1px 5px; border-radius:4px; color:#79c0ff; }
</style>
</head>
<body>
<header>
  <h1>🧪 SQL Injection Lab <span class="tag v">chỉ chạy local</span></h1>
  <p class="warn">Môi trường cố ý chứa lỗ hổng. Dữ liệu trong bảng <code>lab_users</code>/<code>lab_secrets</code> là giả.</p>
  <p>User có sẵn: <code>admin</code> / <code>S3cr3t_admin_pw!</code> &nbsp;·&nbsp; <code>alice</code> / <code>alice123</code>. Xem payload trong <code>SQLI-LAB.md</code>.</p>
</header>
<main>
  <section class="card">
    <h2>1) Đăng nhập</h2>
    <label>username</label>
    <input id="u" value="admin' -- "/>
    <label>password</label>
    <input id="p" value="saibet"/>
    <div class="row">
      <button class="vuln" onclick="login('vuln')">Chạy bản ❌ VULN</button>
      <button class="safe" onclick="login('safe')">Chạy bản ✅ SAFE</button>
    </div>
    <pre id="loginOut">Kết quả hiện ở đây…</pre>
  </section>

  <section class="card">
    <h2>2) Tìm kiếm (mục tiêu UNION)</h2>
    <label>q (từ khóa)</label>
    <input id="q" value="' UNION SELECT id, flag, title FROM lab_secrets -- "/>
    <div class="row">
      <button class="vuln" onclick="search('vuln')">Chạy bản ❌ VULN</button>
      <button class="safe" onclick="search('safe')">Chạy bản ✅ SAFE</button>
    </div>
    <pre id="searchOut">Kết quả hiện ở đây…</pre>
  </section>
</main>
<script>
  const show = (id, data) => {
    const el = document.getElementById(id);
    el.innerHTML = '<span class="sql">SQL ' + (data.ok ? '(' + data.rowCount + ' dòng)' : '[LỖI]') +
      ':</span>\\n' + escapeHtml(data.sql) + '\\n\\n' +
      (data.ok ? escapeHtml(JSON.stringify(data.rows, null, 2))
               : '<span class="warn">' + escapeHtml(data.error) + '</span>');
  };
  const escapeHtml = s => String(s).replace(/[&<>]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]));
  async function login(mode){
    const r = await fetch('/lab/sqli/login-' + mode, {
      method:'POST', headers:{'Content-Type':'application/json'},
      body: JSON.stringify({ username:u.value, password:p.value })
    });
    show('loginOut', await r.json());
  }
  async function search(mode){
    const r = await fetch('/lab/sqli/search-' + mode + '?q=' + encodeURIComponent(q.value));
    show('searchOut', await r.json());
  }
</script>
</body>
</html>`;

export default registerSqliLab;
