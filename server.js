// ==================================================
// MADA MLALAO - SERVER.JS (Version vaovao voahitsy)
// PostgreSQL - Comptes, dépôts, retraits, LUCKY, Admin
// ==================================================

const express = require("express");
const jwt = require("jsonwebtoken");
const bcrypt = require("bcryptjs");
const { Pool } = require("pg");
const path = require("path");
const crypto = require("crypto");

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
  console.error("JWT_SECRET doit contenir au moins 32 caractères.");
  process.exit(1);
}

app.use(express.json({ limit: "1mb" }));

const useSSL =
  DATABASE_URL.includes("render.com") ||
  DATABASE_URL.includes("sslmode=require");

const pool = new Pool({
  connectionString: DATABASE_URL,
  ssl: useSSL ? { rejectUnauthorized: false } : undefined
});

const COMMISSION_RATE = 0.15;
const TIRCE_RATE = 0.30;
const QUINTE_RATE = 0.70;
const WITHDRAW_FEE_RATE = 0.05;
const MIN_WITHDRAW = 2;
const ROUND_SECONDS = 90;
const FINISHED_DISPLAY_MS = 15000;
const GAME_LOCK_ID = 731902;

const PRICES = {
  PETIT: 0.50,
  MOYEN: 2.50,
  VIP: 5.00
};

const money = n =>
  Math.round((Number(n) + Number.EPSILON) * 100) / 100;

const now = () => new Date().toISOString();

// ==================================================
// WALLETS
// ==================================================

const wallets = [
  {
    id: "yas",
    network: "YAS MONEY",
    address: "0340262175 - Nom: Paul",
    type: "mobile",
    currency: "MGA"
  },
  {
    id: "orange",
    network: "ORANGE MONEY",
    address: "0373569233 - Nom: Romario",
    type: "mobile",
    currency: "MGA"
  },
  {
    id: "airtel",
    network: "AIRTEL MONEY",
    address: "0352368915 - Nom: Romario",
    type: "mobile",
    currency: "MGA"
  },
  {
    id: "tbep20",
    network: "T.BEP20 - USD",
    address: "0xbd4BE1af86833C6fbF5dDfB303591bb3797eBCBA - Reseau: BNB Smart Chain",
    type: "crypto",
    currency: "USD"
  },
  {
    id: "sbep20",
    network: "S.BEP20 - USD",
    address: "0xbd4BE1af86833C6fbF5dDfB303591bb3797eBCBA - Reseau: BNB Smart Chain",
    type: "crypto",
    currency: "USD"
  },
  {
    id: "bnb",
    network: "BNB",
    address: "0xbd4BE1af86833C6fbF5dDfB303591bb3797eBCBA - Reseau: BNB Smart Chain",
    type: "crypto",
    currency: "USD"
  },
  {
    id: "tpolygon",
    network: "T.POLYGON - USD",
    address: "0xbd4BE1af86833C6fbF5dDfB303591bb3797eBCBA - Reseau: Polygon",
    type: "crypto",
    currency: "USD"
  },
  {
    id: "teth",
    network: "T.ETH - USD",
    address: "0xbd4BE1af86833C6fbF5dDfB303591bb3797eBCBA - Reseau: Ethereum",
    type: "crypto",
    currency: "USD"
  },
  {
    id: "spolygon",
    network: "S.POLYGON - USD",
    address: "0xbd4BE1af86833C6fbF5dDfB303591bb3797eBCBA - Reseau: Polygon",
    type: "crypto",
    currency: "USD"
  },
  {
    id: "seth",
    network: "S.ETH - USD",
    address: "0xbd4BE1af86833C6fbF5dDfB303591bb3797eBCBA - Reseau: Ethereum",
    type: "crypto",
    currency: "USD"
  },
  {
    id: "eth",
    network: "ETH",
    address: "0xbd4BE1af86833C6fbF5dDfB303591bb3797eBCBA - Reseau: Ethereum",
    type: "crypto",
    currency: "USD"
  },
  {
    id: "polygon",
    network: "POLYGON",
    address: "0xbd4BE1af86833C6fbF5dDfB303591bb3797eBCBA - Reseau: Polygon",
    type: "crypto",
    currency: "USD"
  },
  {
    id: "ethpyusd",
    network: "ETH-PYUSD",
    address: "0xbd4BE1af86833C6fbF5dDfB303591bb3797eBCBA - Reseau: Ethereum",
    type: "crypto",
    currency: "USD"
  },
  {
    id: "ttrc20",
    network: "T.TRC20 - USD",
    address: "TQ7VRTHV22XL2roo21UDQvneXzhE28dZB6 - Reseau: Tron",
    type: "crypto",
    currency: "USD"
  },
  {
    id: "trx",
    network: "TRX",
    address: "TQ7VRTHV22XL2roo21UDQvneXzhE28dZB6 - Reseau: Tron",
    type: "crypto",
    currency: "USD"
  },
  {
    id: "btc",
    network: "BTC",
    address: "bc1q0x59ej6z66p82fh93suuz4daljcjuthlfl08x5 - Reseau: Bitcoin",
    type: "crypto",
    currency: "USD"
  }
];

// ==================================================
// OUTILS
// ==================================================

function normalizeNumero(raw) {
  let numero = String(raw || "").trim();
  numero = numero.replace(/[^\d+]/g, "");

  if (!numero) return "";

  if (!numero.startsWith("+")) {
    numero = "+" + numero.replace(/\D/g, "");
  }

  return numero;
}

function numeroVariants(raw) {
  const numero = normalizeNumero(raw);
  const digits = numero.replace(/\D/g, "");
  const variants = [numero, digits];

  if (digits.startsWith("261")) {
    const local = digits.slice(3);
    variants.push("0" + local);
    variants.push(local);
  }

  if (digits.startsWith("0")) {
    variants.push("+261" + digits.slice(1));
    variants.push("261" + digits.slice(1));
  }

  return [...new Set(variants.filter(Boolean))];
}

async function findUserByNumero(numero) {
  const variants = numeroVariants(numero);
  if (!variants.length) return null;

  const result = await pool.query(
    "SELECT * FROM users WHERE numero = ANY($1) LIMIT 1",
    [variants]
  );

  return result.rows[0] || null;
}

async function getUser(req) {
  const result = await pool.query(
    "SELECT * FROM users WHERE id=$1",
    [req.user.id]
  );

  return result.rows[0] || null;
}

function publicUser(user) {
  return {
    id: user.id,
    username: user.username || "",
    nom: user.nom,
    pays: user.pays,
    numero: user.numero,
    balance: Number(user.balance || 0)
  };
}

function auth(req, res, next) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";

  if (!token) {
    return res.status(401).json({
      message: "Tsy mbola niditra ianao. Midira indray."
    });
  }

  try {
    req.user = jwt.verify(token, JWT_SECRET);
    next();
  } catch (error) {
    return res.status(401).json({
      message: "Session tapitra. Midira indray."
    });
  }
}

function isAdmin(req, res, next) {
  if (!ADMIN_KEY) {
    return res.status(503).json({
      message: "ADMIN_KEY tsy mbola voafaritra."
    });
  }

  if (req.headers["x-admin-key"] !== ADMIN_KEY) {
    return res.status(403).json({
      message: "ADMIN_KEY diso na tsy nahazo alalana."
    });
  }

  next();
}

function secureShuffle(array) {
  const result = [...array];

  for (let i = result.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    [result[i], result[j]] = [result[j], result[i]];
  }

  return result;
}

function madagascarMinutes() {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Indian/Antananarivo",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23"
  }).formatToParts(new Date());

  const hour = Number(parts.find(p => p.type === "hour").value);
  const minute = Number(parts.find(p => p.type === "minute").value);

  return hour * 60 + minute;
}

// ==================================================
// DATABASE INITIALISATION
// ==================================================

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
    )
  `);

  await pool.query(`
    ALTER TABLE users ADD COLUMN IF NOT EXISTS username TEXT;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS withdrawal_password TEXT;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS balance NUMERIC(18,2) DEFAULT 0;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS age_confirmed BOOLEAN DEFAULT FALSE;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS terms_accepted BOOLEAN DEFAULT FALSE;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ DEFAULT NOW();
  `);

  await pool.query(`
    CREATE UNIQUE INDEX IF NOT EXISTS users_username_unique
    ON users(username)
    WHERE username IS NOT NULL
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS deposits (
      id SERIAL PRIMARY KEY,
      user_id INTEGER REFERENCES users(id),
      nom TEXT,
      numero TEXT,
      method TEXT,
      amount NUMERIC(18,2),
      reference TEXT,
      status TEXT DEFAULT 'pending',
      date TEXT,
      wallet_id TEXT,
      currency TEXT DEFAULT 'USD',
      proof TEXT,
      created_at TIMESTAMPTZ DEFAULT NOW()
    )
  `);

  await pool.query(`
    ALTER TABLE deposits ADD COLUMN IF NOT EXISTS wallet_id TEXT;
    ALTER TABLE deposits ADD COLUMN IF NOT EXISTS currency TEXT DEFAULT 'USD';
    ALTER TABLE deposits ADD COLUMN IF NOT EXISTS proof TEXT;
    ALTER TABLE deposits ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ DEFAULT NOW();
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS supports (
      id SERIAL PRIMARY KEY,
      user_id INTEGER REFERENCES users(id),
      nom TEXT,
      numero TEXT,
      message TEXT,
      date TEXT,
      created_at TIMESTAMPTZ DEFAULT NOW()
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS lucky_tickets (
      id SERIAL PRIMARY KEY,
      user_id INTEGER REFERENCES users(id),
      numbers JSONB NOT NULL,
      created_at TIMESTAMPTZ DEFAULT NOW()
    )
  `);

  await pool.query(`
    ALTER TABLE lucky_tickets ADD COLUMN IF NOT EXISTS round_id INTEGER;
    ALTER TABLE lucky_tickets ADD COLUMN IF NOT EXISTS category TEXT DEFAULT 'PETIT';
    ALTER TABLE lucky_tickets ADD COLUMN IF NOT EXISTS stake NUMERIC(18,2) DEFAULT 0;
    ALTER TABLE lucky_tickets ADD COLUMN IF NOT EXISTS matched_count INTEGER DEFAULT 0;
    ALTER TABLE lucky_tickets ADD COLUMN IF NOT EXISTS status TEXT DEFAULT 'demo';
    ALTER TABLE lucky_tickets ADD COLUMN IF NOT EXISTS prize NUMERIC(18,2) DEFAULT 0;
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS game_rounds (
      id SERIAL PRIMARY KEY,
      status TEXT DEFAULT 'open',
      opened_at TIMESTAMPTZ DEFAULT NOW(),
      closes_at TIMESTAMPTZ,
      draw_order JSONB DEFAULT '[]',
      drawn_numbers JSONB DEFAULT '[]',
      total_stake NUMERIC(18,2) DEFAULT 0,
      commission NUMERIC(18,2) DEFAULT 0,
      tirce_pool NUMERIC(18,2) DEFAULT 0,
      quinte_pool NUMERIC(18,2) DEFAULT 0,
      tirce_paid NUMERIC(18,2) DEFAULT 0,
      quinte_paid NUMERIC(18,2) DEFAULT 0,
      carryover NUMERIC(18,2) DEFAULT 0,
      winner_ticket_id INTEGER,
      prize NUMERIC(18,2) DEFAULT 0,
      finished_at TIMESTAMPTZ
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS withdrawals (
      id SERIAL PRIMARY KEY,
      user_id INTEGER REFERENCES users(id),
      nom TEXT,
      numero TEXT,
      amount NUMERIC(18,2),
      fee NUMERIC(18,2),
      payout NUMERIC(18,2),
      method TEXT,
      destination TEXT,
      status TEXT DEFAULT 'pending',
      created_at TIMESTAMPTZ DEFAULT NOW(),
      processed_at TIMESTAMPTZ
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS platform_wallet (
      id INTEGER PRIMARY KEY DEFAULT 1,
      commission_balance NUMERIC(18,2) DEFAULT 0,
      quinte_carryover NUMERIC(18,2) DEFAULT 0,
      tirce_carryover NUMERIC(18,2) DEFAULT 0
    )
  `);

  await pool.query(`
    INSERT INTO platform_wallet(id)
    VALUES(1)
    ON CONFLICT(id) DO NOTHING
  `);

  await pool.query(`
    CREATE INDEX IF NOT EXISTS deposits_user_id_idx ON deposits(user_id);
    CREATE INDEX IF NOT EXISTS supports_user_id_idx ON supports(user_id);
    CREATE INDEX IF NOT EXISTS lucky_tickets_user_id_idx ON lucky_tickets(user_id);
    CREATE INDEX IF NOT EXISTS lucky_tickets_round_id_idx ON lucky_tickets(round_id);
    CREATE INDEX IF NOT EXISTS withdrawals_user_id_idx ON withdrawals(user_id);
  `);

  console.log("MADA MLALAO : PostgreSQL prêt.");
}

// ==================================================
// GAME - CREER UNE MANCHE
// ==================================================

async function createRound() {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const lock = await client.query(
      "SELECT pg_try_advisory_xact_lock($1) AS locked",
      [GAME_LOCK_ID]
    );

    if (!lock.rows[0].locked) {
      await client.query("ROLLBACK");
      return null;
    }

    const active = await client.query(`
      SELECT *
      FROM game_rounds
      WHERE status IN ('open','drawing')
      ORDER BY id DESC
      LIMIT 1
      FOR UPDATE
    `);

    if (active.rows.length) {
      await client.query("COMMIT");
      return active.rows[0];
    }

    const wallet = await client.query(`
      SELECT quinte_carryover,tirce_car
