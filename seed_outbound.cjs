
const Database = require(process.cwd() + '/node_modules/better-sqlite3');
const db = new Database('data/email.db');
const t = '86c38290-33ab-4a5c-a78e-333e7687b2c9';
const now = Date.now();
const rows = [
  { subj: 'Re: Your deployment succeeded', to: ['alice@example.com'], status: 'sent',
    html: '<p>Thanks Alice - the deployment looks good on our end too.</p><p>Best,<br>Support</p>', days: 0 },
  { subj: 'Q4 infrastructure sync notes', to: ['bob@company.io','carol@company.io'], status: 'sent',
    html: '<h2>Q4 sync</h2><ul><li>Migrate ingest to Cloudflare Workers</li><li>Add DKIM rotation</li><li>Review retention policy</li></ul>', days: 1 },
  { subj: 'Invoice #INV-2026-1147', to: ['billing@techweekly.dev'], status: 'failed',
    html: '<p>Attached invoice for November.</p>', err: 'mailbox_unavailable: 550 5.1.1 recipient rejected', days: 2 },
];
const ins = db.prepare(`INSERT INTO outbound_messages
  (id, tenant_id, from_addr, to_json, cc_json, bcc_json, subject, html, text, message_id, status, error, delivered_at, created_at, deleted_at)
  VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,NULL)`);
rows.forEach((r, i) => {
  const created = new Date(now - i*86400000 - 3600000).toISOString();
  ins.run('out_' + (i+1) + '_seed', t, 'support@example.com',
    JSON.stringify(r.to), '[]', '[]', r.subj, r.html, r.html.replace(/<[^>]+>/g,' '),
    '<msg-' + i + '@example.com>', r.status, r.err || null,
    r.status === 'sent' ? created : null, created);
});
console.log('inserted', rows.length);
console.log(JSON.stringify(db.prepare('SELECT id,subject,status,created_at FROM outbound_messages WHERE tenant_id=? ORDER BY created_at DESC').all(t), null, 1));

// Report inbound columns too, so we can verify metadata rendering
console.log('INBOUND COLS:', db.prepare("SELECT name FROM pragma_table_info('messages')").all().map(r=>r.name).join(','));
