const express = require("express");
const jwt = require("jsonwebtoken");
const bcrypt = require("bcryptjs");
const { Pool } = require("pg");
const path = require("path");
const crypto = require("crypto");
const fs = require("fs");
const app = express();
const PORT = process.env.PORT || 3000;
const DATABASE_URL = process.env.DATABASE_URL;
const JWT_SECRET = process.env.JWT_SECRET;
const ADMIN_KEY = process.env.ADMIN_KEY;
if (!DATABASE_URL) { console.error("DATABASE_URL manquant."); process.exit(1); }
if (!JWT_SECRET || JWT_SECRET.length < 32) { console.error("JWT_SECRET >= 32 caractères."); process.exit(1); }
app.use(express.json({ limit: "2mb" }));
app.use(express.static(path.join(__dirname), { maxAge: 0, etag: false, lastModified: false, setHeaders: (res) => { res.set("Cache-Control", "no-store, no-cache, must-revalidate"); res.set("Pragma", "no-cache"); res.set("Expires", "0"); } }));
const useSSL = DATABASE_URL.includes("render.com") || DATABASE_URL.includes("sslmode=require");
const pool = new Pool({ connectionString: DATABASE_URL, ssl: useSSL ? { rejectUnauthorized: false } : undefined });
const COMMISSION_RATE = 0.20;
const TIRCE_RATE = 0.30;
const WITHDRAW_FEE_RATE = 0.05;
const MIN_DEPOSIT = 500;
const MIN_WITHDRAW = 1000;
const ROUND_SECONDS = 90;
const FINISHED_DISPLAY_MS = 10000;
const GAME_LOCK_ID = 731902;
const OWNER_COMMISSION_ADDRESS = "0340262175";
const TABLES = ["PETIT", "MOYEN", "VIP", "VIP-OR"];
const PRICES = { PETIT: 1.50, MOYEN: 500, VIP: 1000, "VIP-OR": 5000 };
const money = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const now = () => new Date().toISOString();
const wallets = [
  {id:"yas",network:"YAS MONEY",address:"0340262175 - Nom: Paul",type:"mobile",currency:"MGA"},
  {id:"orange",network:"ORANGE MONEY",address:"0373569233 - Nom: Romario",type:"mobile",currency:"MGA"},
  {id:"airtel",network:"AIRTEL MONEY",address:"0352368915 - Nom: Romario",type:"mobile",currency:"MGA"}
];
function normalizeNumero(raw) {
  let n = String(raw || "").trim().replace(/[^\d+]/g, "");
  if (!n) return "";
  if (!n.startsWith("+")) n = "+" + n.replace(/\D/g, "");
  return n;
}
function numeroVariants(raw) {
  const n = normalizeNumero(raw);
  const d = n.replace(/\D/g, "");
  const v = [n, d];
  if (d.startsWith("261")) { const l = d.slice(3); v.push("0" + l, l, "+0" + l); }
  if (d.startsWith("0")) v.push("+261" + d.slice(1), "261" + d.slice(1), "+0" + d.slice(1));
  return [...new Set(v.filter(Boolean))];
}
async function findUserByNumero(numero) {
  const v = numeroVariants(numero);
  if (!v.length) return null;
  return (await pool.query("SELECT * FROM users WHERE numero = ANY($1) LIMIT 1", [v])).rows[0] || null;
}
async function getUser(req) {
  return (await pool.query("SELECT * FROM users WHERE id=$1", [req.user.id])).rows[0] || null;
}
function publicUser(u) {
  return { id: u.id, username: u.username || "", nom: u.nom, pays: u.pays, numero: u.numero, address: u.address || "", balance: Number(u.balance || 0) };
}
function auth(req, res, next) {
  const h = req.headers.authorization || "";
  const token = h.startsWith("Bearer ") ? h.slice(7) : "";
  if (!token) return res.status(401).json({ message: "Tsy mbola niditra ianao. Midira indray." });
  try { req.user = jwt.verify(token, JWT_SECRET); next(); }
  catch { return res.status(401).json({ message: "Session tapitra. Midira indray." }); }
}
function isAdmin(req, res, next) {
  if (!ADMIN_KEY) return res.status(503).json({ message: "ADMIN_KEY tsy mbola voafaritra ao amin'ny Render." });
  if (req.headers["x-admin-key"] !== ADMIN_KEY) return res.status(403).json({ message: "ADMIN_KEY diso na tsy nahazo alalana." });
  next();
}
function secureShuffle(arr) {
  const r = [...arr];
  for (let i = r.length - 1; i > 0; i--) { const j = crypto.randomInt(0, i + 1); [r[i], r[j]] = [r[j], r[i]]; }
  return r;
}
function madagascarMinutes() {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Indian/Antananarivo", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date());
  return Number(parts.find(p => p.type === "hour").value) * 60 + Number(parts.find(p => p.type === "minute").value);
}
async function initDB() {
  await pool.query(`
CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY, nom TEXT NOT NULL, pays TEXT, numero TEXT UNIQUE NOT NULL,
  password TEXT NOT NULL, withdrawal_password TEXT, balance NUMERIC(18,2) DEFAULT 0,
  address TEXT DEFAULT '', username TEXT, age_confirmed BOOLEAN DEFAULT FALSE,
  terms_accepted BOOLEAN DEFAULT FALSE, created_at TIMESTAMPTZ DEFAULT NOW()
);
ALTER TABLE users ADD COLUMN IF NOT EXISTS username TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS withdrawal_password TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS balance NUMERIC(18,2) DEFAULT 0;
ALTER TABLE users ADD COLUMN IF NOT EXISTS address TEXT DEFAULT '';
ALTER TABLE users ADD COLUMN IF NOT EXISTS age_confirmed BOOLEAN DEFAULT FALSE;
ALTER TABLE users ADD COLUMN IF NOT EXISTS terms_accepted BOOLEAN DEFAULT FALSE;
ALTER TABLE users ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ DEFAULT NOW();
UPDATE users SET address = 'ML-MGA-' || LPAD(id::text, 6, '0') WHERE address IS NULL OR address = '';
CREATE UNIQUE INDEX IF NOT EXISTS users_username_unique ON users(username) WHERE username IS NOT NULL;
CREATE TABLE IF NOT EXISTS deposits (
  id SERIAL PRIMARY KEY, user_id INTEGER REFERENCES users(id), nom TEXT, numero TEXT, method TEXT,
  amount NUMERIC(18,2), reference TEXT, status TEXT DEFAULT 'pending', date TEXT,
  wallet_id TEXT, currency TEXT DEFAULT 'MGA', proof TEXT, created_at TIMESTAMPTZ DEFAULT NOW()
);
ALTER TABLE deposits ADD COLUMN IF NOT EXISTS wallet_id TEXT;
ALTER TABLE deposits ADD COLUMN IF NOT EXISTS currency TEXT DEFAULT 'MGA';
ALTER TABLE deposits ADD COLUMN IF NOT EXISTS proof TEXT;
ALTER TABLE deposits ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ DEFAULT NOW();
CREATE TABLE IF NOT EXISTS supports (
  id SERIAL PRIMARY KEY, user_id INTEGER REFERENCES users(id), nom TEXT, numero TEXT,
  message TEXT, date TEXT, created_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS lucky_tickets (
  id SERIAL PRIMARY KEY, user_id INTEGER REFERENCES users(id), numbers JSONB NOT NULL,
  round_id INTEGER, category TEXT DEFAULT 'PETIT', stake NUMERIC(18,2) DEFAULT 0,
  matched_count INTEGER DEFAULT 0, status TEXT DEFAULT 'pending', prize NUMERIC(18,2) DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT NOW()
);
ALTER TABLE lucky_tickets ADD COLUMN IF NOT EXISTS round_id INTEGER;
ALTER TABLE lucky_tickets ADD COLUMN IF NOT EXISTS category TEXT DEFAULT 'PETIT';
ALTER TABLE lucky_tickets ADD COLUMN IF NOT EXISTS stake NUMERIC(18,2) DEFAULT 0;
ALTER TABLE lucky_tickets ADD COLUMN IF NOT EXISTS matched_count INTEGER DEFAULT 0;
ALTER TABLE lucky_tickets ADD COLUMN IF NOT EXISTS status TEXT DEFAULT 'pending';
ALTER TABLE lucky_tickets ADD COLUMN IF NOT EXISTS prize NUMERIC(18,2) DEFAULT 0;
CREATE TABLE IF NOT EXISTS game_rounds (
  id SERIAL PRIMARY KEY, table_type TEXT DEFAULT 'PETIT', status TEXT DEFAULT 'open',
  opened_at TIMESTAMPTZ DEFAULT NOW(), closes_at TIMESTAMPTZ, draw_order JSONB DEFAULT '[]',
  drawn_numbers JSONB DEFAULT '[]', total_stake NUMERIC(18,2) DEFAULT 0, commission NUMERIC(18,2) DEFAULT 0,
  tirce_pool NUMERIC(18,2) DEFAULT 0, quinte_pool NUMERIC(18,2) DEFAULT 0,
  tirce_paid NUMERIC(18,2) DEFAULT 0, quinte_paid NUMERIC(18,2) DEFAULT 0,
  carryover NUMERIC(18,2) DEFAULT 0, quinte_carry NUMERIC(18,2) DEFAULT 0,
  tirce_carry NUMERIC(18,2) DEFAULT 0, carryover_claimed BOOLEAN DEFAULT FALSE,
  winner_ticket_id INTEGER, prize NUMERIC(18,2) DEFAULT 0, finished_at TIMESTAMPTZ
);
ALTER TABLE game_rounds ADD COLUMN IF NOT EXISTS table_type TEXT DEFAULT 'PETIT';
ALTER TABLE game_rounds ADD COLUMN IF NOT EXISTS quinte_carry NUMERIC(18,2) DEFAULT 0;
ALTER TABLE game_rounds ADD COLUMN IF NOT EXISTS tirce_carry NUMERIC(18,2) DEFAULT 0;
ALTER TABLE game_rounds ADD COLUMN IF NOT EXISTS carryover_claimed BOOLEAN DEFAULT FALSE;
CREATE TABLE IF NOT EXISTS withdrawals (
  id SERIAL PRIMARY KEY, user_id INTEGER REFERENCES users(id), nom TEXT, numero TEXT,
  amount NUMERIC(18,2), fee NUMERIC(18,2), payout NUMERIC(18,2), method TEXT,
  destination TEXT, principal_wallet TEXT DEFAULT '', status TEXT DEFAULT 'pending',
  created_at TIMESTAMPTZ DEFAULT NOW(), processed_at TIMESTAMPTZ
);
ALTER TABLE withdrawals ADD COLUMN IF NOT EXISTS principal_wallet TEXT DEFAULT '';
CREATE TABLE IF NOT EXISTS platform_wallet (
  id INTEGER PRIMARY KEY DEFAULT 1, commission_balance NUMERIC(18,2) DEFAULT 0,
  quinte_carryover NUMERIC(18,2) DEFAULT 0, tirce_carryover NUMERIC(18,2) DEFAULT 0,
  commission_address TEXT DEFAULT '0340262175'
);
ALTER TABLE platform_wallet ADD COLUMN IF NOT EXISTS commission_address TEXT DEFAULT '0340262175';
CREATE INDEX IF NOT EXISTS deposits_user_id_idx ON deposits(user_id);
CREATE INDEX IF NOT EXISTS supports_user_id_idx ON supports(user_id);
CREATE INDEX IF NOT EXISTS lucky_tickets_user_id_idx ON lucky_tickets(user_id);
CREATE INDEX IF NOT EXISTS lucky_tickets_round_id_idx ON lucky_tickets(round_id);
CREATE INDEX IF NOT EXISTS game_rounds_table_idx ON game_rounds(table_type, id DESC);
CREATE INDEX IF NOT EXISTS withdrawals_user_id_idx ON withdrawals(user_id);
`);
  await pool.query("INSERT INTO platform_wallet(id, commission_address) VALUES(1, $1) ON CONFLICT(id) DO NOTHING", [OWNER_COMMISSION_ADDRESS]);
  console.log("MADA MLALAO : PostgreSQL prêt.");
}
async function createRoundInTx(client, tableType) {
  const active = await client.query("SELECT * FROM game_rounds WHERE table_type=$1 AND status IN ('open','drawing') ORDER BY id DESC LIMIT 1 FOR UPDATE", [tableType]);
  if (active.rows.length) return active.rows[0];
  const carry = await client.query("SELECT id, quinte_carry, tirce_carry FROM game_rounds WHERE table_type=$1 AND carryover_claimed=FALSE AND (quinte_carry > 0 OR tirce_carry > 0) FOR UPDATE", [tableType]);
  let qCarry = 0, tCarry = 0;
  for (const row of carry.rows) {
    qCarry += Number(row.quinte_carry || 0);
    tCarry += Number(row.tirce_carry || 0);
    await client.query("UPDATE game_rounds SET carryover_claimed=TRUE WHERE id=$1", [row.id]);
  }
  return (await client.query(
    "INSERT INTO game_rounds (table_type,status,closes_at,quinte_pool,tirce_pool) VALUES ($1,'open',NOW()+($4*INTERVAL '1 second'),$2,$3) RETURNING *",
    [tableType, money(qCarry), money(tCarry), ROUND_SECONDS]
  )).rows[0];
}
async function ensureAllTables() {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const lock = await client.query("SELECT pg_try_advisory_xact_lock($1) AS locked", [GAME_LOCK_ID]);
    if (!lock.rows[0].locked) { await client.query("ROLLBACK"); return; }
    for (const tbl of TABLES) {
      const latest = (await client.query("SELECT * FROM game_rounds WHERE table_type=$1 ORDER BY id DESC LIMIT 1 FOR UPDATE", [tbl])).rows[0];
      if (!latest || latest.status === "cancelled") await createRoundInTx(client, tbl);
    }
    await client.query("COMMIT");
  } catch { await client.query("ROLLBACK").catch(() => {}); }
  finally { client.release(); }
}
async function finishRound(client, round, tickets, drawn) {
  const quinteWinners = tickets.filter(t => Array.isArray(t.numbers) && t.numbers.length === 5 && t.numbers.map(Number).every(n => drawn.includes(n)));
  const tirceWinners = tickets.filter(t => Number(t.matched_count) >= 3 && Number(t.matched_count) < 5);
  const quintePool = Number(round.quinte_pool || 0), tircePool = Number(round.tirce_pool || 0);
  let quintePaid = 0, tircePaid = 0, quinteCarry = 0, tirceCarry = 0;
  if (quinteWinners.length) {
    quintePaid = money(quintePool);
    const share = money(quintePaid / quinteWinners.length);
    for (const t of quinteWinners) {
      await client.query("UPDATE lucky_tickets SET status='winner', prize=COALESCE(prize,0)+$1 WHERE id=$2", [share, t.id]);
      await client.query("UPDATE users SET balance=balance+$1 WHERE id=$2", [share, t.user_id]);
    }
  } else { quinteCarry = quintePool; }
  if (tirceWinners.length) {
    tircePaid = money(tircePool);
    const share = money(tircePaid / tirceWinners.length);
    for (const t of tirceWinners) {
      if (!quinteWinners.some(w => Number(w.id) === Number(t.id))) {
        await client.query("UPDATE lucky_tickets SET status='tirce', prize=COALESCE(prize,0)+$1 WHERE id=$2", [share, t.id]);
      } else {
        await client.query("UPDATE lucky_tickets SET prize=COALESCE(prize,0)+$1 WHERE id=$2", [share, t.id]);
      }
      await client.query("UPDATE users SET balance=balance+$1 WHERE id=$2", [share, t.user_id]);
    }
  } else { tirceCarry = tircePool; }
  await client.query("UPDATE lucky_tickets SET status='played' WHERE round_id=$1 AND status='pending'", [round.id]);
  await client.query(
    "UPDATE game_rounds SET status='finished', drawn_numbers=$1, winner_ticket_id=$2, prize=$3, tirce_paid=$4, quinte_paid=$5, carryover=$6, quinte_carry=$7, tirce_carry=$8, finished_at=NOW() WHERE id=$9",
    [JSON.stringify(drawn), quinteWinners[0]?.id || null, money(quintePaid + tircePaid), tircePaid, quintePaid, money(quinteCarry + tirceCarry), money(quinteCarry), money(tirceCarry), round.id]
  );
}
let engineBusy = false;
async function engineStep() {
  if (engineBusy) return;
  engineBusy = true;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const lock = await client.query("SELECT pg_try_advisory_xact_lock($1) AS locked", [GAME_LOCK_ID]);
    if (!lock.rows[0].locked) { await client.query("ROLLBACK"); return; }
    for (const tbl of TABLES) {
      const round = (await client.query("SELECT * FROM game_rounds WHERE table_type=$1 ORDER BY id DESC LIMIT 1 FOR UPDATE", [tbl])).rows[0];
      if (!round || round.status === "cancelled") { await createRoundInTx(client, tbl); continue; }
      if (round.status === "finished") {
        if (round.finished_at && (Date.now() - new Date(round.finished_at).getTime() >= FINISHED_DISPLAY_MS)) await createRoundInTx(client, tbl);
        continue;
      }
      if (round.status === "open") {
        if (new Date(round.closes_at).getTime() > Date.now()) continue;
        const order = secureShuffle(Array.from({ length: 30 }, (_, i) => i + 1));
        await client.query("UPDATE game_rounds SET status='drawing', draw_order=$1, drawn_numbers='[]' WHERE id=$2", [JSON.stringify(order), round.id]);
        continue;
      }
      const drawn = Array.isArray(round.drawn_numbers) ? [...round.drawn_numbers] : [];
      const order = Array.isArray(round.draw_order) ? round.draw_order : [];
      if (drawn.length < order.length) drawn.push(Number(order[drawn.length]));
      const tickets = (await client.query("SELECT * FROM lucky_tickets WHERE round_id=$1 ORDER BY id", [round.id])).rows;
      for (const t of tickets) {
        const nums = Array.isArray(t.numbers) ? t.numbers.map(Number) : [];
        const matched = nums.filter(n => drawn.includes(n)).length;
        t.matched_count = matched;
        await client.query(
          "UPDATE lucky_tickets SET matched_count=$1, status=CASE WHEN $1 >= 3 AND $1 < 5 AND status='pending' THEN 'tirce' ELSE status END WHERE id=$2",
          [matched, t.id]
        );
      }
      const hasWinner = tickets.some(t => Array.isArray(t.numbers) && t.numbers.length === 5 && t.numbers.map(Number).every(n => drawn.includes(n)));
      await client.query("UPDATE game_rounds SET drawn_numbers=$1 WHERE id=$2", [JSON.stringify(drawn), round.id]);
      if (hasWinner || drawn.length >= 30) await finishRound(client, round, tickets, drawn);
    }
    await client.query("COMMIT");
  } catch (e) { await client.query("ROLLBACK").catch(() => {}); console.error("GAME ENGINE ERROR:", e); }
  finally { client.release(); engineBusy = false; }
}
app.get("/api/status", async (req, res) => {
  try { await pool.query("SELECT 1"); res.json({ ok: true, database: "connected", platform: "MADA MLALAO" }); }
  catch { res.status(500).json({ ok: false, database: "error" }); }
});
app.post("/api/register", async (req, res) => {
  try {
    let { username, nom, pays, numero, password, confirmPassword, ageConfirmed, termsAccepted } = req.body || {};
    username = String(username || "").trim();
    nom = String(nom || "").trim();
    pays = String(pays || "").trim();
    numero = normalizeNumero(numero);
    if (!username || !nom || !numero || !password) return res.status(400).json({ message: "Fenoy ny saha rehetra." });
    if (username.length < 3 || username.length > 30) return res.status(400).json({ message: "Username: 3 ka hatramin'ny 30 caractères." });
    if (!/^[a-zA-Z0-9_.-]+$/.test(username)) return res.status(400).json({ message: "Username: litera, isa, _, . na - ihany." });
    if (nom.length > 100 || numero.length < 8 || numero.length > 20) return res.status(400).json({ message: "Anarana na laharana tsy mety." });
    if (!/^[0-9]{6}$/.test(String(password))) return res.status(400).json({ message: "Mot de passe: 6 chiffres fotsiny - Ohatra : 123456" });
    if (password !== confirmPassword) return res.status(400).json({ message: "Tsy mitovy ny mot de passe." });
    if (ageConfirmed !== true || termsAccepted !== true) return res.status(400).json({ message: "Tsy maintsy manamarina ny taona sy manaiky ny fepetra ianao." });
    if (await findUserByNumero(numero)) return res.status(409).json({ message: "Efa misy kaonty mampiasa io laharana io." });
    if ((await pool.query("SELECT id FROM users WHERE LOWER(username)=LOWER($1) LIMIT 1", [username])).rows.length) return res.status(409).json({ message: "Efa misy mampiasa io username io." });
    const hash = await bcrypt.hash(password, 12);
    const walletCode = "ML-MGA-" + crypto.randomBytes(4).toString("hex").toUpperCase();
    const r = await pool.query(
      "INSERT INTO users (username,nom,pays,numero,password,address,age_confirmed,terms_accepted) VALUES ($1,$2,$3,$4,$5,$6,TRUE,TRUE) RETURNING id,username,nom,pays,numero,address,balance",
      [username, nom, pays, numero, hash, walletCode]
    );
    res.status(201).json({ message: "Kaonty voaforona soa aman-tsara. Afaka miditra ianao.", user: r.rows[0] });
  } catch (e) {
    if (e.code === "23505") return res.status(409).json({ message: "Efa misy io laharana na username io." });
    res.status(500).json({ message: "Tsy nahomby ny famoronana kaonty." });
  }
});
app.post("/api/login", async (req, res) => {
  try {
    const { numero, password } = req.body || {};
    if (!numero || !password) return res.status(400).json({ message: "Fenoy ny numéro sy mot de passe." });
    const user = await findUserByNumero(numero);
    if (!user) return res.status(401).json({ message: "Tsy hita ny kaonty. Hamarino ny laharana." });
    if (!(await bcrypt.compare(password, user.password))) return res.status(401).json({ message: "Mot de passe diso." });
    res.json({ token: jwt.sign({ id: user.id }, JWT_SECRET, { expiresIn: "7d" }), user: publicUser(user) });
  } catch { res.status(500).json({ message: "Erreur serveur lors de la connexion." }); }
});
app.get("/api/me", auth, async (req, res) => {
  try {
    const user = await getUser(req);
    if (!user) return res.status(404).json({ message: "Kaonty tsy hita." });
    res.json({ user: publicUser(user) });
  } catch { res.status(500).json({ message: "Tsy afaka maka ny mombamomba ny kaonty." }); }
});
app.get("/api/wallets", (req, res) => res.json({ wallets }));
app.post("/api/deposit", auth, async (req, res) => {
  try {
    const user = await getUser(req);
    if (!user) return res.status(404).json({ message: "Kaonty tsy hita." });
    const { walletId, amount, reference, proof } = req.body || {};
    const wallet = wallets.find(w => w.id === String(walletId || ""));
    const value = Number(amount);
    if (!wallet) return res.status(400).json({ message: "Safidio aloha ny fomba fandoavana." });
    if (!Number.isFinite(value) || value <= 0) return res.status(400).json({ message: "Ampidiro ny vola marina." });
    if (wallet.currency !== "MGA") return res.status(400).json({ message: "MGA ihany - Mobile Money ihany." });
    if (value < MIN_DEPOSIT) return res.status(400).json({ message: "Minimum Dépôt : 500 MGA." });
    const ref = String(reference || "").trim();
    if (!ref) return res.status(400).json({ message: "Référence de paiement obligatoire." });
    const proofStr = String(proof || "").trim();
    if (proofStr.length > 1400000) return res.status(400).json({ message: "Capture d'écran ngeza loatra." });
    const r = await pool.query(
      "INSERT INTO deposits (user_id,nom,numero,method,amount,reference,status,date,wallet_id,currency,proof) VALUES ($1,$2,$3,$4,$5,$6,'pending',$7,$8,$9,$10) RETURNING id",
      [user.id, user.nom, user.numero, wallet.network + " (" + wallet.address + ")", value, ref, now(), wallet.id, "MGA", proofStr]
    );
    res.status(201).json({ message: "Demande dépôt voaray. En vérification admin.", depositId: r.rows[0].id });
  } catch { res.status(500).json({ message: "Tsy nahomby ny fangatahana dépôt." }); }
});
app.post("/api/withdraw", auth, async (req, res) => {
  const client = await pool.connect();
  try {
    const body = req.body || {};
    const amount = Number(body.amount);
    const method = String(body.method || "").trim();
    const destination = String(body.destination || "").trim();
    const principalWallet = String(body.principalWallet || OWNER_COMMISSION_ADDRESS).trim();
    if (!Number.isFinite(amount) || amount < MIN_WITHDRAW) return res.status(400).json({ message: "Retrait minimum : 1 000 MGA." });
    if (!method || !destination) return res.status(400).json({ message: "Fenoy ny fomba handraisana sy numéro/adresse." });
    const minutes = madagascarMinutes();
    if (minutes < 510 || minutes >= 1080) return res.status(400).json({ message: "Retrait azo atao amin'ny 08:30 hatramin'ny 18:00 ora Madagascar." });
    await client.query("BEGIN");
    const user = (await client.query("SELECT * FROM users WHERE id=$1 FOR UPDATE", [req.user.id])).rows[0];
    if (!user) { await client.query("ROLLBACK"); return res.status(404).json({ message: "Kaonty tsy hita." }); }
    const recent = await client.query("SELECT id FROM withdrawals WHERE user_id=$1 AND status IN ('pending','approved') AND created_at > NOW()-INTERVAL '24 hours' LIMIT 1", [user.id]);
    if (recent.rows.length) { await client.query("ROLLBACK"); return res.status(429).json({ message: "Retrait iray ihany no azo atao ao anatin'ny 24 ora." }); }
    if (Number(user.balance || 0) < amount) { await client.query("ROLLBACK"); return res.status(400).json({ message: "Solde insuffisant." }); }
    const fee = money(amount * WITHDRAW_FEE_RATE), payout = money(amount - fee);
    await client.query("UPDATE users SET balance=balance-$1 WHERE id=$2", [amount, user.id]);
    const ins = await client.query(
      "INSERT INTO withdrawals (user_id,nom,numero,amount,fee,payout,method,destination,principal_wallet,status) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'pending') RETURNING id",
      [user.id, user.nom, user.numero, amount, fee, payout, method, destination, principalWallet]
    );
    await client.query("COMMIT");
    res.status(201).json({ message: "Demande retrait voaray (soumise à 1 à 4 minutes).", withdrawal: { id: ins.rows[0].id, amount, fee, payout, status: "pending" } });
  } catch { await client.query("ROLLBACK").catch(() => {}); res.status(500).json({ message: "Erreur lors de la demande retrait." }); }
  finally { client.release(); }
});
app.get("/api/history", auth, async (req, res) => {
  try {
    const [d, w, t] = await Promise.all([
      pool.query("SELECT id,method,amount,reference,status,currency,date,created_at FROM deposits WHERE user_id=$1 ORDER BY id DESC", [req.user.id]),
      pool.query("SELECT id,amount,fee,payout,method,destination,principal_wallet,status,created_at,processed_at FROM withdrawals WHERE user_id=$1 ORDER BY id DESC", [req.user.id]),
      pool.query("SELECT id,numbers,category,stake,matched_count,status,prize,round_id,created_at FROM lucky_tickets WHERE user_id=$1 ORDER BY id DESC", [req.user.id])
    ]);
    res.json({
      deposits: d.rows.map(x => ({ ...x, amount: Number(x.amount || 0) })),
      withdrawals: w.rows.map(x => ({ ...x, amount: Number(x.amount || 0), fee: Number(x.fee || 0), payout: Number(x.payout || 0) })),
      tickets: t.rows.map(x => ({ ...x, stake: Number(x.stake || 0), prize: Number(x.prize || 0) }))
    });
  } catch { res.status(500).json({ message: "Tsy afaka maka ny historique." }); }
});
app.post("/api/support", auth, async (req, res) => {
  try {
    const user = await getUser(req);
    const message = String((req.body || {}).message || "").trim();
    if (!user) return res.status(404).json({ message: "Kaonty tsy hita." });
    if (!message || message.length > 5000) return res.status(400).json({ message: "Hafatra tsy mety na lava loatra." });
    await pool.query("INSERT INTO supports(user_id,nom,numero,message,date) VALUES($1,$2,$3,$4,$5)", [user.id, user.nom, user.numero, message, now()]);
    res.json({ message: "Hafatra voaray. Handinika izany ny admin." });
  } catch { res.status(500).json({ message: "Tsy afaka mandefa hafatra amin'izao fotoana izao." }); }
});
app.post("/api/change-password", auth, async (req, res) => {
  try {
    const user = await getUser(req);
    const { oldPassword, newPassword } = req.body || {};
    if (!user) return res.status(404).json({ message: "Kaonty tsy hita." });
    if (!oldPassword || !newPassword) return res.status(400).json({ message: "Fenoy ny mot de passe taloha sy vaovao." });
    if (!/^[0-9]{6}$/.test(String(newPassword))) return res.status(400).json({ message: "Mot de passe vaovao: 6 chiffres fotsiny." });
    if (!(await bcrypt.compare(oldPassword, user.password))) return res.status(400).json({ message: "Mot de passe taloha diso." });
    await pool.query("UPDATE users SET password=$1 WHERE id=$2", [await bcrypt.hash(newPassword, 12), user.id]);
    res.json({ message: "Mot de passe voaova soa aman-tsara." });
  } catch { res.status(500).json({ message: "Tsy nahomby ny fanovana mot de passe." }); }
});
app.post("/api/lucky/enter", auth, async (req, res) => {
  const client = await pool.connect();
  try {
    const body = req.body || {};
    const tickets = body.tickets;
    if (!Array.isArray(tickets) || tickets.length < 2 || tickets.length > 5) return res.status(400).json({ message: "Ticket 2 farafahakeliny ary 5 farafahabetsany." });
    const tableType = String(body.table || tickets[0]?.category || "PETIT").toUpperCase();
    if (!TABLES.includes(tableType)) return res.status(400).json({ message: "Table tsy mety." });
    const cleanTickets = [];
    let total = 0;
    for (const t of tickets) {
      const category = String(t.category || tableType).toUpperCase();
      const numbers = Array.isArray(t.numbers) ? t.numbers.map(Number) : [];
      if (category !== tableType) return res.status(400).json({ message: "Ticket rehetra dia tokony ho ao amin'ny table " + tableType + "." });
      if (numbers.length !== 5 || numbers.some(n => !Number.isInteger(n) || n < 1 || n > 30) || new Set(numbers).size !== 5) {
        return res.status(400).json({ message: "Ticket tsirairay dia mila isa 5 samihafa (1-30)." });
      }
      total += PRICES[category];
      cleanTickets.push({ category, numbers, stake: PRICES[category] });
    }
    total = money(total);
    await client.query("BEGIN");
    const lock = await client.query("SELECT pg_try_advisory_xact_lock($1) AS locked", [GAME_LOCK_ID]);
    if (!lock.rows[0].locked) { await client.query("ROLLBACK"); return res.status(409).json({ message: "Miandry kely azafady, misy tirage karakaraina." }); }
    const user = (await client.query("SELECT * FROM users WHERE id=$1 FOR UPDATE", [req.user.id])).rows[0];
    if (!user) { await client.query("ROLLBACK"); return res.status(404).json({ message: "Kaonty tsy hita." }); }
    if (Number(user.balance || 0) < total) { await client.query("ROLLBACK"); return res.status(400).json({ message: "Solde insuffisant. Ilaina: " + total.toLocaleString("fr-FR") + " MGA" }); }
    let round = (await client.query("SELECT * FROM game_rounds WHERE table_type=$1 ORDER BY id DESC LIMIT 1 FOR UPDATE", [tableType])).rows[0];
    if (!round || round.status === "cancelled" || (round.status === "finished" && Date.now() - new Date(round.finished_at).getTime() >= FINISHED_DISPLAY_MS)) {
      round = await createRoundInTx(client, tableType);
    }
    if (round.status !== "open" || new Date(round.closes_at).getTime() <= Date.now()) {
      await client.query("ROLLBACK");
      return res.status(409).json({ message: "Mandeha ny tirage amin'ity table ity. Tsy afaka mandefa na manapaka ticket raha tsy tapitra." });
    }
    const commission = money(total * COMMISSION_RATE), net = money(total - commission), tircePart = money(net * TIRCE_RATE), quintePart = money(net - tircePart);
    await client.query("UPDATE users SET balance=balance-$1 WHERE id=$2", [total, user.id]);
    await client.query("UPDATE game_rounds SET total_stake=total_stake+$1, commission=commission+$2, tirce_pool=tirce_pool+$3, quinte_pool=quinte_pool+$4 WHERE id=$5", [total, commission, tircePart, quintePart, round.id]);
    await client.query("UPDATE platform_wallet SET commission_balance=commission_balance+$1 WHERE id=1", [commission]);
    const savedTickets = [];
    for (const t of cleanTickets) {
      const saved = await client.query(
        "INSERT INTO lucky_tickets (user_id,numbers,round_id,category,stake,matched_count,status,prize) VALUES($1,$2,$3,$4,$5,0,'pending',0) RETURNING id,numbers,category,stake,matched_count,status",
        [user.id, JSON.stringify(t.numbers), round.id, t.category, t.stake]
      );
      savedTickets.push(saved.rows[0]);
    }
    await client.query("COMMIT");
    res.status(201).json({ message: "Ticket voaray (tsy azo averina). Mirary soa!", charged: total, roundId: round.id, tickets: savedTickets });
  } catch (e) { await client.query("ROLLBACK").catch(() => {}); console.error("LUCKY ENTER ERROR:", e); res.status(500).json({ message: "Tsy nahomby ny fandraisana ticket." }); }
  finally { client.release(); }
});

app.get("/api/lucky/state", auth, async (req, res) => {
  try {
    const reqTable = String(req.query.table || "PETIT").toUpperCase();
    const activeTable = TABLES.includes(reqTable) ? reqTable : "PETIT";
    const tables = [];
    let selectedRound = null;

    for (const tbl of TABLES) {
      const r = (await pool.query(
        "SELECT * FROM game_rounds WHERE table_type=$1 ORDER BY id DESC LIMIT 1",
        [tbl]
      )).rows[0];

      if (r) {
        tables.push({
          table: tbl,
          price: PRICES[tbl],
          id: r.id,
          status: r.status,
          closesAt: r.closes_at,
          drawnNumbers: r.drawn_numbers || [],
          winnerTicketId: r.winner_ticket_id,
          prize: Number(r.prize || 0)
        });

        if (tbl === activeTable) selectedRound = r;
      }
    }

    if (!selectedRound) {
      return res.json({
        table: activeTable,
        tables,
        round: null,
        drawnNumbers: [],
        tickets: [],
        bettors: [],
        bettorsCount: 0,
        totalStake: 0,
        wins: []
      });
    }

    const t = await pool.query(
      `SELECT id,numbers,category,stake,matched_count,status,prize
       FROM lucky_tickets
       WHERE round_id=$1 AND user_id=$2
       ORDER BY id`,
      [selectedRound.id, req.user.id]
    );

    // Membres rehetra nametraka mise sy ny totalin'ny mise tsirairay
    const bettorsQ = await pool.query(
      `SELECT
         u.id AS user_id,
         u.username,
         u.nom,
         COUNT(l.id)::int AS tickets,
         COALESCE(SUM(l.stake),0) AS total_stake
       FROM lucky_tickets l
       JOIN users u ON u.id=l.user_id
       WHERE l.round_id=$1
       GROUP BY u.id,u.username,u.nom
       ORDER BY SUM(l.stake) DESC`,
      [selectedRound.id]
    );

    const bettors = bettorsQ.rows.map(r => ({
      userId: Number(r.user_id),
      name: r.username || r.nom || "Membre",
      initial: String(r.username || r.nom || "M").slice(0,1).toUpperCase(),
      tickets: Number(r.tickets || 0),
      stake: Number(r.total_stake || 0)
    }));

    // Ireo ticket efa nahazo Tierce na Quinte
    const winsQ = await pool.query(
      `SELECT
         l.id AS ticket_id,
         l.user_id,
         u.username,
         u.nom,
         l.matched_count,
         l.prize,
         l.status
       FROM lucky_tickets l
       JOIN users u ON u.id=l.user_id
       WHERE l.round_id=$1
         AND l.matched_count >= 3
       ORDER BY l.matched_count DESC,l.id`,
      [selectedRound.id]
    );

    const wins = winsQ.rows.map(r => ({
      ticketId: Number(r.ticket_id),
      userId: Number(r.user_id),
      name: r.username || r.nom || "Membre",
      matched: Number(r.matched_count || 0),
      type: Number(r.matched_count) >= 5 ? "QUINTE" : "TIERCE",
      prize: Number(r.prize || 0)
    }));

    const bettorsCount = bettors.length;
    const totalStake = Number(selectedRound.total_stake || 0);

    res.json({
      table: activeTable,
      tables,
      bettors,
      bettorsCount,
      totalStake,
      wins,
      round: {
        id: selectedRound.id,
        table: activeTable,
        status: selectedRound.status,
        closesAt: selectedRound.closes_at,
        drawnNumbers: selectedRound.drawn_numbers || [],
        winnerTicketId: selectedRound.winner_ticket_id,
        prize: Number(selectedRound.prize || 0),
        totalStake
      },
      drawnNumbers: selectedRound.drawn_numbers || [],
      tickets: t.rows.map(x => ({
        ...x,
        stake: Number(x.stake || 0),
        prize: Number(x.prize || 0)
      }))
    });

  } catch (e) {
    console.error("LUCKY STATE ERROR:", e);
    res.status(500).json({
      message: "Tsy afaka maka ny état du tirage."
    });
  }
});

  try {
    const reqTable = String(req.query.table || "PETIT").toUpperCase();
    const activeTable = TABLES.includes(reqTable) ? reqTable : "PETIT";
    const tables = [];
    let selectedRound = null;
    for (const tbl of TABLES) {
      const r = (await pool.query("SELECT * FROM game_rounds WHERE table_type=$1 ORDER BY id DESC LIMIT 1", [tbl])).rows[0];
      if (r) {
        tables.push({ table: tbl, price: PRICES[tbl], id: r.id, status: r.status, closesAt: r.closes_at, drawnNumbers: r.drawn_numbers || [], winnerTicketId: r.winner_ticket_id, prize: Number(r.prize || 0) });
        if (tbl === activeTable) selectedRound = r;
      }
    }
    if (!selectedRound) return res.json({ table: activeTable, tables, round: null, drawnNumbers: [], tickets: [], bettors: [], bettorsCount: 0 });
    const t = await pool.query("SELECT id,numbers,category,stake,matched_count,status,prize FROM lucky_tickets WHERE round_id=$1 AND user_id=$2 ORDER BY id", [selectedRound.id, req.user.id]);
    // ✅ VAOVAO - ITO IHANY NO NOVAINA - Manisa ny membre rehetra nametraka mise @ ity round ity - Ho an'ny avatar Lotto90
    const bettorsQ = await pool.query("SELECT u.username, u.nom, COUNT(l.id) AS tickets FROM lucky_tickets l JOIN users u ON u.id=l.user_id WHERE l.round_id=$1 GROUP BY u.id, u.username, u.nom ORDER BY tickets DESC LIMIT 20", [selectedRound.id]);
    const bettors = bettorsQ.rows.map(r => ({ name: r.username || r.nom || "Membre", initial: String(r.username || r.nom || "M").slice(0,1).toUpperCase(), tickets: Number(r.tickets || 0) }));
    const bettorsCount = bettorsQ.rows.length;
    res.json({
      table: activeTable, tables, bettors, bettorsCount,
      round: { id: selectedRound.id, table: activeTable, status: selectedRound.status, closesAt: selectedRound.closes_at, drawnNumbers: selectedRound.drawn_numbers || [], winnerTicketId: selectedRound.winner_ticket_id, prize: Number(selectedRound.prize || 0), totalStake: Number(selectedRound.total_stake || 0) },
      drawnNumbers: selectedRound.drawn_numbers || [],
      tickets: t.rows.map(x => ({ ...x, stake: Number(x.stake || 0), prize: Number(x.prize || 0) }))
    });
  } catch (e) { console.error("LUCKY STATE ERROR:", e); res.status(500).json({ message: "Tsy afaka maka ny état du tirage." }); }
});
app.get("/api/admin/members", isAdmin, async (req, res) => {
  try { res.json({ members: (await pool.query("SELECT id,username,nom,pays,numero,address,balance,created_at FROM users ORDER BY id DESC")).rows }); }
  catch { res.status(500).json({ message: "Tsy afaka maka ny lisitry ny mpikambana." }); }
});
app.get("/api/admin/deposits", isAdmin, async (req, res) => {
  try { res.json({ deposits: (await pool.query("SELECT d.*, COALESCE(u.address,'') AS user_address FROM deposits d LEFT JOIN users u ON u.id=d.user_id ORDER BY d.id DESC")).rows }); }
  catch { res.status(500).json({ message: "Tsy afaka maka ny dépôts." }); }
});
app.get("/api/admin/withdrawals", isAdmin, async (req, res) => {
  try { res.json({ withdrawals: (await pool.query("SELECT w.*, COALESCE(u.address,'') AS user_address FROM withdrawals w LEFT JOIN users u ON u.id=w.user_id ORDER BY w.id DESC")).rows }); }
  catch { res.status(500).json({ message: "Tsy afaka maka ny retraits." }); }
});
app.get("/api/admin/support", isAdmin, async (req, res) => {
  try { res.json({ support: (await pool.query("SELECT s.*, COALESCE(u.address,'') AS user_address FROM supports s LEFT JOIN users u ON u.id=s.user_id ORDER BY s.id DESC")).rows }); }
  catch { res.status(500).json({ message: "Tsy afaka maka ny hafatra support." }); }
});
app.get("/api/admin/stats", isAdmin, async (req, res) => {
  try {
    const [u, p, w, d] = await Promise.all([
      pool.query("SELECT COUNT(*) AS total FROM users"),
      pool.query("SELECT COUNT(*) AS total FROM deposits WHERE status='pending'"),
      pool.query("SELECT commission_balance, commission_address FROM platform_wallet WHERE id=1"),
      pool.query("SELECT * FROM deposits ORDER BY id DESC LIMIT 20")
    ]);
    res.json({
      users: Number(u.rows[0].total), pendingDeposits: Number(p.rows[0].total),
      commissionBalance: Number(w.rows[0]?.commission_balance || 0),
      commissionAddress: w.rows[0]?.commission_address || OWNER_COMMISSION_ADDRESS,
      transactions: d.rows.map(x => ({ id: x.id, type: "deposit", amount: Number(x.amount || 0), currency: x.currency, numero: x.numero, proof: x.reference, status: x.status }))
    });
  } catch { res.status(500).json({ message: "Tsy afaka maka ny statistiques." }); }
});
app.post("/api/admin/validate", isAdmin, async (req, res) => {
  const client = await pool.connect();
  try {
    const { type, id, action, convertedMGA } = req.body || {};
    const recordId = Number(id);
    if (!Number.isInteger(recordId) || recordId <= 0) return res.status(400).json({ message: "ID tsy mety." });
    if (!["approve", "reject"].includes(action)) return res.status(400).json({ message: "Action tsy mety." });
    if (!["deposit", "withdrawal"].includes(type)) return res.status(400).json({ message: "Type tsy tohanana." });
    await client.query("BEGIN");
    if (type === "deposit") {
      const dep = (await client.query("SELECT * FROM deposits WHERE id=$1 FOR UPDATE", [recordId])).rows[0];
      if (!dep) { await client.query("ROLLBACK"); return res.status(404).json({ message: "Dépôt tsy hita." }); }
      if (dep.status !== "pending") { await client.query("ROLLBACK"); return res.status(409).json({ message: "Efa voakarakara io dépôt io." }); }
      if (action === "approve") {
        const mga = Number(convertedMGA) > 0 ? Number(convertedMGA) : Number(dep.amount);
        if (!Number.isFinite(mga) || mga <= 0) { await client.query("ROLLBACK"); return res.status(400).json({ message: "Ampidiro ny vola MGA marina hankatoavina." }); }
        if (mga < MIN_DEPOSIT) { await client.query("ROLLBACK"); return res.status(400).json({ message: "Minimum Dépôt : 500 MGA." }); }
        await client.query("UPDATE users SET balance=balance+$1 WHERE id=$2", [money(mga), dep.user_id]);
        await client.query("UPDATE deposits SET status='approved',amount=$1,currency='MGA' WHERE id=$2", [money(mga), dep.id]);
      } else {
        await client.query("UPDATE deposits SET status='rejected' WHERE id=$1", [dep.id]);
      }
      await client.query("COMMIT");
      return res.json({ message: action === "approve" ? "Dépôt approuvé. Solde mis à jour." : "Dépôt refusé." });
    }
    const wd = (await client.query("SELECT * FROM withdrawals WHERE id=$1 FOR UPDATE", [recordId])).rows[0];
    if (!wd) { await client.query("ROLLBACK"); return res.status(404).json({ message: "Retrait tsy hita." }); }
    if (wd.status !== "pending") { await client.query("ROLLBACK"); return res.status(409).json({ message: "Efa voakarakara io retrait io." }); }
    if (action === "approve") {
      await client.query("UPDATE withdrawals SET status='approved',processed_at=NOW() WHERE id=$1", [wd.id]);
    } else {
      await client.query("UPDATE users SET balance=balance+$1 WHERE id=$2", [wd.amount, wd.user_id]);
      await client.query("UPDATE withdrawals SET status='rejected',processed_at=NOW() WHERE id=$1", [wd.id]);
    }
    await client.query("COMMIT");
    return res.json({ message: action === "approve" ? "Retrait approuvé." : "Retrait refusé. Vola naverina tamin'ny solde." });
  } catch (e) { await client.query("ROLLBACK").catch(() => {}); console.error("ADMIN VALIDATION ERROR:", e); res.status(500).json({ message: "Erreur lors de la validation." }); }
  finally { client.release(); }
});
function sendAdminFile(res, preferred){
  const p1 = path.join(__dirname, preferred);
  if(fs.existsSync(p1)) { res.set("Cache-Control", "no-store, no-cache, must-revalidate"); return res.sendFile(p1); }
  const p2 = path.join(__dirname, "admin.html");
  if(fs.existsSync(p2)) { res.set("Cache-Control", "no-store, no-cache, must-revalidate"); return res.sendFile(p2); }
  const p3 = path.join(__dirname, "admin-central.html");
  if(fs.existsSync(p3)) { res.set("Cache-Control", "no-store, no-cache, must-revalidate"); return res.sendFile(p3); }
  return res.status(404).send("Admin tsy hita - Upload admin.html na admin-central.html");
}
app.get("/", (req, res) => { res.set("Cache-Control", "no-store, no-cache, must-revalidate"); res.set("Pragma", "no-cache"); res.set("Expires", "0"); res.sendFile(path.join(__dirname, "index.html")); });
app.get("/admin", (req, res) => sendAdminFile(res, "admin.html"));
app.get("/admin.html", (req, res) => sendAdminFile(res, "admin.html"));
app.get("/admin-central", (req, res) => sendAdminFile(res, "admin-central.html"));
app.get("/admin-central.html", (req, res) => sendAdminFile(res, "admin-central.html"));
app.use((req, res) => {
  if (req.path.startsWith("/api/")) return res.status(404).json({ message: "Route API tsy hita." });
  res.status(404).send("Page introuvable.");
});
async function startServer() {
  try {
    await initDB();
    await ensureAllTables();
    app.listen(PORT, () => console.log("MADA MLALAO démarré sur le port " + PORT));
    setInterval(() => engineStep().catch(e => console.error("ENGINE ERROR:", e)), 2000);
  } catch (e) { console.error("ERREUR INITIALISATION POSTGRESQL:", e); process.exit(1); }
}
startServer();
