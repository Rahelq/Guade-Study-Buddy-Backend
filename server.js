const express = require("express");
const mongoose = require("mongoose");
const cors = require("cors");
const path = require("path");
const morgan = require("morgan");
require("dotenv").config();
const http = require("http");
const { Server } = require("socket.io");

const apiRoutes = require('./src/routes/apiRoutes');
const { buildReference } = require('./src/docs/apiReference');
const reference = buildReference(apiRoutes);

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
	cors: {
		origin: (process.env.FRONTEND_URL || 'http://localhost:3000').split(',').map(value => value.trim()),
		methods: ["GET", "POST"],
	},
});
const PORT = process.env.PORT || 5000;

// Middleware
app.use(cors());
app.use(express.json());
app.use(morgan('dev', {skip: req => req.path.startsWith('/api/users/reset-password/')}));

// Readiness reflects the shared MongoDB connection used by every module.
app.get('/api/health', (req, res) => {
  const connected = mongoose.connection.readyState === 1;
  res.status(connected ? 200 : 503).json({ status: connected ? 'ok' : 'unavailable', database: connected ? 'connected' : 'disconnected' });
});

// The same mounted routes supply the public API reference.
for (const [, prefix, router] of apiRoutes) app.use(prefix, router);

app.set("view engine", "ejs");
app.set("views", path.join(__dirname, "src", "views"));

// Error handling middleware
// Includes JSON parser errors raised before the resource router is reached.
app.use("/api/resources", require("./src/controllers/resourceController").errorHandler);
app.use(require('./src/utils/apiHelpers').errorHandler);

app.get("/", (req, res) => {
	res.render("home", { reference });
});

app.set('io', io);
require('./src/socket/chatSocket')(io);

// 404 handler
app.use((req, res) => {
	res.status(404).json({ error: "Route not found" });
});

async function start() {
  try {
    await mongoose.connect(process.env.MONGO_URI || process.env.MONGODB_URI, { serverSelectionTimeoutMS: 10000 });
    console.log('Connected to MongoDB');
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(PORT, () => {
        server.removeListener('error', reject);
        console.log(`Server running on http://localhost:${PORT}`);
        resolve();
      });
    });
  } catch (error) {
    console.error('Server startup failed', { type: error.name, code: error.code });
    await mongoose.disconnect();
    process.exitCode = 1;
  }
}
start();
