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

if (!DATABASE_URL) {
  console.error("DATABASE_URL manquant.");
  process.exit(1);
}
if (!JWT_SECRET || JWT_SECRET.length < 32) {
  console.error("JWT_SECRET >= 32 caractères.");
  process.exit(1);
}

app.use(express.json({ limit: "2mb" }));
app.use(express.static(path.join(__dirname), {
  maxAge: 0,
  etag: false,
  lastModified: false,
  setHeaders: (res) => {
    res.set("Cache-Control", "no-store, no-cache, must-revalidate");
    res.set("Pragma", "no-cache");
    res.set("Expires", "0");
  }
}));

const useSSL = DATABASE_URL.includes("render.com") || DATABASE_URL.includes("sslmode=require");
const pool = new Pool({
  connectionString: DATABASE_URL,
  ssl: useSSL ? { rejectUnauthorized: false } : undefined
});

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
  { id: "yas", network: "YAS MONEY", address: "0340262175 - Nom: Paul", type: "mobile", currency: "MGA" },
  { id: "orange", network: "ORANGE MONEY", address: "0373569233 - Nom: Romario", type: "mobile", currency: "MGA" },
  { id: "airtel", network: "AIRTEL MONEY", address: "0352368915 - Nom: Romario", type: "mobile", currency: "MGA" }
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

  if (d.startsWith("261")) {
    const l = d.slice(3);
    v.push("0" + l, l, "+0" + l);
  }
  if (d.startsWith("0")) {
    v.push("+261" + d.slice(1), "261" + d.slice(1), "+0" + d.slice(1));
  }
  return [...new Set(v.filter(Boolean))];
}

async function findUserByNumero(numero) {
  const v = numeroVariants(numero);
  if (!v.length) return null;
  return (await pool.query(
    "SELECT * FROM users WHERE numero = ANY($1) LIMIT 1",
    [v]
  )).rows[0] || null;
}

async function getUser(req) {
  return (await pool.query(
    "SELECT * FROM users WHERE id=$1",
    [req.user.id]
  )).rows[0] || null;
}

function publicUser(u) {
  return {
    id: u.id,
    username: u.username || "",
    nom: u.nom,
    pays: u.pays,
    numero: u.numero,
    address: u.address || "",
    balance: Number(u.balance || 0)
  };
}

function auth(req, res, next) {
  const h = req.headers.authorization || "";
  const token = h.startsWith("Bearer ") ? h.slice(7) : "";

  if (!token) {
    return res.status(401).json({ message: "Tsy mbola niditra ianao. Midira indray." });
  }

  try {
    req.user = jwt.verify(token, JWT_SECRET);
    next();
  } catch {
    return res.status(401).json({ message: "Session tapitra. Midira indray." });
  }
}

function isAdmin(req, res, next) {
  if (!ADMIN_KEY) {
    return res.status(503).json({ message: "ADMIN_KEY tsy mbola voafaritra ao amin'ny Render." });
  }
  if (req.headers["x-admin-key"] !== ADMIN_KEY) {
    return res.status(403).json({ message: "ADMIN_KEY diso na tsy nahazo alalana." });
  }
  next();
}

function secureShuffle(arr) {
  const r = [...arr];
  for (let i = r.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    [r[i], r[j]] = [r[j], r[i]];
  }
  return r;
}

function madagascarMinutes() {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Indian/Antananarivo",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23"
  }).formatToParts(new Date());

  return Number(parts.find(p => p.type === "hour").value) * 60
    + Number(parts.find(p => p.type === "minute").value);
}

async function initDB() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id SERIAL PRIMARY KEY,
      nom TEXT NOT NULL,
      pays TEXT,
      numero TEXT UNIQUE NOT NULL,
      password TEXT NOT NULL,
      withdrawal_password TEXT,
      balance NUMERIC(18,2) DEFAULT 0,
      address TEXT DEFAULT '',
      username TEXT,
      age_confirmed BOOLEAN DEFAULT FALSE,
      terms_accepted BOOLEAN DEFAULT FALSE,
      created_at TIMESTAMPTZ DEFAULT NOW()
    );

    ALTER TABLE users ADD COLUMN IF NOT EXISTS username TEXT;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS withdrawal_password TEXT;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS balance NUMERIC(18,2) DEFAULT 0;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS address TEXT DEFAULT '';

    CREATE TABLE IF NOT EXISTS deposits (
      id SERIAL PRIMARY KEY,
      user_id INTEGER REFERENCES users(id),
      nom TEXT,
      numero TEXT,
      method TEXT,
      amount NUMERIC(18,2) DEFAULT 0,
      reference TEXT,
      status TEXT DEFAULT 'pending',
      date TEXT,
      wallet_id TEXT,
      currency TEXT DEFAULT 'MGA',
      proof TEXT,
      created_at TIMESTAMPTZ DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS withdrawals (
      id SERIAL PRIMARY KEY,
      user_id INTEGER REFERENCES users(id),
      nom TEXT,
      numero TEXT,
      amount NUMERIC(18,2) DEFAULT 0,
      fee NUMERIC(18,2) DEFAULT 0,
      payout NUMERIC(18,2) DEFAULT 0,
      method TEXT,
      destination TEXT,
      principal_wallet TEXT,
      status TEXT DEFAULT 'pending',
      created_at TIMESTAMPTZ DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS supports (
      id SERIAL PRIMARY KEY,
      user_id INTEGER REFERENCES users(id),
      nom TEXT,
      numero TEXT,
      message TEXT,
      date TEXT,
      created_at TIMESTAMPTZ DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS game_rounds (
      id SERIAL PRIMARY KEY,
      table_type TEXT NOT NULL,
      status TEXT DEFAULT 'open',
      opened_at TIMESTAMPTZ DEFAULT NOW(),
      closes_at TIMESTAMPTZ NOT NULL,
      finished_at TIMESTAMPTZ,
      total_stake NUMERIC(18,2) DEFAULT 0,
      tirce_pool NUMERIC(18,2) DEFAULT 0,
      quinte_pool NUMERIC(18,2) DEFAULT 0,
      draw_order INTEGER[] DEFAULT '{}',
      drawn_numbers INTEGER[] DEFAULT '{}',
      commission NUMERIC(18,2) DEFAULT 0,
      tirce_paid NUMERIC(18,2) DEFAULT 0,
      quinte_paid NUMERIC(18,2) DEFAULT 0,
      winner_ticket_id INTEGER,
      prize NUMERIC(18,2) DEFAULT 0,
      tirce_carry NUMERIC(18,2) DEFAULT 0,
      quinte_carry NUMERIC(18,2) DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS lucky_tickets (
      id SERIAL PRIMARY KEY,
      round_id INTEGER REFERENCES game_rounds(id),
      user_id INTEGER REFERENCES users(id),
      table_type TEXT,
      numbers INTEGER[] NOT NULL,
      stake NUMERIC(18,2) DEFAULT 0,
      status TEXT DEFAULT 'pending',
      matched_count INTEGER DEFAULT 0,
      prize NUMERIC(18,2) DEFAULT 0,
      created_at TIMESTAMPTZ DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS platform_wallet (
      id INTEGER PRIMARY KEY DEFAULT 1,
      commission_balance NUMERIC(18,2) DEFAULT 0
    );

    INSERT INTO platform_wallet(id, commission_balance)
    VALUES(1,0)
    ON CONFLICT(id) DO NOTHING;

    ALTER TABLE game_rounds ADD COLUMN IF NOT EXISTS tirce_pool NUMERIC(18,2) DEFAULT 0;
    ALTER TABLE game_rounds ADD COLUMN IF NOT EXISTS quinte_pool NUMERIC(18,2) DEFAULT 0;
    ALTER TABLE game_rounds ADD COLUMN IF NOT EXISTS tirce_carry NUMERIC(18,2) DEFAULT 0;
    ALTER TABLE game_rounds ADD COLUMN IF NOT EXISTS quinte_carry NUMERIC(18,2) DEFAULT 0;
  `);
}

async function createRoundInTx(client, tableType) {
  const existing = await client.query(
    `SELECT * FROM game_rounds
     WHERE table_type=$1 AND status='open'
     ORDER BY id DESC LIMIT 1 FOR UPDATE`,
    [tableType]
  );

  if (existing.rows.length) return existing.rows[0];

  const previous = await client.query(
    `SELECT tirce_carry,quinte_carry
     FROM game_rounds
     WHERE table_type=$1
     ORDER BY id DESC LIMIT 1`,
    [tableType]
  );

  const tirceCarry = Number(previous.rows[0]?.tirce_carry || 0);
  const quinteCarry = Number(previous.rows[0]?.quinte_carry || 0);

  const result = await client.query(
    `INSERT INTO game_rounds
      (table_type,status,opened_at,closes_at,tirce_pool,quinte_pool)
     VALUES($1,'open',NOW(),NOW()+($2 * INTERVAL '1 second'),$3,$4)
     RETURNING *`,
    [tableType, ROUND_SECONDS, tirceCarry, quinteCarry]
  );

  return result.rows[0];
}
async function ensureAllTables() {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    for (const tableType of TABLES) {
      await createRoundInTx(client, tableType);
    }

    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    console.error("ensureAllTables:", err);
  } finally {
    client.release();
  }
}

async function getActiveRound(tableType) {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");
    const round = await createRoundInTx(client, tableType);
    await client.query("COMMIT");
    return round;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

async function processRound(tableType) {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const lock = await client.query(
      "SELECT pg_try_advisory_xact_lock($1) AS locked",
      [GAME_LOCK_ID]
    );

    if (!lock.rows[0].locked) {
      await client.query("ROLLBACK");
      return;
    }

    const result = await client.query(
      `SELECT * FROM game_rounds
       WHERE table_type=$1 AND status='open'
         AND closes_at <= NOW()
       ORDER BY id DESC LIMIT 1 FOR UPDATE`,
      [tableType]
    );

    if (!result.rows.length) {
      await client.query("COMMIT");
      return;
    }

    const round = result.rows[0];

    await client.query(
      "UPDATE game_rounds SET status='drawing' WHERE id=$1",
      [round.id]
    );

    const ticketsResult = await client.query(
      `SELECT * FROM lucky_tickets
       WHERE round_id=$1 AND status='pending'
       ORDER BY id ASC`,
      [round.id]
    );

    const tickets = ticketsResult.rows;
    const drawOrder = secureShuffle(
      Array.from({ length: 90 }, (_, i) => i + 1)
    );

    const drawn = [];
    let winner = null;

    for (const number of drawOrder) {
      drawn.push(number);

      for (const ticket of tickets) {
        const nums = Array.isArray(ticket.numbers)
          ? ticket.numbers.map(Number)
          : [];

        const matched = nums.filter(n => drawn.includes(n)).length;

        if (matched > Number(ticket.matched_count || 0)) {
          await client.query(
            "UPDATE lucky_tickets SET matched_count=$1 WHERE id=$2",
            [matched, ticket.id]
          );
        }

        if (matched >= 5 && !winner) {
          winner = ticket;
        }
      }

      if (winner) break;
    }

    const totalStake = Number(round.total_stake || 0);
    const commission = money(totalStake * COMMISSION_RATE);
    const tircePool = Number(round.tirce_pool || 0);
    const quintePool = Number(round.quinte_pool || 0);

    let prize = 0;

    if (winner) {
      prize = money(
        Math.max(0, totalStake - commission) +
        tircePool +
        quintePool
      );

      await client.query(
        `UPDATE lucky_tickets
         SET status='won', prize=$1
         WHERE id=$2`,
        [prize, winner.id]
      );

      await client.query(
        "UPDATE users SET balance=balance+$1 WHERE id=$2",
        [prize, winner.user_id]
      );
    } else {
      await client.query(
        `UPDATE lucky_tickets
         SET status='lost'
         WHERE round_id=$1 AND status='pending'`,
        [round.id]
      );
    }

    await client.query(
      `UPDATE platform_wallet
       SET commission_balance=commission_balance+$1
       WHERE id=1`,
      [commission]
    );

    await client.query(
      `UPDATE game_rounds
       SET status='finished',
           draw_order=$1,
           drawn_numbers=$2,
           commission=$3,
           winner_ticket_id=$4,
           prize=$5,
           tirce_carry=$6,
           quinte_carry=$7,
           finished_at=NOW()
       WHERE id=$8`,
      [
        drawOrder,
        drawn,
        commission,
        winner ? winner.id : null,
        prize,
        winner ? 0 : tircePool,
        winner ? 0 : quintePool,
        round.id
      ]
    );

    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    console.error("processRound:", err);
  } finally {
    client.release();
  }
}

async function gameLoop() {
  try {
    await ensureAllTables();

    for (const tableType of TABLES) {
      await processRound(tableType);
    }
  } catch (err) {
    console.error("gameLoop:", err);
  }
}

function asyncRoute(fn) {
  return (req, res, next) =>
    Promise.resolve(fn(req, res, next)).catch(next);
}

app.get("/api/health", (req, res) => {
  res.json({ ok: true, app: "MADA MLALAO", time: now() });
});

app.get("/api/wallets", (req, res) => {
  res.json({ wallets });
});

app.post("/api/register", asyncRoute(async (req, res) => {
  const {
    nom, pays, numero, password,
    withdrawalPassword, ageConfirmed, termsAccepted
  } = req.body || {};

  if (!nom || !numero || !password || !withdrawalPassword) {
    return res.status(400).json({
      message: "Fenoy daholo ny saha rehetra."
    });
  }

  if (String(password).length < 6) {
    return res.status(400).json({
      message: "Ny mot de passe dia 6 caractères farafahakeliny."
    });
  }

  if (String(withdrawalPassword).length < 4) {
    return res.status(400).json({
      message: "Ny code retrait dia 4 caractères farafahakeliny."
    });
  }

  if (ageConfirmed !== true || termsAccepted !== true) {
    return res.status(400).json({
      message: "Tsy maintsy manamarina ny taona sy manaiky ny fepetra ianao."
    });
  }

  const normalized = normalizeNumero(numero);
  const existing = await findUserByNumero(normalized);

  if (existing) {
    return res.status(409).json({
      message: "Efa misy kaonty mampiasa io numéro io."
    });
  }

  const hashed = await bcrypt.hash(String(password), 10);
  const withdrawalHash = await bcrypt.hash(
    String(withdrawalPassword), 10
  );

  const result = await pool.query(
    `INSERT INTO users
      (nom,pays,numero,password,withdrawal_password,age_confirmed,terms_accepted)
     VALUES ($1,$2,$3,$4,$5,TRUE,TRUE)
     RETURNING *`,
    [
      String(nom).trim(),
      String(pays || "Madagascar"),
      normalized,
      hashed,
      withdrawalHash
    ]
  );

  const user = result.rows[0];

  const token = jwt.sign(
    { id: user.id, numero: user.numero },
    JWT_SECRET,
    { expiresIn: "30d" }
  );

  res.status(201).json({
    message: "Kaonty voasoratra soa aman-tsara.",
    token,
    user: publicUser(user)
  });
}));

app.post("/api/login", asyncRoute(async (req, res) => {
  const { numero, password } = req.body || {};

  if (!numero || !password) {
    return res.status(400).json({
      message: "Ampidiro ny numéro sy mot de passe."
    });
  }

  const user = await findUserByNumero(numero);

  if (!user || !(await bcrypt.compare(
    String(password), user.password
  ))) {
    return res.status(401).json({
      message: "Numéro na mot de passe diso."
    });
  }

  const token = jwt.sign(
    { id: user.id, numero: user.numero },
    JWT_SECRET,
    { expiresIn: "30d" }
  );

  res.json({
    message: "Tafiditra soa aman-tsara.",
    token,
    user: publicUser(user)
  });
}));

app.get("/api/me", auth, asyncRoute(async (req, res) => {
  const user = await getUser(req);

  if (!user) {
    return res.status(404).json({
      message: "Tsy hita ny kaonty."
    });
  }

  res.json({ user: publicUser(user) });
}));

app.put("/api/profile", auth, asyncRoute(async (req, res) => {
  const { nom, username, address } = req.body || {};

  const result = await pool.query(
    `UPDATE users
     SET nom=COALESCE($1,nom),
         username=COALESCE($2,username),
         address=COALESCE($3,address)
     WHERE id=$4
     RETURNING *`,
    [
      nom ? String(nom).trim() : null,
      username ? String(username).trim() : null,
      address !== undefined ? String(address).trim() : null,
      req.user.id
    ]
  );

  res.json({
    message: "Profil nohavaozina.",
    user: publicUser(result.rows[0])
  });
}));

app.get("/api/history", auth, asyncRoute(async (req, res) => {
  const deposits = await pool.query(
    "SELECT * FROM deposits WHERE user_id=$1 ORDER BY id DESC LIMIT 50",
    [req.user.id]
  );

  const withdrawals = await pool.query(
    "SELECT * FROM withdrawals WHERE user_id=$1 ORDER BY id DESC LIMIT 50",
    [req.user.id]
  );

  const tickets = await pool.query(
    "SELECT * FROM lucky_tickets WHERE user_id=$1 ORDER BY id DESC LIMIT 100",
    [req.user.id]
  );

  res.json({
    deposits: deposits.rows,
    withdrawals: withdrawals.rows,
    tickets: tickets.rows
  });
}));
app.post("/api/deposit", auth, asyncRoute(async (req, res) => {
  const { amount, method, reference, walletId, proof } = req.body || {};
  const value = money(Number(amount));

  if (!Number.isFinite(value) || value < MIN_DEPOSIT) {
    return res.status(400).json({
      message: `Dépôt minimum: ${MIN_DEPOSIT} Ar.`
    });
  }

  const wallet = wallets.find(w => w.id === walletId);

  if (!wallet) {
    return res.status(400).json({ message: "Wallet tsy ekena." });
  }

  const result = await pool.query(
    `INSERT INTO deposits
      (user_id,nom,numero,method,amount,reference,status,date,wallet_id,currency,proof)
     SELECT id,nom,numero,$1,$2,$3,'pending',$4,$5,'MGA',$6
     FROM users WHERE id=$7
     RETURNING *`,
    [
      method || wallet.network,
      value,
      String(reference || "").trim(),
      now(),
      wallet.id,
      proof || "",
      req.user.id
    ]
  );

  res.status(201).json({
    message: "Dépôt voaray. Miandry validation.",
    deposit: result.rows[0]
  });
}));

app.post("/api/withdraw", auth, asyncRoute(async (req, res) => {
  const {
    amount, method, destination,
    withdrawalPassword, principalWallet
  } = req.body || {};

  const value = money(Number(amount));

  if (!Number.isFinite(value) || value < MIN_WITHDRAW) {
    return res.status(400).json({
      message: `Retrait minimum: ${MIN_WITHDRAW} Ar.`
    });
  }

  if (!destination || !withdrawalPassword) {
    return res.status(400).json({
      message: "Fenoy ny destination sy code retrait."
    });
  }

  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const userResult = await client.query(
      "SELECT * FROM users WHERE id=$1 FOR UPDATE",
      [req.user.id]
    );

    const user = userResult.rows[0];

    if (!user) {
      await client.query("ROLLBACK");
      return res.status(404).json({
        message: "Tsy hita ny kaonty."
      });
    }

    if (!user.withdrawal_password ||
        !(await bcrypt.compare(
          String(withdrawalPassword),
          user.withdrawal_password
        ))) {
      await client.query("ROLLBACK");
      return res.status(401).json({
        message: "Code retrait diso."
      });
    }

    const balance = Number(user.balance || 0);

    if (balance < value) {
      await client.query("ROLLBACK");
      return res.status(400).json({
        message: "Solde insuffisant."
      });
    }

    const fee = money(value * WITHDRAW_FEE_RATE);
    const payout = money(value - fee);

    await client.query(
      "UPDATE users SET balance=balance-$1 WHERE id=$2",
      [value, req.user.id]
    );

    const result = await client.query(
      `INSERT INTO withdrawals
        (user_id,nom,numero,amount,fee,payout,method,destination,principal_wallet,status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'pending')
       RETURNING *`,
      [
        req.user.id,
        user.nom,
        user.numero,
        value,
        fee,
        payout,
        method || "",
        String(destination).trim(),
        principalWallet || ""
      ]
    );

    await client.query("COMMIT");

    res.status(201).json({
      message: "Demande retrait voaray ary miandry validation.",
      withdrawal: result.rows[0]
    });
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}));

app.post("/api/support", auth, asyncRoute(async (req, res) => {
  const { message } = req.body || {};

  if (!message || !String(message).trim()) {
    return res.status(400).json({
      message: "Soraty ny hafatrao."
    });
  }

  const user = await getUser(req);

  const result = await pool.query(
    `INSERT INTO supports(user_id,nom,numero,message,date)
     VALUES($1,$2,$3,$4,$5)
     RETURNING *`,
    [
      user.id,
      user.nom,
      user.numero,
      String(message).trim(),
      now()
    ]
  );

  res.status(201).json({
    message: "Hafatra nalefa.",
    support: result.rows[0]
  });
}));

app.get("/api/lucky/state", auth, asyncRoute(async (req, res) => {
  const tableType = String(req.query.table || "PETIT").toUpperCase();

  if (!TABLES.includes(tableType)) {
    return res.status(400).json({
      message: "Table tsy ekena."
    });
  }

  const round = await getActiveRound(tableType);

  const bettorsResult = await pool.query(
    `SELECT u.id,u.nom,u.username,
            COUNT(t.id)::int AS tickets_count,
            COALESCE(SUM(t.stake),0)::numeric AS total_stake
     FROM lucky_tickets t
     JOIN users u ON u.id=t.user_id
     WHERE t.round_id=$1
     GROUP BY u.id,u.nom,u.username
     ORDER BY total_stake DESC`,
    [round.id]
  );

  const totalStake = Number(round.total_stake || 0);

  const winsResult = await pool.query(
    `SELECT t.id,t.prize,t.matched_count,u.nom,u.username
     FROM lucky_tickets t
     JOIN users u ON u.id=t.user_id
     WHERE t.round_id=$1 AND t.status='won'
     ORDER BY t.id DESC`,
    [round.id]
  );

  res.json({
    round: {
      id: round.id,
      table: round.table_type,
      status: round.status,
      openedAt: round.opened_at,
      closesAt: round.closes_at,
      drawnNumbers: round.drawn_numbers || [],
      totalStake,
      commission: Number(round.commission || 0),
      prize: Number(round.prize || 0)
    },
    bettors: bettorsResult.rows,
    bettorsCount: bettorsResult.rows.length,
    totalStake,
    wins: winsResult.rows
  });
}));

app.post("/api/lucky/play", auth, asyncRoute(async (req, res) => {
  const { numbers, table } = req.body || {};
  const tableType = String(table || "PETIT").toUpperCase();

  if (!TABLES.includes(tableType)) {
    return res.status(400).json({
      message: "Table tsy ekena."
    });
  }

  if (!Array.isArray(numbers) || numbers.length !== 5) {
    return res.status(400).json({
      message: "Mila isa 5 ianao."
    });
  }

  const selected = numbers.map(Number);

  if (selected.some(n => !Number.isInteger(n) || n < 1 || n > 90) ||
      new Set(selected).size !== 5) {
    return res.status(400).json({
      message: "Isa 1 hatramin'ny 90 tsy miverina."
    });
  }

  const stake = money(PRICES[tableType]);
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const userResult = await client.query(
      "SELECT * FROM users WHERE id=$1 FOR UPDATE",
      [req.user.id]
    );

    const user = userResult.rows[0];

    if (!user) {
      await client.query("ROLLBACK");
      return res.status(404).json({
        message: "Tsy hita ny kaonty."
      });
    }

    if (Number(user.balance || 0) < stake) {
      await client.query("ROLLBACK");
      return res.status(400).json({
        message: "Solde insuffisant."
      });
    }

    const round = await createRoundInTx(client, tableType);

    if (new Date(round.closes_at).getTime() <= Date.now()) {
      await client.query("ROLLBACK");
      return res.status(400).json({
        message: "Efa mihidy ity tour ity. Andraso ny manaraka."
      });
    }

    await client.query(
      "UPDATE users SET balance=balance-$1 WHERE id=$2",
      [stake, req.user.id]
    );

    const ticketResult = await client.query(
      `INSERT INTO lucky_tickets
        (round_id,user_id,table_type,numbers,stake,status,matched_count,prize)
       VALUES($1,$2,$3,$4,$5,'pending',0,0)
       RETURNING *`,
      [round.id, req.user.id, tableType, selected, stake]
    );

    const commissionPart = money(stake * COMMISSION_RATE);
    const tircePart = money(stake * TIRCE_RATE);
    const quintePart = money(stake - commissionPart - tircePart);

    await client.query(
      `UPDATE game_rounds
       SET total_stake=total_stake+$1,
           tirce_pool=tirce_pool+$2,
           quinte_pool=quinte_pool+$3
       WHERE id=$4`,
      [stake, tircePart, quintePart, round.id]
    );

    await client.query("COMMIT");

    res.status(201).json({
      message: "Lalao voaray.",
      ticket: ticketResult.rows[0],
      balance: money(Number(user.balance || 0) - stake)
    });
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}));
// ===============================
// ADMIN ROUTES
// ===============================

app.get("/api/admin/dashboard", isAdmin, asyncRoute(async (req, res) => {
  const users = await pool.query(
    "SELECT COUNT(*)::int AS total FROM users"
  );

  const deposits = await pool.query(
    `SELECT
       COUNT(*) FILTER (WHERE status='pending')::int AS pending,
       COALESCE(SUM(amount) FILTER (WHERE status='approved'),0) AS approved_total
     FROM deposits`
  );

  const withdrawals = await pool.query(
    `SELECT
       COUNT(*) FILTER (WHERE status='pending')::int AS pending,
       COALESCE(SUM(amount) FILTER (WHERE status='approved'),0) AS approved_total
     FROM withdrawals`
  );

  const wallet = await pool.query(
    "SELECT commission_balance FROM platform_wallet WHERE id=1"
  );

  res.json({
    users: users.rows[0],
    deposits: deposits.rows[0],
    withdrawals: withdrawals.rows[0],
    commission: Number(wallet.rows[0]?.commission_balance || 0)
  });
}));

app.get("/api/admin/users", isAdmin, asyncRoute(async (req, res) => {
  const result = await pool.query(
    `SELECT id,nom,pays,numero,username,address,balance,created_at
     FROM users ORDER BY id DESC LIMIT 500`
  );

  res.json({ users: result.rows });
}));

app.get("/api/admin/deposits", isAdmin, asyncRoute(async (req, res) => {
  const result = await pool.query(
    `SELECT d.*,u.username
     FROM deposits d
     LEFT JOIN users u ON u.id=d.user_id
     ORDER BY d.id DESC LIMIT 500`
  );

  res.json({ deposits: result.rows });
}));

app.get("/api/admin/withdrawals", isAdmin, asyncRoute(async (req, res) => {
  const result = await pool.query(
    `SELECT w.*,u.username
     FROM withdrawals w
     LEFT JOIN users u ON u.id=w.user_id
     ORDER BY w.id DESC LIMIT 500`
  );

  res.json({ withdrawals: result.rows });
}));

app.get("/api/admin/supports", isAdmin, asyncRoute(async (req, res) => {
  const result = await pool.query(
    "SELECT * FROM supports ORDER BY id DESC LIMIT 500"
  );

  res.json({ supports: result.rows });
}));

app.get("/api/admin/rounds", isAdmin, asyncRoute(async (req, res) => {
  const result = await pool.query(
    "SELECT * FROM game_rounds ORDER BY id DESC LIMIT 200"
  );

  res.json({ rounds: result.rows });
}));

app.post("/api/admin/deposit/:id/approve", isAdmin, asyncRoute(async (req, res) => {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const result = await client.query(
      "SELECT * FROM deposits WHERE id=$1 FOR UPDATE",
      [req.params.id]
    );

    const deposit = result.rows[0];

    if (!deposit) {
      await client.query("ROLLBACK");
      return res.status(404).json({ message: "Dépôt tsy hita." });
    }

    if (deposit.status !== "pending") {
      await client.query("ROLLBACK");
      return res.status(400).json({ message: "Efa voakarakara io dépôt io." });
    }

    await client.query(
      "UPDATE users SET balance=balance+$1 WHERE id=$2",
      [deposit.amount, deposit.user_id]
    );

    await client.query(
      "UPDATE deposits SET status='approved' WHERE id=$1",
      [deposit.id]
    );

    await client.query("COMMIT");

    res.json({ message: "Dépôt nekena." });
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}));

app.post("/api/admin/deposit/:id/reject", isAdmin, asyncRoute(async (req, res) => {
  const result = await pool.query(
    `UPDATE deposits
     SET status='rejected'
     WHERE id=$1 AND status='pending'
     RETURNING id`,
    [req.params.id]
  );

  if (!result.rows.length) {
    return res.status(404).json({
      message: "Dépôt tsy hita na efa voakarakara."
    });
  }

  res.json({ message: "Dépôt nolavina." });
}));

app.post("/api/admin/withdrawal/:id/approve", isAdmin, asyncRoute(async (req, res) => {
  const result = await pool.query(
    `UPDATE withdrawals
     SET status='approved'
     WHERE id=$1 AND status='pending'
     RETURNING *`,
    [req.params.id]
  );

  if (!result.rows.length) {
    return res.status(404).json({
      message: "Retrait tsy hita na efa voakarakara."
    });
  }

  res.json({
    message: "Retrait nekena. Ataovy ny paiement amin'ny wallet.",
    withdrawal: result.rows[0]
  });
}));

app.post("/api/admin/withdrawal/:id/reject", isAdmin, asyncRoute(async (req, res) => {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const result = await client.query(
      "SELECT * FROM withdrawals WHERE id=$1 FOR UPDATE",
      [req.params.id]
    );

    const withdrawal = result.rows[0];

    if (!withdrawal || withdrawal.status !== "pending") {
      await client.query("ROLLBACK");
      return res.status(404).json({
        message: "Retrait tsy hita na efa voakarakara."
      });
    }

    await client.query(
      "UPDATE users SET balance=balance+$1 WHERE id=$2",
      [withdrawal.amount, withdrawal.user_id]
    );

    await client.query(
      "UPDATE withdrawals SET status='rejected' WHERE id=$1",
      [withdrawal.id]
    );

    await client.query("COMMIT");

    res.json({ message: "Retrait nolavina ary naverina ny vola." });
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}));

app.post("/api/admin/user/:id/balance", isAdmin, asyncRoute(async (req, res) => {
  const amount = money(Number(req.body?.amount));

  if (!Number.isFinite(amount) || amount === 0) {
    return res.status(400).json({
      message: "Montant tsy mety."
    });
  }

  const result = await pool.query(
    `UPDATE users
     SET balance=balance+$1
     WHERE id=$2 AND balance+$1 >= 0
     RETURNING id,nom,numero,balance`,
    [amount, req.params.id]
  );

  if (!result.rows.length) {
    return res.status(400).json({
      message: "Tsy hita ny utilisateur na tsy ampy ny solde."
    });
  }

  res.json({
    message: "Solde nohavaozina.",
    user: result.rows[0]
  });
}));

// ===============================
// ERROR HANDLER
// ===============================

app.use((err, req, res, next) => {
  console.error("API ERROR:", err);

  if (res.headersSent) {
    return next(err);
  }

  res.status(500).json({
    message: "Nisy olana teo amin'ny serveur.",
    error: process.env.NODE_ENV === "development"
      ? err.message
      : undefined
  });
});

// ===============================
// START SERVER
// ===============================

async function startServer() {
  try {
    await initDB();
    await ensureAllTables();

    app.listen(PORT, () => {
      console.log(`MADA MLALAO server running on port ${PORT}`);
    });

    setInterval(() => {
      gameLoop().catch(err => console.error("GAME LOOP ERROR:", err));
    }, 5000);

    gameLoop().catch(err => console.error("INITIAL GAME LOOP:", err));

  } catch (err) {
    console.error("SERVER START ERROR:", err);
    process.exit(1);
  }
}

startServer();
