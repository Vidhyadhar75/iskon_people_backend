import express from "express";
import http from "http";
import { Server } from "socket.io";
import cors from "cors";
import mysql from "mysql2/promise";

// ================== APP ==================
const app = express();
app.use(cors());
app.use(express.json());

// ================== SERVER ==================
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: "*" }
});

// ================== DB ==================
const db = mysql.createPool({
  host: "34.44.38.97",
  user: "appuser2",
  password: "StrongPass123!",
  database: "people_counter",
  waitForConnections: true,
  connectionLimit: 10,

  ssl: {
    rejectUnauthorized: false
  }
});
setInterval(async () => {
  try {
    await db.query("SELECT 1");
    console.log("💓 DB Alive");
  } catch (err) {
    console.error("DB Lost:", err);
  }
}, 60000); // every 1 min
// ================== TEST DB ==================
io.on("connection", (socket) => {
  console.log("⚡ Client connected");

  socket.on("disconnect", () => {
    console.log("❌ Client disconnected");
  });

  socket.on("error", (err) => {
    console.log("Socket Error:", err);
  });
});

// ================== SOCKET REALTIME ==================
setInterval(async () => {
  try {
    const [today] = await db.query(`
      SELECT CAST(SUM(in_count) AS UNSIGNED) as total_in, SUM(out_count) as total_out 
      FROM counts WHERE DATE(CONVERT_TZ(timestamp,'+00:00','+05:30')) = DATE(NOW())
    `);

    const [hour] = await db.query(`
      SELECT HOUR(timestamp) as hour, 
      CAST(SUM(in_count) AS UNSIGNED) as in_count, 
      SUM(out_count) as out_count 
      FROM counts 
      WHERE DATE(CONVERT_TZ(timestamp,'+00:00','+05:30')) = DATE(NOW())
      GROUP BY hour
    `);

    const [minute] = await db.query(`
      SELECT DATE_FORMAT(timestamp,'%H:%i') as minute, 
      CAST(SUM(in_count) AS UNSIGNED) as in_count, 
      SUM(out_count) as out_count 
      FROM counts 
      WHERE DATE(CONVERT_TZ(timestamp,'+00:00','+05:30')) = DATE(NOW())
      GROUP BY minute
      ORDER BY minute
    `);

    const current =
      (today[0]?.total_in || 0) - (today[0]?.total_out || 0);

    io.emit("data", {
      today: today[0],
      hourData: hour,
      minuteData: minute,
      alert: {
        current_people: current,
        alert: current > 100
      }
    });

  } catch (err) {
    console.error("❌ SOCKET DB ERROR:", err);
  }
}, 5000);
// ================== INSERT DATA ==================
app.post("/api/count", async (req, res) => {
  try {
    const { camera_id, in_count, out_count } = req.body;

    await db.query(`
      INSERT INTO counts (camera_id, in_count, out_count, timestamp)
      VALUES (
        ?, ?, ?, 
        DATE_FORMAT(CONVERT_TZ(NOW(), '+00:00', '+05:30'), '%Y-%m-%d %H:%i:00')
      )
      ON DUPLICATE KEY UPDATE
        in_count = VALUES(in_count),
        out_count = VALUES(out_count)
    `, [camera_id || "cam1", in_count, out_count]);

    res.send("Saved");

  } catch (err) {
    console.error(err);
    res.status(500).send("DB error");
  }
});

// ================== TODAY TOTAL ==================
app.get("/api/today", async (req, res) => {
  try {
    const [result] = await db.query(`
      SELECT 
        CAST(SUM(in_count) AS UNSIGNED) as total_in,
        SUM(out_count) as total_out
      FROM counts
      WHERE DATE(timestamp + INTERVAL 5 HOUR + INTERVAL 30 MINUTE) = DATE(CONVERT_TZ(NOW(), '+00:00', '+05:30'))
    `);

    res.json(result[0]);

  } catch (err) {
    res.status(500).send(err);
  }
});
app.get("/api/range", async (req, res) => {
  try {
    const { from, to } = req.query;

    const [result] = await db.query(`
      SELECT 
        CAST(SUM(in_count) AS UNSIGNED) as total_in,
        SUM(out_count) as total_out
      FROM counts
      WHERE timestamp BETWEEN ? AND ?
    `, [from, to]);

    res.json(result[0]);

  } catch (err) {
    res.status(500).send(err);
  }
});
app.get("/api/day-analysis", async (req, res) => {
  try {
    const { date } = req.query;

    console.log("📅 Received date:", date); // 👈 ADD THIS

    if (!date) {
      return res.status(400).json({ error: "Date is required" });
    }

    const [totalResult] = await db.query(`
      SELECT 
        COALESCE(CAST(SUM(in_count) AS UNSIGNED),0) as total_in,
        COALESCE(SUM(out_count),0) as total_out
      FROM counts
      WHERE DATE(timestamp) = ?
    `, [date]);

    const [hourlyResult] = await db.query(`
      SELECT 
        HOUR(timestamp) as hour,
        CAST(SUM(in_count) AS UNSIGNED) as in_count,
        SUM(out_count) as out_count
      FROM counts
      WHERE DATE(timestamp) = ?
      GROUP BY hour
      ORDER BY hour
    `, [date]);

    let peak = null;
    let low = null;

    hourlyResult.forEach(h => {
      if (!peak || h.in_count > peak.in_count) peak = h;
      if (!low || h.in_count < low.in_count) low = h;
    });

    res.json({
      total: totalResult[0],
      hourly: hourlyResult,
      peak,
      low
    });

  } catch (err) {
    console.error("DAY ANALYSIS ERROR:", err);
    res.status(500).send(err);
  }
});
// ================== HOURLY ==================
app.get("/api/hour", async (req, res) => {
  try {
    const [result] = await db.query(`
      SELECT 
  HOUR(CONVERT_TZ(timestamp,'+00:00','+05:30')) as hour,
  CAST(SUM(in_count) AS UNSIGNED) as in_count,
  SUM(out_count) as out_count
FROM counts
WHERE DATE(CONVERT_TZ(timestamp,'+00:00','+05:30')) = DATE(CONVERT_TZ(NOW(), '+00:00', '+05:30'))
GROUP BY hour
ORDER BY hour
    `);

    res.json(result);

  } catch (err) {
    res.status(500).send(err);
  }
});

// ================== MINUTE ==================
app.get("/api/minute", async (req, res) => {
  try {
    const [result] = await db.query(`
      SELECT 
  DATE_FORMAT(CONVERT_TZ(timestamp,'+00:00','+05:30'), '%H:%i') as minute,
  CAST(SUM(in_count) AS UNSIGNED) as in_count,
  SUM(out_count) as out_count
FROM counts
WHERE DATE(CONVERT_TZ(timestamp,'+00:00','+05:30')) = DATE(CONVERT_TZ(NOW(), '+00:00', '+05:30'))
GROUP BY minute
ORDER BY minute
    `);

    res.json(result);

  } catch (err) {
    res.status(500).send(err);
  }
});

// ================== DAILY ==================
app.get("/api/day", async (req, res) => {
  try {
    const [result] = await db.query(`
      SELECT 
        DATE(timestamp) as day,
        CAST(SUM(in_count) AS UNSIGNED) as in_count,
        SUM(out_count) as out_count
      FROM counts
      GROUP BY day
      ORDER BY day DESC
    `);

    res.json(result);

  } catch (err) {
    res.status(500).send(err);
  }
});
// ================== CURRENT PEOPLE ==================
app.get("/api/current", async (req, res) => {
  try {
    const [result] = await db.query(`
      SELECT 
        CAST(SUM(in_count) AS UNSIGNED) - SUM(out_count) as current_people
      FROM counts
      WHERE DATE(timestamp + INTERVAL 5 HOUR + INTERVAL 30 MINUTE) = DATE(CONVERT_TZ(NOW(), '+00:00', '+05:30'))
    `);

    res.json(result[0]);

  } catch (err) {
    res.status(500).send(err);
  }
});
app.get("/api/week", async (req, res) => {
  try {
    const [result] = await db.query(`
      SELECT 
        DAYNAME(timestamp) as day,
        CAST(SUM(in_count) AS UNSIGNED) as in_count,
        SUM(out_count) as out_count
      FROM counts
      WHERE YEARWEEK(timestamp, 1) = YEARWEEK(DATE(CONVERT_TZ(NOW(), '+00:00', '+05:30')), 1)
      GROUP BY day
    `);

    res.json(result);

  } catch (err) {
    res.status(500).send(err);
  }
});
app.get("/api/month", async (req, res) => {
  try {
    const [result] = await db.query(`
      SELECT 
        DATE(timestamp) as day,
        CAST(SUM(in_count) AS UNSIGNED) as in_count,
        SUM(out_count) as out_count
      FROM counts
      WHERE MONTH(timestamp) = MONTH(DATE(CONVERT_TZ(NOW(), '+00:00', '+05:30')))
      GROUP BY day
    `);

    res.json(result);

  } catch (err) {
    res.status(500).send(err);
  }
});
app.get("/api/average", async (req, res) => {
  try {
    const [result] = await db.query(`
      SELECT 
        AVG(in_count) as avg_in,
        AVG(out_count) as avg_out
      FROM counts
      WHERE DATE(timestamp + INTERVAL 5 HOUR + INTERVAL 30 MINUTE) = DATE(CONVERT_TZ(NOW(), '+00:00', '+05:30'))
    `);

    res.json(result[0]);

  } catch (err) {
    res.status(500).send(err);
  }
});
app.get("/api/alert", async (req, res) => {
  try {
    const [result] = await db.query(`
      SELECT 
        CAST(SUM(in_count) AS UNSIGNED) - SUM(out_count) as current_people
      FROM counts
      WHERE DATE(timestamp + INTERVAL 5 HOUR + INTERVAL 30 MINUTE) = DATE(CONVERT_TZ(NOW(), '+00:00', '+05:30'))
    `);

    const people = result[0]?.current_people || 0;

    res.json({
      current_people: people,
      alert: people > 100
    });

  } catch (err) {
    res.status(500).send(err);
  }
});
app.get("/api/predict", async (req, res) => {
  try {
    const [result] = await db.query(`
      SELECT HOUR(timestamp) as hour, AVG(in_count) as avg
      FROM counts
      GROUP BY hour
    `);

    const peak = result.reduce((max, h) =>
      h.avg > (max?.avg || 0) ? h : max, {}
    );

    res.json({
      next_peak_hour: peak.hour
    });

  } catch (err) {
    res.status(500).send(err);
  }
});

// ================== START SERVER ==================
app.get("/", (req, res) => {
  res.send("Backend running 🚀");
});

// ================== START SERVER (IMPORTANT) ==================
server.listen(3000, "0.0.0.0", () => {
  console.log("🚀 Server + WebSocket running on port 3000");
});
