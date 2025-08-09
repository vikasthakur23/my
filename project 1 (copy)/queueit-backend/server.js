const express = require('express');
const mongoose = require('mongoose');
const passport = require('passport');
const GoogleStrategy = require('passport-google-oauth20').Strategy;
const session = require('express-session');
const cors = require('cors');
const QRCode = require('qrcode');
const { ObjectId } = mongoose.Types;
const app = express();

require('dotenv').config();

// Middleware
app.use(cors({ origin: 'http://localhost:3000', credentials: true }));
app.use(express.json());
app.use(session({ secret: 'queueit-secret', resave: false, saveUninitialized: false }));
app.use(passport.initialize());
app.use(passport.session());

// MongoDB Connection
mongoose.connect('mongodb://localhost/queueit', { useNewUrlParser: true, useUnifiedTopology: true })
  .then(() => console.log('MongoDB connected'))
  .catch(err => {
    console.error('MongoDB connection error:', err.message);
    process.exit(1);
  });

// Schemas
const userQueueSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: false },
  guestId: { type: String, required: false },
  tokenNumber: Number,
  joinedAt: { type: Date, default: Date.now },
  status: { type: String, enum: ['waiting', 'served', 'skipped', 'late'], default: 'waiting' },
  notified: { type: Boolean, default: false }
});

const queueSchema = new mongoose.Schema({
  name: String,
  venueId: { type: mongoose.Schema.Types.ObjectId, ref: 'Venue' },
  isActive: { type: Boolean, default: true },
  averageServiceTime: { type: Number, default: 120 },
  nowServing: { type: Number, default: 0 },
  queue: [userQueueSchema]
});

const venueSchema = new mongoose.Schema({
  name: String,
  location: String,
  queues: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Queue' }]
});

const userSchema = new mongoose.Schema({
  name: String,
  email: String,
  role: { type: String, enum: ['user', 'admin', 'superadmin'], default: 'user' },
  history: [{ queueId: { type: mongoose.Schema.Types.ObjectId, ref: 'Queue' }, tokenNumber: Number, status: String, joinedAt: Date, servedAt: Date }]
});

const User = mongoose.model('User', userSchema);
const Venue = mongoose.model('Venue', venueSchema);
const Queue = mongoose.model('Queue', queueSchema);

// Seed Initial Data
async function seedData() {
  const venueCount = await Venue.countDocuments();
  if (venueCount === 0) {
    const venue = await Venue.create({ name: 'Main Cafeteria', location: 'Block A' });
    const queue = await Queue.create({ name: 'Veg Counter', venueId: venue._id });
    await Venue.updateOne({ _id: venue._id }, { $push: { queues: queue._id } });
    await User.create({ name: 'Admin User', email: 'admin@queueit.com', role: 'admin' });
  }
}
seedData();

// Passport Google OAuth
passport.use(new GoogleStrategy({
  clientID: process.env.GOOGLE_CLIENT_ID,
  clientSecret: process.env.GOOGLE_CLIENT_SECRET,
  callbackURL: 'http://localhost:5000/auth/google/callback'
}, async (accessToken, refreshToken, profile, done) => {
  try {
    let user = await User.findOne({ email: profile.emails[0].value });
    if (!user) {
      user = await User.create({ name: profile.displayName, email: profile.emails[0].value, role: 'user' });
    }
    done(null, user);
  } catch (err) {
    done(err);
  }
}));
passport.serializeUser((user, done) => done(null, user.id));
passport.deserializeUser(async (id, done) => {
  try {
    const user = await User.findById(id);
    done(null, user);
  } catch (err) {
    done(err);
  }
});

// Role-based Middleware
const restrictTo = (...roles) => (req, res, next) => {
  if (!req.isAuthenticated()) return res.status(401).json({ error: 'Please log in' });
  if (!roles.includes(req.user.role)) return res.status(403).json({ error: `Access restricted to ${roles.join(' or ')}` });
  next();
};

// Generate QR Code
app.get('/api/queues/:id/qr', async (req, res) => {
  try {
    if (!ObjectId.isValid(req.params.id)) return res.status(400).json({ error: 'Invalid queue ID' });
    const queue = await Queue.findById(req.params.id);
    if (!queue) return res.status(404).json({ error: 'Queue not found' });
    const qrUrl = `http://localhost:3000/queue/${queue._id}`;
    const qrCode = await QRCode.toDataURL(qrUrl);
    res.json({ qrCode });
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
});

// Guest Join Queue
app.post('/api/queues/:id/guest-join', async (req, res) => {
  try {
    if (!ObjectId.isValid(req.params.id)) return res.status(400).json({ error: 'Invalid queue ID' });
    const queue = await Queue.findById(req.params.id);
    if (!queue || !queue.isActive) return res.status(400).json({ error: 'Queue not available' });

    const guestId = `guest_${Math.random().toString(36).substr(2, 9)}`;
    const tokenNumber = queue.queue.length ? queue.queue[queue.queue.length - 1].tokenNumber + 1 : 1;
    const userQueue = { guestId, tokenNumber, status: 'waiting' };
    queue.queue.push(userQueue);
    await queue.save();

    const position = queue.queue.length;
    const eta = position * queue.averageServiceTime;
    res.json({ guestId, tokenNumber, position, eta });
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
});

// Authenticated Join Queue
app.post('/api/queues/:id/join', passport.authenticate('google'), async (req, res) => {
  try {
    if (!ObjectId.isValid(req.params.id)) return res.status(400).json({ error: 'Invalid queue ID' });
    const queue = await Queue.findById(req.params.id);
    if (!queue || !queue.isActive) return res.status(400).json({ error: 'Queue not available' });

    const tokenNumber = queue.queue.length ? queue.queue[queue.queue.length - 1].tokenNumber + 1 : 1;
    const userQueue = { userId: req.user._id, tokenNumber, status: 'waiting' };
    queue.queue.push(userQueue);
    await queue.save();

    await User.updateOne(
      { _id: req.user._id },
      { $push: { history: { queueId: queue._id, tokenNumber, status: 'waiting', joinedAt: new Date() } } }
    );

    const position = queue.queue.length;
    const eta = position * queue.averageServiceTime;
    res.json({ tokenNumber, position, eta });
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
});

// Get Queue Status
app.get('/api/queues/:id/status', async (req, res) => {
  try {
    if (!ObjectId.isValid(req.params.id)) return res.status(400).json({ error: 'Invalid queue ID' });
    const queue = await Queue.findById(req.params.id);
    if (!queue) return res.status(404).json({ error: 'Queue not found' });

    let position = 0;
    let tokenNumber = null;
    if (req.user) {
      position = queue.queue.findIndex(q => q.userId && q.userId.equals(req.user._id) && q.status === 'waiting') + 1;
      tokenNumber = position > 0 ? queue.queue[position - 1].tokenNumber : null;
    } else if (req.query.guestId) {
      position = queue.queue.findIndex(q => q.guestId === req.query.guestId && q.status === 'waiting') + 1;
      tokenNumber = position > 0 ? queue.queue[position - 1].tokenNumber : null;
    }

    const eta = position * queue.averageServiceTime;
    res.json({
      nowServing: queue.nowServing,
      queueLength: queue.queue.length,
      position,
      eta,
      tokenNumber
    });
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
});

// Leave Queue
app.delete('/api/queues/:id/leave', async (req, res) => {
  try {
    if (!ObjectId.isValid(req.params.id)) return res.status(400).json({ error: 'Invalid queue ID' });
    const queue = await Queue.findById(req.params.id);
    if (!queue) return res.status(404).json({ error: 'Queue not found' });

    if (req.user) {
      queue.queue = queue.queue.filter(q => !q.userId || !q.userId.equals(req.user._id) || q.status !== 'waiting');
    } else if (req.query.guestId) {
      queue.queue = queue.queue.filter(q => q.guestId !== req.query.guestId || q.status !== 'waiting');
    } else {
      return res.status(400).json({ error: 'User or guest ID required' });
    }

    await queue.save();
    res.json({ message: 'Left queue successfully' });
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
});

// "I'm Late" Functionality
app.patch('/api/queues/:id/late', async (req, res) => {
  try {
    if (!ObjectId.isValid(req.params.id)) return res.status(400).json({ error: 'Invalid queue ID' });
    const queue = await Queue.findById(req.params.id);
    if (!queue || !queue.isActive) return res.status(400).json({ error: 'Queue not available' });

    let current;
    if (req.user) {
      current = queue.queue.find(q => q.userId && q.userId.equals(req.user._id) && q.status === 'waiting');
    } else if (req.body.guestId) {
      current = queue.queue.find(q => q.guestId === req.body.guestId && q.status === 'waiting');
    } else {
      return res.status(400).json({ error: 'User or guest ID required' });
    }

    if (!current) return res.status(400).json({ error: 'Not in queue' });

    current.status = 'late';
    const tokenNumber = queue.queue.length ? queue.queue[queue.queue.length - 1].tokenNumber + 1 : 1;
    const newEntry = {
      userId: current.userId,
      guestId: current.guestId,
      tokenNumber,
      status: 'waiting'
    };
    queue.queue.push(newEntry);
    await queue.save();

    if (req.user) {
      await User.updateOne(
        { _id: req.user._id },
        { $push: { history: { queueId: queue._id, tokenNumber, status: 'waiting', joinedAt: new Date() } } }
      );
    }

    const position = queue.queue.length;
    const eta = position * queue.averageServiceTime;
    res.json({ tokenNumber, position, eta });
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
});

// Admin: Serve Token
app.patch('/api/admin/queues/:id/serve', restrictTo('admin', 'superadmin'), async (req, res) => {
  try {
    if (!ObjectId.isValid(req.params.id)) return res.status(400).json({ error: 'Invalid queue ID' });
    const queue = await Queue.findById(req.params.id);
    if (!queue || !queue.isActive) return res.status(400).json({ error: 'Queue not available' });

    const current = queue.queue.find(q => q.tokenNumber === queue.nowServing + 1 && q.status === 'waiting');
    if (!current) return res.status(400).json({ error: 'No user to serve' });

    current.status = 'served';
    queue.nowServing += 1;
    await queue.save();

    if (current.userId) {
      await User.updateOne(
        { _id: current.userId },
        { $set: { 'history.$[elem].status': 'served', 'history.$[elem].servedAt': new Date() } },
        { arrayFilters: [{ 'elem.queueId': queue._id, 'elem.tokenNumber': current.tokenNumber }] }
      );
    }

    res.json({ message: 'User served', nowServing: queue.nowServing });
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
});

// Admin: Skip Token
app.patch('/api/admin/queues/:id/skip', restrictTo('admin', 'superadmin'), async (req, res) => {
  try {
    if (!ObjectId.isValid(req.params.id)) return res.status(400).json({ error: 'Invalid queue ID' });
    const queue = await Queue.findById(req.params.id);
    if (!queue || !queue.isActive) return res.status(400).json({ error: 'Queue not available' });

    const current = queue.queue.find(q => q.tokenNumber === queue.nowServing + 1 && q.status === 'waiting');
    if (!current) return res.status(400).json({ error: 'No user to skip' });

    current.status = 'skipped';
    queue.nowServing += 1;
    await queue.save();

    if (current.userId) {
      await User.updateOne(
        { _id: current.userId },
        { $set: { 'history.$[elem].status': 'skipped' } },
        { arrayFilters: [{ 'elem.queueId': queue._id, 'elem.tokenNumber': current.tokenNumber }] }
      );
    }

    res.json({ message: 'User skipped', nowServing: queue.nowServing });
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
});

// Admin: Pause/Resume Queue
app.patch('/api/admin/queues/:id/pause', restrictTo('admin', 'superadmin'), async (req, res) => {
  try {
    if (!ObjectId.isValid(req.params.id)) return res.status(400).json({ error: 'Invalid queue ID' });
    const queue = await Queue.findById(req.params.id);
    if (!queue) return res.status(404).json({ error: 'Queue not found' });

    queue.isActive = !queue.isActive;
    await queue.save();
    res.json({ message: queue.isActive ? 'Queue resumed' : 'Queue paused', isActive: queue.isActive });
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
});

// Basic Stats
app.get('/api/stats/queue/:id', restrictTo('admin', 'superadmin'), async (req, res) => {
  try {
    if (!ObjectId.isValid(req.params.id)) return res.status(400).json({ error: 'Invalid queue ID' });
    const queue = await Queue.findById(req.params.id);
    if (!queue) return res.status(404).json({ error: 'Queue not found' });

    const usersServed = queue.queue.filter(q => q.status === 'served').length;
    const avgWaitTime = queue.averageServiceTime * usersServed / (usersServed || 1);
    res.json({ usersServed, avgWaitTime, queueLength: queue.queue.length });
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
});

// Get User History
app.get('/api/user/history', passport.authenticate('google'), async (req, res) => {
  try {
    const user = await User.findById(req.user._id).populate('history.queueId');
    res.json(user.history);
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
});

// Routes
app.get('/auth/google', passport.authenticate('google', { scope: ['profile', 'email'] }));
app.get('/auth/google/callback', passport.authenticate('google', { failureRedirect: '/', failureMessage: true }), (req, res) => {
  res.redirect('http://localhost:3000/');
});

// Error Handling Middleware
app.use((err, req, res, next) => {
  console.error('Server error:', err.stack);
  res.status(500).json({ error: 'Internal server error' });
});

// Start Server
const PORT = process.env.PORT || 5000;
app.listen(PORT, () => console.log(`Server running on port ${PORT}`));