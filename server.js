
// ==================================================
// MADA MLALAO - SERVER.JS
// Compatible avec le index.html fourni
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
app.use(express.static(path.join(__dirname)));

const pool = new Pool({
  connectionString: DATABASE_URL,
  ssl: DATABASE_URL.includes("render.com")
    ? { rejectUnauthorized: false }
    : undefined
});

const COMMISSION_RATE = 0.15;
const TIRCE_RATE = 0.30;
const QUINTE_RATE = 0.70;
const WITHDRAW_FEE_RATE = 0.05;
const MIN_WITHDRAW = 2;
const ROUND_SECONDS = 90;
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

  return [...new Set(variants)];
}

async function findUserByNumero(numero) {
  const result = await pool.query(
    "SELECT * FROM users WHERE numero = ANY($1) LIMIT 1",
    [numeroVariants(numero)]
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
  const token = header.startsWith("Bearer ")
    ? header.slice(7)
    : "";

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
      message: "ADMIN_KEY tsy mbola voafaritra ao amin'ny Render."
    });
  }

  if (req.headers["x-admin-key"] !== ADMIN_KEY) {
    return res.status(403).json({
      message: "Tsy nahazo alalana."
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
// Tsy mamafa ny tables na données taloha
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
      SELECT quinte_carryover,tirce_carryover
      FROM platform_wallet
      WHERE id=1
      FOR UPDATE
    `);

    const quinteCarry = Number(wallet.rows[0]?.quinte_carryover || 0);
    const tirceCarry = Number(wallet.rows[0]?.tirce_carryover || 0);

    const created = await client.query(`
      INSERT INTO game_rounds
        (status,closes_at,quinte_pool,tirce_pool)
      VALUES
        ('open',NOW()+INTERVAL '90 seconds',$1,$2)
      RETURNING *
    `, [quinteCarry, tirceCarry]);

    await client.query(`
      UPDATE platform_wallet
      SET quinte_carryover=0,
          tirce_carryover=0
      WHERE id=1
    `);

    await client.query("COMMIT");
    return created.rows[0];
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

// ==================================================
// GAME - FIN DE MANCHE ET PAIEMENT
// ==================================================

async function finishRound(client, round, tickets, drawn) {
  const quinteWinners = tickets.filter(ticket => {
    const numbers = Array.isArray(ticket.numbers)
      ? ticket.numbers.map(Number)
      : [];

    return numbers.length === 5 &&
      numbers.every(n => drawn.includes(n));
  });

  const tirceWinners = tickets.filter(ticket =>
    Number(ticket.matched_count) === 3
  );

  const quintePool = Number(round.quinte_pool || 0);
  const tircePool = Number(round.tirce_pool || 0);

  let quintePaid = 0;
  let tircePaid = 0;
  let quinteCarry = 0;
  let tirceCarry = 0;

  if (quinteWinners.length) {
    quintePaid = money(quintePool);
    const share = money(quintePaid / quinteWinners.length);

    for (const ticket of quinteWinners) {
      await client.query(`
        UPDATE lucky_tickets
        SET status='winner',
            prize=COALESCE(prize,0)+$1
        WHERE id=$2
      `, [share, ticket.id]);

      await client.query(`
        UPDATE users
        SET balance=balance+$1
        WHERE id=$2
      `, [share, ticket.user_id]);
    }
  } else {
    quinteCarry = quintePool;
  }

  if (tirceWinners.length) {
    tircePaid = money(tircePool);
    const share = money(tircePaid / tirceWinners.length);

    for (const ticket of tirceWinners) {
      if (!quinteWinners.some(w => Number(w.id) === Number(ticket.id))) {
        await client.query(`
          UPDATE lucky_tickets
          SET status='tirce',
              prize=COALESCE(prize,0)+$1
          WHERE id=$2
        `, [share, ticket.id]);
      } else {
        await client.query(`
          UPDATE lucky_tickets
          SET prize=COALESCE(prize,0)+$1
          WHERE id=$2
        `, [share, ticket.id]);
      }

      await client.query(`
        UPDATE users
        SET balance=balance+$1
        WHERE id=$2
      `, [share, ticket.user_id]);
    }
  } else {
    tirceCarry = tircePool;
  }

  await client.query(`
    UPDATE platform_wallet
    SET quinte_carryover=quinte_carryover+$1,
        tirce_carryover=tirce_carryover+$2
    WHERE id=1
  `, [quinteCarry, tirceCarry]);

  await client.query(`
    UPDATE lucky_tickets
    SET status='played'
    WHERE round_id=$1
      AND status='pending'
  `, [round.id]);

  await client.query(`
    UPDATE game_rounds
    SET status='finished',
        drawn_numbers=$1,
        winner_ticket_id=$2,
        prize=$3,
        tirce_paid=$4,
        quinte_paid=$5,
        carryover=$6,
        finished_at=NOW()
    WHERE id=$7
  `, [
    JSON.stringify(drawn),
    quinteWinners[0]?.id || null,
    money(quintePaid + tircePaid),
    tircePaid,
    quintePaid,
    money(quinteCarry + tirceCarry),
    round.id
  ]);
}

// ==================================================
// GAME - MOTEUR DE TIRAGE
// ==================================================

let engineBusy = false;

async function engineStep() {
  if (engineBusy) return;

  engineBusy = true;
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

    const result = await client.query(`
      SELECT *
      FROM game_rounds
      WHERE status IN ('open','drawing')
      ORDER BY id DESC
      LIMIT 1
      FOR UPDATE
    `);

    const round = result.rows[0];

    if (!round) {
      await client.query("COMMIT");
      return;
    }

    if (round.status === "open") {
      if (new Date(round.closes_at).getTime() > Date.now()) {
        await client.query("COMMIT");
        return;
      }

      const count = await client.query(
        "SELECT COUNT(*) AS total FROM lucky_tickets WHERE round_id=$1",
        [round.id]
      );

      if (Number(count.rows[0].total) === 0) {
        await client.query(
          "UPDATE game_rounds SET status='cancelled' WHERE id=$1",
          [round.id]
        );

        await client.query("COMMIT");
        return;
      }

      const order = secureShuffle(
        Array.from({ length: 30 }, (_, i) => i + 1)
      );

      await client.query(`
        UPDATE game_rounds
        SET status='drawing',
            draw_order=$1,
            drawn_numbers='[]'
        WHERE id=$2
      `, [JSON.stringify(order), round.id]);

      await client.query("COMMIT");
      return;
    }

    const drawn = Array.isArray(round.drawn_numbers)
      ? [...round.drawn_numbers]
      : [];

    const order = Array.isArray(round.draw_order)
      ? round.draw_order
      : [];

    if (drawn.length < order.length) {
      drawn.push(Number(order[drawn.length]));
    }

    const ticketResult = await client.query(
      "SELECT * FROM lucky_tickets WHERE round_id=$1 ORDER BY id",
      [round.id]
    );

    const tickets = ticketResult.rows;

    for (const ticket of tickets) {
      const numbers = Array.isArray(ticket.numbers)
        ? ticket.numbers.map(Number)
        : [];

      const matched = numbers.filter(n => drawn.includes(n)).length;
      ticket.matched_count = matched;

      await client.query(
        "UPDATE lucky_tickets SET matched_count=$1 WHERE id=$2",
        [matched, ticket.id]
      );
    }

    const hasWinner = tickets.some(ticket => {
      const numbers = Array.isArray(ticket.numbers)
        ? ticket.numbers.map(Number)
        : [];

      return numbers.length === 5 &&
        numbers.every(n => drawn.includes(n));
    });

    await client.query(
      "UPDATE game_rounds SET drawn_numbers=$1 WHERE id=$2",
      [JSON.stringify(drawn), round.id]
    );

    if (hasWinner || drawn.length >= 30) {
      await finishRound(client, round, tickets, drawn);
    }

    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    console.error("GAME ENGINE ERROR:", error);
  } finally {
    client.release();
    engineBusy = false;
  }
}

// ==================================================
// STATUS
// ==================================================

app.get("/api/status", async (req, res) => {
  try {
    await pool.query("SELECT 1");

    res.json({
      ok: true,
      database: "connected",
      platform: "MADA MLALAO"
    });
  } catch (error) {
    res.status(500).json({
      ok: false,
      database: "error"
    });
  }
});

// ==================================================
// INSCRIPTION
// ==================================================

app.post("/api/register", async (req, res) => {
  try {
    let {
      username,
      nom,
      pays,
      numero,
      password,
      confirmPassword,
      ageConfirmed,
      termsAccepted
    } = req.body;

    username = String(username || "").trim();
    nom = String(nom || "").trim();
    pays = String(pays || "").trim();
    numero = normalizeNumero(numero);

    if (!username || !nom || !numero || !password) {
      return res.status(400).json({
        message: "Fenoy ny saha rehetra."
      });
    }

    if (username.length < 3 || username.length > 30) {
      return res.status(400).json({
        message: "Username: 3 ka hatramin'ny 30 caractères."
      });
    }

    if (!/^[a-zA-Z0-9_.-]+$/.test(username)) {
      return res.status(400).json({
        message: "Username: litera, isa, _, . na - ihany."
      });
    }

    if (nom.length > 100 || numero.length < 8 || numero.length > 20) {
      return res.status(400).json({
        message: "Anarana na laharana tsy mety."
      });
    }

    if (String(password).length < 8) {
      return res.status(400).json({
        message: "Mot de passe: 8 caractères farafahakeliny."
      });
    }

    if (password !== confirmPassword) {
      return res.status(400).json({
        message: "Tsy mitovy ny mot de passe."
      });
    }

    if (ageConfirmed !== true || termsAccepted !== true) {
      return res.status(400).json({
        message: "Tsy maintsy manamarina ny taona sy manaiky ny fepetra ianao."
      });
    }

    if (await findUserByNumero(numero)) {
      return res.status(409).json({
        message: "Efa misy kaonty mampiasa io laharana io."
      });
    }

    const existingUsername = await pool.query(
      "SELECT id FROM users WHERE LOWER(username)=LOWER($1) LIMIT 1",
      [username]
    );

    if (existingUsername.rows.length) {
      return res.status(409).json({
        message: "Efa misy mampiasa io username io."
      });
    }

    const passwordHash = await bcrypt.hash(password, 12);

    const result = await pool.query(`
      INSERT INTO users
        (username,nom,pays,numero,password,age_confirmed,terms_accepted)
      VALUES ($1,$2,$3,$4,$5,TRUE,TRUE)
      RETURNING id,username,nom,pays,numero,balance
    `, [username, nom, pays, numero, passwordHash]);

    res.status(201).json({
      message: "Kaonty voaforona soa aman-tsara. Afaka miditra ianao.",
      user: result.rows[0]
    });
  } catch (error) {
    console.error("REGISTER ERROR:", error);

    if (error.code === "23505") {
      return res.status(409).json({
        message: "Efa misy io laharana na username io."
      });
    }

    res.status(500).json({
      message: "Tsy nahomby ny famoronana kaonty."
    });
  }
});

// ==================================================
// CONNEXION
// ==================================================

app.post("/api/login", async (req, res) => {
  try {
    const { numero, password } = req.body;

    if (!numero || !password) {
      return res.status(400).json({
        message: "Fenoy ny numéro sy mot de passe."
      });
    }

    const user = await findUserByNumero(numero);

    if (!user) {
      return res.status(401).json({
        message: "Tsy hita ny kaonty. Hamarino ny laharana."
      });
    }

    const valid = await bcrypt.compare(password, user.password);

    if (!valid) {
      return res.status(401).json({
        message: "Mot de passe diso."
      });
    }

    const token = jwt.sign(
      { id: user.id },
      JWT_SECRET,
      { expiresIn: "7d" }
    );

    res.json({
      token,
      user: publicUser(user)
    });
  } catch (error) {
    console.error("LOGIN ERROR:", error);

    res.status(500).json({
      message: "Erreur serveur lors de la connexion."
    });
  }
});

// ==================================================
// COMPTE
// ==================================================

app.get("/api/me", auth, async (req, res) => {
  try {
    const user = await getUser(req);

    if (!user) {
      return res.status(404).json({
        message: "Kaonty tsy hita."
      });
    }

    res.json({ user: publicUser(user) });
  } catch (error) {
    res.status(500).json({
      message: "Tsy afaka maka ny mombamomba ny kaonty."
    });
  }
});

// ==================================================
// WALLETS
// ==================================================

app.get("/api/wallets", (req, res) => {
  res.json({ wallets });
});

// ==================================================
// DEPOT MANUEL
// ==================================================

app.post("/api/deposit", auth, async (req, res) => {
  try {
    const user = await getUser(req);

    if (!user) {
      return res.status(404).json({
        message: "Kaonty tsy hita."
      });
    }

    const { walletId, amount, reference, proof } = req.body;
    const wallet = wallets.find(w => w.id === String(walletId || ""));
    const value = Number(amount);

    if (!wallet) {
      return res.status(400).json({
        message: "Safidio aloha ny fomba fandoavana."
      });
    }

    if (!Number.isFinite(value) || value <= 0) {
      return res.status(400).json({
        message: "Ampidiro ny vola marina."
      });
    }

    if (wallet.currency === "MGA" && value < 4500) {
      return res.status(400).json({
        message: "Madagasikara: 4 500 Ar farafahakeliny."
      });
    }

    if (wallet.currency === "USD" && value < 1) {
      return res.status(400).json({
        message: "Montant minimum: 1 USD."
      });
    }

    const ref = String(reference || "").trim();
    const proofText = String(proof || "").trim();

    if (!ref) {
      return res.status(400).json({
        message: "Référence de paiement obligatoire."
      });
    }

    const result = await pool.query(`
      INSERT INTO deposits
        (user_id,nom,numero,method,amount,reference,status,
         date,wallet_id,currency,proof)
      VALUES ($1,$2,$3,$4,$5,$6,'pending',$7,$8,$9,$10)
      RETURNING id
    `, [
      user.id,
      user.nom,
      user.numero,
      wallet.network,
      value,
      ref,
      now(),
      wallet.id,
      wallet.currency,
      proofText
    ]);

    res.status(201).json({
      message: "Demande dépôt voaray. Miandry fanamarinana admin.",
      depositId: result.rows[0].id
    });
  } catch (error) {
    console.error("DEPOSIT ERROR:", error);

    res.status(500).json({
      message: "Tsy nahomby ny fangatahana dépôt."
    });
  }
});

// ==================================================
// RETRAIT
// 5% FRAIS - TSY MISY COMMISSION 15% AMIN'NY RETRAIT
// ==================================================

app.post("/api/withdraw", auth, async (req, res) => {
  const client = await pool.connect();

  try {
    const amount = Number(req.body.amount);
    const method = String(req.body.method || "").trim();
    const destination = String(req.body.destination || "").trim();

    if (!Number.isFinite(amount) || amount < MIN_WITHDRAW) {
      return res.status(400).json({
        message: "Retrait minimum: 2 USD."
      });
    }

    if (!method || !destination) {
      return res.status(400).json({
        message: "Fenoy ny méthode sy destination."
      });
    }

    const minutes = madagascarMinutes();

    if (minutes < 510 || minutes >= 1080) {
      return res.status(400).json({
        message: "Retrait azo atao amin'ny 08:30 hatramin'ny 18:00 ora Madagascar."
      });
    }

    await client.query("BEGIN");

    const userResult = await client.query(
      "SELECT * FROM users WHERE id=$1 FOR UPDATE",
      [req.user.id]
    );

    const user = userResult.rows[0];

    if (!user) {
      await client.query("ROLLBACK");
      return res.status(404).json({
        message: "Kaonty tsy hita."
      });
    }

    const recent = await client.query(`
      SELECT id
      FROM withdrawals
      WHERE user_id=$1
        AND status IN ('pending','approved')
        AND created_at > NOW()-INTERVAL '24 hours'
      LIMIT 1
    `, [user.id]);

    if (recent.rows.length) {
      await client.query("ROLLBACK");
      return res.status(429).json({
        message: "Retrait iray ihany no azo atao ao anatin'ny 24 ora."
      });
    }

    if (Number(user.balance || 0) < amount) {
      await client.query("ROLLBACK");
      return res.status(400).json({
        message: "Solde insuffisant."
      });
    }

    const fee = money(amount * WITHDRAW_FEE_RATE);
    const payout = money(amount - fee);

    await client.query(
      "UPDATE users SET balance=balance-$1 WHERE id=$2",
      [amount, user.id]
    );

    const inserted = await client.query(`
      INSERT INTO withdrawals
        (user_id,nom,numero,amount,fee,payout,method,destination,status)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'pending')
      RETURNING id
    `, [
      user.id,
      user.nom,
      user.numero,
      amount,
      fee,
      payout,
      method,
      destination
    ]);

    await client.query("COMMIT");

    res.status(201).json({
      message: "Demande retrait voaray. Miandry validation admin.",
      withdrawal: {
        id: inserted.rows[0].id,
        amount,
        fee,
        payout,
        status: "pending"
      }
    });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    console.error("WITHDRAW ERROR:", error);

    res.status(500).json({
      message: "Erreur lors de la demande retrait."
    });
  } finally {
    client.release();
  }
});

// ==================================================
// HISTORIQUE
// ==================================================

app.get("/api/history", auth, async (req, res) => {
  try {
    const [deposits, withdrawals, tickets] = await Promise.all([
      pool.query(`
        SELECT id,method,amount,reference,status,currency,date,created_at
        FROM deposits
        WHERE user_id=$1
        ORDER BY id DESC
      `, [req.user.id]),

      pool.query(`
        SELECT id,amount,fee,payout,method,destination,status,created_at,processed_at
        FROM withdrawals
        WHERE user_id=$1
        ORDER BY id DESC
      `, [req.user.id]),

      pool.query(`
        SELECT id,numbers,category,stake,matched_count,status,prize,round_id,created_at
        FROM lucky_tickets
        WHERE user_id=$1
        ORDER BY id DESC
      `, [req.user.id])
    ]);

    res.json({
      deposits: deposits.rows.map(row => ({
        ...row,
        amount: Number(row.amount || 0)
      })),
      withdrawals: withdrawals.rows.map(row => ({
        ...row,
        amount: Number(row.amount || 0),
        fee: Number(row.fee || 0),
        payout: Number(row.payout || 0)
      })),
      tickets: tickets.rows
    });
  } catch (error) {
    console.error("HISTORY ERROR:", error);

    res.status(500).json({
      message: "Tsy afaka maka ny historique."
    });
  }
});

// ==================================================
// SUPPORT
// ==================================================

app.post("/api/support", auth, async (req, res) => {
  try {
    const user = await getUser(req);
    const message = String(req.body.message || "").trim();

    if (!user) {
      return res.status(404).json({
        message: "Kaonty tsy hita."
      });
    }

    if (!message || message.length > 5000) {
      return res.status(400).json({
        message: "Hafatra tsy mety na lava loatra."
      });
    }

    await pool.query(`
      INSERT INTO supports(user_id,nom,numero,message,date)
      VALUES($1,$2,$3,$4,$5)
    `, [user.id, user.nom, user.numero, message, now()]);

    res.json({
      message: "Hafatra voaray. Afaka jerena amin'ny admin."
    });
  } catch (error) {
    console.error("SUPPORT ERROR:", error);

    res.status(500).json({
      message: "Tsy afaka mandefa hafatra amin'izao fotoana izao."
    });
  }
});

// ==================================================
// FANOVANA MOT DE PASSE
// ==================================================

app.post("/api/change-password", auth, async (req, res) => {
  try {
    const user = await getUser(req);
    const { oldPassword, newPassword } = req.body;

    if (!user) {
      return res.status(404).json({
        message: "Kaonty tsy hita."
      });
    }

    if (!oldPassword || !newPassword) {
      return res.status(400).json({
        message: "Fenoy ny mot de passe taloha sy vaovao."
      });
    }

    if (String(newPassword).length < 8) {
      return res.status(400).json({
        message: "Mot de passe vaovao: 8 caractères farafahakeliny."
      });
    }

    const valid = await bcrypt.compare(oldPassword, user.password);

    if (!valid) {
      return res.status(400).json({
        message: "Mot de passe taloha diso."
      });
    }

    const hash = await bcrypt.hash(newPassword, 12);

    await pool.query(
      "UPDATE users SET password=$1 WHERE id=$2",
      [hash, user.id]
    );

    res.json({
      message: "Mot de passe voaova soa aman-tsara."
    });
  } catch (error) {
    console.error("CHANGE PASSWORD ERROR:", error);

    res.status(500).json({
      message: "Tsy nahomby ny fanovana mot de passe."
    });
  }
});

// ==================================================
// LUCKY - TICKET DEMO TALOHANY
// Tazonina ho an'ny compatibilité
// ==================================================

app.post("/api/lucky/demo-ticket", auth, async (req, res) => {
  try {
    const numbers = req.body.numbers;

    if (!Array.isArray(numbers) || numbers.length !== 5) {
      return res.status(400).json({
        message: "Misafidiana isa 5."
      });
    }

    const cleanNumbers = numbers.map(Number);

    if (cleanNumbers.some(n =>
      !Number.isInteger(n) || n < 1 || n > 90
    )) {
      return res.status(400).json({
        message: "Isa 1 hatramin'ny 90 ihany."
      });
    }

    if (new Set(cleanNumbers).size !== 5) {
      return res.status(400).json({
        message: "Tsy tokony hisy isa miverina."
      });
    }

    const result = await pool.query(`
      INSERT INTO lucky_tickets(user_id,numbers)
      VALUES($1,$2)
      RETURNING id,numbers,created_at
    `, [req.user.id, JSON.stringify(cleanNumbers)]);

    res.status(201).json({
      message: "Ticket voatahiry soa aman-tsara.",
      ticket: result.rows[0]
    });
  } catch (error) {
    console.error("DEMO TICKET ERROR:", error);

    res.status(500).json({
      message: "Tsy nahomby ny fitahirizana ticket."
    });
  }
});

app.get("/api/lucky/demo-tickets", auth, async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT id,numbers,created_at
      FROM lucky_tickets
      WHERE user_id=$1
      ORDER BY id DESC
    `, [req.user.id]);

    res.json({ tickets: result.rows });
  } catch (error) {
    res.status(500).json({
      message: "Tsy afaka maka ny lisitry ny ticket."
    });
  }
});

// ==================================================
// LUCKY - ACCEPTER ET JOUER
// HTML: POST /api/lucky/enter {tickets:draft}
// ==================================================

app.post("/api/lucky/enter", auth, async (req, res) => {
  const client = await pool.connect();

  try {
    const tickets = req.body.tickets;

    if (!Array.isArray(tickets) || tickets.length < 2 || tickets.length > 5) {
      return res.status(400).json({
        message: "Ticket 2 farafahakeliny ary 5 farafahabetsany."
      });
    }

    const cleanTickets = [];
    let total = 0;

    for (const ticket of tickets) {
      const category = String(ticket.category || "").toUpperCase();
      const numbers = Array.isArray(ticket.numbers)
        ? ticket.numbers.map(Number)
        : [];

      if (!Object.prototype.hasOwnProperty.call(PRICES, category)) {
        return res.status(400).json({
          message: "Karazana ticket tsy mety."
        });
      }

      if (numbers.length !== 5 ||
          numbers.some(n => !Number.isInteger(n) || n < 1 || n > 30) ||
          new Set(numbers).size !== 5) {
        return res.status(400).json({
          message: "Ticket tsirairay dia mila isa 5 samihafa eo anelanelan'ny 1 sy 30."
        });
      }

      const stake = PRICES[category];
      total += stake;

      cleanTickets.push({
        category,
        numbers,
        stake
      });
    }

    total = money(total);

    await client.query("BEGIN");

    const gameLock = await client.query(
      "SELECT pg_try_advisory_xact_lock($1) AS locked",
      [GAME_LOCK_ID]
    );

    if (!gameLock.rows[0].locked) {
      await client.query("ROLLBACK");
      return res.status(409).json({
        message: "Miandry kely azafady, misy tirage karakaraina."
      });
    }

    const userResult = await client.query(
      "SELECT * FROM users WHERE id=$1 FOR UPDATE",
      [req.user.id]
    );

    const user = userResult.rows[0];

    if (!user) {
      await client.query("ROLLBACK");
      return res.status(404).json({
        message: "Kaonty tsy hita."
      });
    }

    if (Number(user.balance || 0) < total) {
      await client.query("ROLLBACK");
      return res.status(400).json({
        message: "Solde insuffisant. Ilaina: $" + total.toFixed(2)
      });
    }

    let roundResult = await client.query(`
      SELECT *
      FROM game_rounds
      WHERE status='open'
      ORDER BY id DESC
      LIMIT 1
      FOR UPDATE
    `);

    let round = roundResult.rows[0];

    if (!round || new Date(round.closes_at).getTime() <= Date.now()) {
      await client.query("ROLLBACK");
      return res.status(409).json({
        message: "Tsy misy manche misokatra. Havaozy ny tirage."
      });
    }

    const commission = money(total * COMMISSION_RATE);
    const netStake = money(total - commission);
    const tircePart = money(netStake * TIRCE_RATE);
    const quintePart = money(netStake - tircePart);

    await client.query(
      "UPDATE users SET balance=balance-$1 WHERE id=$2",
      [total, user.id]
    );

    await client.query(`
      UPDATE game_rounds
      SET total_stake=total_stake+$1,
          commission=commission+$2,
          tirce_pool=tirce_pool+$3,
          quinte_pool=quinte_pool+$4
      WHERE id=$5
    `, [total, commission, tircePart, quintePart, round.id]);

    await client.query(`
      UPDATE platform_wallet
      SET commission_balance=commission_balance+$1
      WHERE id=1
    `, [commission]);

    const savedTickets = [];

    for (const ticket of cleanTickets) {
      const saved = await client.query(`
        INSERT INTO lucky_tickets
          (user_id,numbers,round_id,category,stake,matched_count,status,prize)
        VALUES($1,$2,$3,$4,$5,0,'pending',0)
        RETURNING id,numbers,category,stake,matched_count,status
      `, [
        user.id,
        JSON.stringify(ticket.numbers),
        round.id,
        ticket.category,
        ticket.stake
      ]);

      savedTickets.push(saved.rows[0]);
    }

    await client.query("COMMIT");

    res.status(201).json({
      message: "Ticket voaray. Mirary soa!",
      charged: total,
      commission,
      roundId: round.id,
      tickets: savedTickets
    });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    console.error("LUCKY ENTER ERROR:", error);

    res.status(500).json({
      message: "Tsy nahomby ny fandraisana ticket."
    });
  } finally {
    client.release();
  }
});

// ==================================================
// LUCKY - STATE
// HTML: GET /api/lucky/state
// ==================================================

app.get("/api/lucky/state", auth, async (req, res) => {
  try {
    let roundResult = await pool.query(`
      SELECT *
      FROM game_rounds
      ORDER BY id DESC
      LIMIT 1
    `);

    let round = roundResult.rows[0];

    if (!round || ["finished", "cancelled"].includes(round.status)) {
      await createRound();

      roundResult = await pool.query(`
        SELECT *
        FROM game_rounds
        ORDER BY id DESC
        LIMIT 1
      `);

      round = roundResult.rows[0];
    }

    if (!round) {
      return res.json({
        round: null,
        drawnNumbers: [],
        tickets: []
      });
    }

    const ticketResult = await pool.query(`
      SELECT id,numbers,category,stake,matched_count,status,prize
      FROM lucky_tickets
      WHERE round_id=$1 AND user_id=$2
      ORDER BY id
    `, [round.id, req.user.id]);

    res.json({
      round: {
        id: round.id,
        status: round.status,
        closesAt: round.closes_at,
        drawnNumbers: round.drawn_numbers || [],
        winnerTicketId: round.winner_ticket_id,
        prize: Number(round.prize || 0),
        tircePool: Number(round.tirce_pool || 0),
        quintePool: Number(round.quinte_pool || 0),
        totalStake: Number(round.total_stake || 0)
      },
      drawnNumbers: round.drawn_numbers || [],
      tickets: ticketResult.rows.map(t => ({
        ...t,
        stake: Number(t.stake || 0),
        prize: Number(t.prize || 0)
      }))
    });
  } catch (error) {
    console.error("LUCKY STATE ERROR:", error);

    res.status(500).json({
      message: "Tsy afaka maka ny état du tirage."
    });
  }
});

// ==================================================
// ADMIN - MEMBRES
// ==================================================

app.get("/api/admin/members", isAdmin, async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT id,username,nom,pays,numero,balance,created_at
      FROM users
      ORDER BY id DESC
    `);

    res.json({ members: result.rows });
  } catch (error) {
    res.status(500).json({
      message: "Tsy afaka maka ny lisitry ny mpikambana."
    });
  }
});

// ==================================================
// ADMIN - DEPOTS
// ==================================================

app.get("/api/admin/deposits", isAdmin, async (req, res) => {
  try {
    const result = await pool.query(
      "SELECT * FROM deposits ORDER BY id DESC"
    );

    res.json({ deposits: result.rows });
  } catch (error) {
    res.status(500).json({
      message: "Tsy afaka maka ny dépôts."
    });
  }
});

// ==================================================
// ADMIN - RETRAITS
// ==================================================

app.get("/api/admin/withdrawals", isAdmin, async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT *
      FROM withdrawals
      ORDER BY id DESC
    `);

    res.json({ withdrawals: result.rows });
  } catch (error) {
    console.error("ADMIN WITHDRAWALS ERROR:", error);

    res.status(500).json({
      message: "Tsy afaka maka ny retraits."
    });
  }
});

// ==================================================
// ADMIN - SUPPORT
// ==================================================

app.get("/api/admin/support", isAdmin, async (req, res) => {
  try {
    const result = await pool.query(
      "SELECT * FROM supports ORDER BY id DESC"
    );

    res.json({ support: result.rows });
  } catch (error) {
    res.status(500).json({
      message: "Tsy afaka maka ny hafatra support."
    });
  }
});

// ==================================================
// ADMIN - STATS
// ==================================================

app.get("/api/admin/stats", isAdmin, async (req, res) => {
  try {
    const users = await pool.query(
      "SELECT COUNT(*) AS total FROM users"
    );

    const pending = await pool.query(
      "SELECT COUNT(*) AS total FROM deposits WHERE status='pending'"
    );

    const deposits = await pool.query(
      "SELECT * FROM deposits ORDER BY id DESC LIMIT 20"
    );

    res.json({
      users: Number(users.rows[0].total),
      pendingDeposits: Number(pending.rows[0].total),
      transactions: deposits.rows.map(d => ({
        id: d.id,
        type: "deposit",
        amount: Number(d.amount || 0),
        currency: d.currency,
        numero: d.numero,
        proof: d.reference,
        status: d.status
      }))
    });
  } catch (error) {
    res.status(500).json({
      message: "Tsy afaka maka ny statistiques."
    });
  }
});

// ==================================================
// ADMIN - VALIDATION DEPOT ET RETRAIT
// type: deposit ou withdrawal
// action: approve ou reject
// ==================================================

app.post("/api/admin/validate", isAdmin, async (req, res) => {
  const client = await pool.connect();

  try {
    const { type, id, action, convertedUSD } = req.body;
    const recordId = Number(id);

    if (!Number.isInteger(recordId) || recordId <= 0) {
      return res.status(400).json({
        message: "ID tsy mety."
      });
    }

    if (!["approve", "reject"].includes(action)) {
      return res.status(400).json({
        message: "Action tsy mety."
      });
    }

    if (!["deposit", "withdrawal"].includes(type)) {
      return res.status(400).json({
        message: "Type tsy tohanana."
      });
    }

    await client.query("BEGIN");

    if (type === "deposit") {
      const result = await client.query(
        "SELECT * FROM deposits WHERE id=$1 FOR UPDATE",
        [recordId]
      );

      const deposit = result.rows[0];

      if (!deposit) {
        await client.query("ROLLBACK");
        return res.status(404).json({
          message: "Dépôt tsy hita."
        });
      }

      if (deposit.status !== "pending") {
        await client.query("ROLLBACK");
        return res.status(409).json({
          message: "Efa voakarakara io dépôt io."
        });
      }

      if (action === "approve") {
        const amountUSD = Number(convertedUSD);

        if (!Number.isFinite(amountUSD) || amountUSD <= 0) {
          await client.query("ROLLBACK");
          return res.status(400).json({
            message: "Ampidiro ny vola USD marina hankatoavina."
          });
        }

        await client.query(
          "UPDATE users SET balance=balance+$1 WHERE id=$2",
          [money(amountUSD), deposit.user_id]
        );

        await client.query(`
          UPDATE deposits
          SET status='approved',amount=$1,currency='USD'
          WHERE id=$2
        `, [money(amountUSD), deposit.id]);
      } else {
        await client.query(
          "UPDATE deposits SET status='rejected' WHERE id=$1",
          [deposit.id]
        );
      }

      await client.query("COMMIT");

      return res.json({
        message: action === "approve"
          ? "Dépôt approuvé. Solde mis à jour."
          : "Dépôt refusé."
      });
    }

    if (type === "withdrawal") {
      const result = await client.query(
        "SELECT * FROM withdrawals WHERE id=$1 FOR UPDATE",
        [recordId]
      );

      const withdrawal = result.rows[0];

      if (!withdrawal) {
        await client.query("ROLLBACK");
        return res.status(404).json({
          message: "Retrait tsy hita."
        });
      }

      if (withdrawal.status !== "pending") {
        await client.query("ROLLBACK");
        return res.status(409).json({
          message: "Efa voakarakara io retrait io."
        });
      }

      if (action === "approve") {
        await client.query(`
          UPDATE withdrawals
          SET status='approved',processed_at=NOW()
          WHERE id=$1
        `, [withdrawal.id]);
      } else {
        // Averina amin'ny solde ny vola nesorina tamin'ny fangatahana.
        await client.query(
          "UPDATE users SET balance=balance+$1 WHERE id=$2",
          [withdrawal.amount, withdrawal.user_id]
        );

        await client.query(`
          UPDATE withdrawals
          SET status='rejected',processed_at=NOW()
          WHERE id=$1
        `, [withdrawal.id]);
      }

      await client.query("COMMIT");

      return res.json({
        message: action === "approve"
          ? "Retrait approuvé."
          : "Retrait refusé. Vola naverina tamin'ny solde."
      });
    }
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    console.error("ADMIN VALIDATION ERROR:", error);

    res.status(500).json({
      message: "Erreur lors de la validation."
    });
  } finally {
    client.release();
  }
});

// ==================================================
// PAGE PRINCIPALE
// ==================================================

app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "index.html"));
});

// ==================================================
// ROUTE API INCONNUE
// ==================================================

app.use((req, res) => {
  if (req.path.startsWith("/api/")) {
    return res.status(404).json({
      message: "Route API tsy hita."
    });
  }

  res.status(404).send("Page introuvable.");
});

// ==================================================
// DEMARRAGE
// ==================================================

async function startServer() {
  try {
    await initDB();

    app.listen(PORT, () => {
      console.log("MADA MLALAO démarré sur le port " + PORT);
      console.log("PostgreSQL connecté.");
    });

    // Mandeha ho azy ny moteur de tirage.
    setInterval(() => {
      engineStep().catch(error => {
        console.error("ENGINE TIMER ERROR:", error);
      });
    }, 2000);

    // Mamorona manche voalohany raha mbola tsy misy.
    await createRound().catch(error => {
      console.error("CREATE ROUND ERROR:", error);
    });

  } catch (error) {
    console.error("ERREUR INITIALISATION POSTGRESQL:", error);
    process.exit(1);
  }
}

startServer();
