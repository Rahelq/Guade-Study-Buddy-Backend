const express = require("express");
const mongoose = require("mongoose");
const cors = require("cors");
const path = require("path");
const morgan = require("morgan");
require("dotenv").config();
const http = require("http");
const { Server } = require("socket.io");

// Import routes
const studySessionRoutes = require("./src/routes/studySessionRoutes");
const resourceRoutes = require("./src/routes/resourceRoutes");
const userRoutes = require("./src/routes/userRoutes");
const searchRoutes = require("./src/routes/searchRoutes");
const interestRoutes = require("./src/routes/interestRoutes");
const buddyRoutes = require("./src/routes/buddyRoutes");
const googleAuthRoutes = require("./src/routes/googleAuthRoutes");
const profileRoutes = require("./src/routes/profileRoutes");
const chatRoutes = require("./src/routes/chatRoutes");
const postRoutes = require("./src/routes/postRoutes");

const Message = require("./src/models/Message");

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

// Use routes
app.use("/api/users", userRoutes);
app.use("/api/resources", resourceRoutes);
app.use("/api/sessions", studySessionRoutes);
app.use("/api/search", searchRoutes);
app.use("/api/interests", interestRoutes);
app.use("/api/buddies", buddyRoutes);
app.use("/api/auth", googleAuthRoutes);
app.use("/api/profile", profileRoutes); 
app.use("/api/chat", chatRoutes);
app.use("/api/posts", postRoutes);

app.set("view engine", "ejs");
app.set("views", path.join(__dirname, "src", "views"));

// Error handling middleware
// Includes JSON parser errors raised before the resource router is reached.
app.use("/api/resources", require("./src/controllers/resourceController").errorHandler);
app.use(require('./src/utils/apiHelpers').errorHandler);

app.get("/", (req, res) => {
	const baseUrl = `${req.protocol}://${req.get("host")}`;
	res.render("home", { base_url: baseUrl });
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
