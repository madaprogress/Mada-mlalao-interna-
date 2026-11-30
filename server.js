// MADA MLALAO - SERVER.JS
// Compatible avec le index.html fourni
// PostgreSQL : comptes, dépôts, historique, support et tickets LUCKY

const express = require("express");
const jwt = require("jsonwebtoken");
const bcrypt = require("bcryptjs");
const { Pool } = require("pg");
const path = require("path");

const app = express();
const PORT = process.env.PORT || 3000;

const DATABASE_URL = process.env.DATABASE_URL;
const JWT_SECRET = process.env.JWT_SECRET;
const ADMIN_KEY = process.env.ADMIN_KEY;

if (!DATABASE_URL) {
  console.error("ERREUR : DATABASE_URL manquant dans Render.");
  process.exit(1);
}

if (!JWT_SECRET || JWT_SECRET.length < 32) {
  console.error("ERREUR : Configurez JWT_SECRET dans Render avec au moins 32 caractères.");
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

const now = () => new Date().toISOString();

// --------------------------------------------------
// WALLETS DE DEPOT
// --------------------------------------------------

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

// --------------------------------------------------
// OUTILS
// --------------------------------------------------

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
    "SELECT * FROM users WHERE id = $1",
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

// --------------------------------------------------
// POSTGRESQL - INITIALISATION SANS SUPPRIMER LES DONNEES
// --------------------------------------------------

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
    ALTER TABLE users
    ADD COLUMN IF NOT EXISTS username TEXT
  `);

  await pool.query(`
    ALTER TABLE users
    ADD COLUMN IF NOT EXISTS age_confirmed BOOLEAN DEFAULT FALSE
  `);

  await pool.query(`
    ALTER TABLE users
    ADD COLUMN IF NOT EXISTS terms_accepted BOOLEAN DEFAULT FALSE
  `);

  await pool.query(`
    ALTER TABLE users
    ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ DEFAULT NOW()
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
    ALTER TABLE deposits
    ADD COLUMN IF NOT EXISTS wallet_id TEXT
  `);

  await pool.query(`
    ALTER TABLE deposits
    ADD COLUMN IF NOT EXISTS currency TEXT DEFAULT 'USD'
  `);

  await pool.query(`
    ALTER TABLE deposits
    ADD COLUMN IF NOT EXISTS proof TEXT
  `);

  await pool.query(`
    ALTER TABLE deposits
    ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ DEFAULT NOW()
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
    CREATE INDEX IF NOT EXISTS deposits_user_id_idx
    ON deposits(user_id)
  `);

  await pool.query(`
    CREATE INDEX IF NOT EXISTS supports_user_id_idx
    ON supports(user_id)
  `);

  await pool.query(`
    CREATE INDEX IF NOT EXISTS lucky_tickets_user_id_idx
    ON lucky_tickets(user_id)
  `);

  console.log("MADA MLALAO : PostgreSQL prêt.");
}

// --------------------------------------------------
// STATUS
// --------------------------------------------------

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

// --------------------------------------------------
// INSCRIPTION
// --------------------------------------------------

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
        message: "Anaran'ny mpampiasa: 3 ka hatramin'ny 30 caractères."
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
        message: "Ny mot de passe dia tokony ho 8 caractères farafahakeliny."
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

    const existingPhone = await findUserByNumero(numero);

    if (existingPhone) {
      return res.status(409).json({
        message: "Efa misy kaonty mampiasa io laharana io."
      });
    }

    const existingUsername = await pool.query(
      "SELECT id FROM users WHERE LOWER(username) = LOWER($1) LIMIT 1",
      [username]
    );

    if (existingUsername.rows.length) {
      return res.status(409).json({
        message: "Efa misy mampiasa io username io."
      });
    }

    const passwordHash = await bcrypt.hash(password, 12);

    const result = await pool.query(
      `INSERT INTO users
       (username, nom, pays, numero, password, age_confirmed, terms_accepted)
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       RETURNING id, username, nom, pays, numero, balance`,
      [
        username,
        nom,
        pays,
        numero,
        passwordHash,
        true,
        true
      ]
    );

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

// --------------------------------------------------
// CONNEXION
// --------------------------------------------------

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

// --------------------------------------------------
// INFORMATIONS DU COMPTE CONNECTE
// --------------------------------------------------

app.get("/api/me", auth, async (req, res) => {
  try {
    const user = await getUser(req);

    if (!user) {
      return res.status(404).json({
        message: "Kaonty tsy hita."
      });
    }

    res.json({
      user: publicUser(user)
    });

  } catch (error) {
    res.status(500).json({
      message: "Tsy afaka maka ny mombamomba ny kaonty."
    });
  }
});

// --------------------------------------------------
// LISTE DES WALLETS
// --------------------------------------------------

app.get("/api/wallets", (req, res) => {
  res.json({ wallets });
});

// --------------------------------------------------
// DEPOT
// --------------------------------------------------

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

    if (!wallet) {
      return res.status(400).json({
        message: "Safidio aloha ny fomba fandoavana."
      });
    }

    const value = Number(amount);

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

    if (wallet.currency === "USD" && value < 0.01) {
      return res.status(400).json({
        message: "Montant minimum: 0.01 USD."
      });
    }

    const ref = String(reference || "").trim();
    const proofText = String(proof || "").trim();

    if (!ref && !proofText) {
      return res.status(400).json({
        message: "Ampidiro ny référence na porofon'ny fandoavana."
      });
    }

    const result = await pool.query(
      `INSERT INTO deposits
       (user_id, nom, numero, method, amount, reference, status,
        date, wallet_id, currency, proof)
       VALUES ($1,$2,$3,$4,$5,$6,'pending',$7,$8,$9,$10)
       RETURNING id`,
      [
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
      ]
    );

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

// --------------------------------------------------
// HISTORIQUE DES DEPOTS
// --------------------------------------------------

app.get("/api/history", auth, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT id, method, amount, reference, status,
              currency, date, created_at
       FROM deposits
       WHERE user_id = $1
       ORDER BY id DESC`,
      [req.user.id]
    );

    res.json({
      deposits: result.rows.map(row => ({
        ...row,
        amount: Number(row.amount || 0)
      }))
    });

  } catch (error) {
    console.error("HISTORY ERROR:", error);

    res.status(500).json({
      message: "Tsy afaka maka ny historique."
    });
  }
});

// --------------------------------------------------
// SUPPORT
// --------------------------------------------------

app.post("/api/support", auth, async (req, res) => {
  try {
    const user = await getUser(req);
    const message = String(req.body.message || "").trim();

    if (!user) {
      return res.status(404).json({
        message: "Kaonty tsy hita."
      });
    }

    if (!message) {
      return res.status(400).json({
        message: "Soraty aloha ny hafatra."
      });
    }

    if (message.length > 5000) {
      return res.status(400).json({
        message: "Lava loatra ny hafatra."
      });
    }

    await pool.query(
      `INSERT INTO supports
       (user_id, nom, numero, message, date)
       VALUES ($1,$2,$3,$4,$5)`,
      [
        user.id,
        user.nom,
        user.numero,
        message,
        now()
      ]
    );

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

// --------------------------------------------------
// FANOVANA MOT DE PASSE
// --------------------------------------------------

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
      "UPDATE users SET password = $1 WHERE id = $2",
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

// --------------------------------------------------
// LUCKY - MITAHIRY TICKET
// --------------------------------------------------

app.post("/api/lucky/demo-ticket", auth, async (req, res) => {
  try {
    const numbers = req.body.numbers;

    if (!Array.isArray(numbers) || numbers.length !== 5) {
      return res.status(400).json({
        message: "Misafidiana isa 5."
      });
    }

    const cleanNumbers = numbers.map(Number);

    if (
      cleanNumbers.some(n =>
        !Number.isInteger(n) || n < 1 || n > 90
      )
    ) {
      return res.status(400).json({
        message: "Isa tsy mety. Isa 1 hatramin'ny 90 ihany."
      });
    }

    if (new Set(cleanNumbers).size !== 5) {
      return res.status(400).json({
        message: "Tsy tokony hisy isa miverina."
      });
    }

    const result = await pool.query(
      `INSERT INTO lucky_tickets (user_id, numbers)
       VALUES ($1,$2)
       RETURNING id, numbers, created_at`,
      [
        req.user.id,
        JSON.stringify(cleanNumbers)
      ]
    );

    res.status(201).json({
      message: "Ticket voatahiry soa aman-tsara.",
      ticket: result.rows[0]
    });

  } catch (error) {
    console.error("LUCKY TICKET ERROR:", error);

    res.status(500).json({
      message: "Tsy nahomby ny fitahirizana ticket."
    });
  }
});

app.get("/api/lucky/demo-tickets", auth, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT id, numbers, created_at
       FROM lucky_tickets
       WHERE user_id = $1
       ORDER BY id DESC`,
      [req.user.id]
    );

    res.json({
      tickets: result.rows
    });

  } catch (error) {
    console.error("LUCKY HISTORY ERROR:", error);

    res.status(500).json({
      message: "Tsy afaka maka ny lisitry ny ticket."
    });
  }
});

// --------------------------------------------------
// ADMIN - LISITRY NY MPILALAO
// --------------------------------------------------

app.get("/api/admin/members", isAdmin, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT id, username, nom, pays, numero,
              balance, created_at
       FROM users
       ORDER BY id DESC`
    );

    res.json({
      members: result.rows
    });

  } catch (error) {
    res.status(500).json({
      message: "Tsy afaka maka ny lisitry ny mpikambana."
    });
  }
});

// --------------------------------------------------
// ADMIN - DEPOTS
// --------------------------------------------------

app.get("/api/admin/deposits", isAdmin, async (req, res) => {
  try {
    const result = await pool.query(
      "SELECT * FROM deposits ORDER BY id DESC"
    );

    res.json({
      deposits: result.rows
    });

  } catch (error) {
    res.status(500).json({
      message: "Tsy afaka maka ny dépôts."
    });
  }
});

// --------------------------------------------------
// ADMIN - SUPPORT
// --------------------------------------------------

app.get("/api/admin/support", isAdmin, async (req, res) => {
  try {
    const result = await pool.query(
      "SELECT * FROM supports ORDER BY id DESC"
    );

    res.json({
      support: result.rows
    });

  } catch (error) {
    res.status(500).json({
      message: "Tsy afaka maka ny hafatra support."
    });
  }
});

// --------------------------------------------------
// ADMIN - STATS
// --------------------------------------------------

app.get("/api/admin/stats", isAdmin, async (req, res) => {
  try {
    const users = await pool.query(
      "SELECT COUNT(*) AS total FROM users"
    );

    const pending = await pool.query(
      "SELECT COUNT(*) AS total FROM deposits WHERE status = 'pending'"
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

// --------------------------------------------------
// ADMIN - VALIDATION DEPOT
// convertedUSD : montant USD approuve par admin
// --------------------------------------------------

app.post("/api/admin/validate", isAdmin, async (req, res) => {
  const client = await pool.connect();

  try {
    const { type, id, action, convertedUSD } = req.body;

    if (type !== "deposit") {
      return res.status(400).json({
        message: "Type tsy tohanana."
      });
    }

    if (!Number.isInteger(Number(id))) {
      return res.status(400).json({
        message: "ID tsy mety."
      });
    }

    if (!["approve", "reject"].includes(action)) {
      return res.status(400).json({
        message: "Action tsy mety."
      });
    }

    await client.query("BEGIN");

    const result = await client.query(
      "SELECT * FROM deposits WHERE id = $1 FOR UPDATE",
      [Number(id)]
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
        "UPDATE users SET balance = balance + $1 WHERE id = $2",
        [amountUSD, deposit.user_id]
      );

      await client.query(
        `UPDATE deposits
         SET status = 'approved', amount = $1, currency = 'USD'
         WHERE id = $2`,
        [amountUSD, deposit.id]
      );
    } else {
      await client.query(
        "UPDATE deposits SET status = 'rejected' WHERE id = $1",
        [deposit.id]
      );
    }

    await client.query("COMMIT");

    res.json({
      message: action === "approve"
        ? "Dépôt approuvé. Solde mis à jour."
        : "Dépôt refusé."
    });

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

// --------------------------------------------------
// PAGE PRINCIPALE
// --------------------------------------------------

app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "index.html"));
});

// --------------------------------------------------
// ERREURS
// --------------------------------------------------

app.use((req, res) => {
  if (req.path.startsWith("/api/")) {
    return res.status(404).json({
      message: "Route API tsy hita."
    });
  }

  res.status(404).send("Page introuvable.");
});

// --------------------------------------------------
// DEMARRAGE
// --------------------------------------------------

async function startServer() {
  try {
    await initDB();

    app.listen(PORT, () => {
      console.log("MADA MLALAO démarré sur le port " + PORT);
      console.log("PostgreSQL connecté.");
    });

  } catch (error) {
    console.error("ERREUR INITIALISATION POSTGRESQL:", error);
    process.exit(1);
  }
}

startServer();
