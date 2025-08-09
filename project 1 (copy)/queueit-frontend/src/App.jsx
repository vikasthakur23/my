import React, { useState, useEffect } from 'react';
import axios from 'axios';
import { BrowserRouter as Router, Route, Routes, Link, useParams } from 'react-router-dom';
import './App.css';

const HomePage = () => {
  const [queues, setQueues] = useState([]);
  const [error, setError] = useState('');
  const [darkMode, setDarkMode] = useState(false);

  useEffect(() => {
    axios.get('http://localhost:5000/api/queues')
      .then(res => setQueues(res.data))
      .catch(err => setError('Failed to fetch queues'));

    const savedMode = localStorage.getItem('darkMode') === 'true';
    setDarkMode(savedMode);
    document.body.className = savedMode ? 'dark' : 'light';
  }, []);

  const toggleDarkMode = () => {
    const newMode = !darkMode;
    setDarkMode(newMode);
    localStorage.setItem('darkMode', newMode);
    document.body.className = newMode ? 'dark' : 'light';
  };

  return (
    <div className="p-4">
      <div className="flex justify-between items-center">
        <h1 className="text-3xl">QueueIt - Virtual Queue System</h1>
        <button onClick={toggleDarkMode} className="bg-gray-500 text-white p-2 rounded">
          {darkMode ? 'Light Mode' : 'Dark Mode'}
        </button>
      </div>
      <a href="http://localhost:5000/auth/google" className="bg-blue-500 text-white p-2 rounded mt-2 inline-block">Login with Google</a>
      {error && <p className="text-red-500">{error}</p>}
      <h2 className="text-2xl mt-4">Available Queues</h2>
      <ul>
        {queues.map(queue => (
          <li key={queue._id} className="my-2">
            <Link to={`/queue/${queue._id}`} className="text-blue-500">
              {queue.name} at {queue.venueId?.name} (Active: {queue.isActive ? 'Yes' : 'No'})
            </Link>
            <QRCode queueId={queue._id} />
          </li>
        ))}
      </ul>
    </div>
  );
};

const QRCode = ({ queueId }) => {
  const [qrCode, setQrCode] = useState('');

  useEffect(() => {
    axios.get(`http://localhost:5000/api/queues/${queueId}/qr`)
      .then(res => setQrCode(res.data.qrCode))
      .catch(err => console.error('Failed to fetch QR code'));
  }, [queueId]);

  return qrCode ? <img src={qrCode} alt="QR Code" className="w-24 h-24 mt-2" /> : null;
};

const QueueJoinPage = () => {
  const { id: queueId } = useParams();
  const [queueStatus, setQueueStatus] = useState(null);
  const [error, setError] = useState('');
  const [guestId, setGuestId] = useState(localStorage.getItem('guestId'));

  const joinQueue = async () => {
    try {
      const res = await axios.post(`http://localhost:5000/api/queues/${queueId}/join`, {}, { withCredentials: true });
      setQueueStatus(res.data);
      setError('');
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to join queue');
    }
  };

  const guestJoinQueue = async () => {
    try {
      const res = await axios.post(`http://localhost:5000/api/queues/${queueId}/guest-join`);
      setQueueStatus(res.data);
      setGuestId(res.data.guestId);
      localStorage.setItem('guestId', res.data.guestId);
      setError('');
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to join queue');
    }
  };

  const leaveQueue = async () => {
    try {
      await axios.delete(`http://localhost:5000/api/queues/${queueId}/leave`, {
        params: guestId ? { guestId } : {},
        withCredentials: true
      });
      setQueueStatus(null);
      setGuestId(null);
      localStorage.removeItem('guestId');
      setError('');
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to leave queue');
    }
  };

  const markLate = async () => {
    try {
      const res = await axios.patch(`http://localhost:5000/api/queues/${queueId}/late`, { guestId }, { withCredentials: true });
      setQueueStatus(res.data);
      setError('');
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to mark late');
    }
  };

  useEffect(() => {
    if (queueStatus) {
      const interval = setInterval(async () => {
        try {
          const res = await axios.get(`http://localhost:5000/api/queues/${queueId}/status`, {
            params: guestId ? { guestId } : {},
            withCredentials: true
          });
          setQueueStatus(res.data);
          if (res.data.position <= 3 && !res.data.notified) {
            alert('Your turn is near!');
            // Simulate notification update
            setQueueStatus(prev => ({ ...prev, notified: true }));
          }
          setError('');
        } catch (err) {
          setError(err.response?.data?.error || 'Failed to fetch queue status');
        }
      }, 5000);
      return () => clearInterval(interval);
    }
  }, [queueStatus, queueId, guestId]);

  return (
    <div className="p-4">
      <h2 className="text-2xl">Queue Status</h2>
      {error && <p className="text-red-500">{error}</p>}
      {!queueStatus ? (
        <div>
          <button onClick={joinQueue} className="bg-blue-500 text-white p-2 rounded mr-2">Join Queue (Login)</button>
          <button onClick={guestJoinQueue} className="bg-green-500 text-white p-2 rounded">Join as Guest</button>
        </div>
      ) : (
        <div>
          <p>Token Number: {queueStatus.tokenNumber}</p>
          <p>Position: {queueStatus.position}</p>
          <p>ETA: {Math.round(queueStatus.eta / 60)} minutes</p>
          <p>Now Serving: {queueStatus.nowServing}</p>
          <button onClick={leaveQueue} className="bg-red-500 text-white p-2 rounded mt-2 mr-2">Leave Queue</button>
          <button onClick={markLate} className="bg-yellow-500 text-white p-2 rounded mt-2">I'm Late</button>
        </div>
      )}
      <Link to="/history" className="text-blue-500 mt-4 inline-block">View Queue History</Link>
    </div>
  );
};

const HistoryPage = () => {
  const [history, setHistory] = useState([]);
  const [error, setError] = useState('');

  useEffect(() => {
    axios.get('http://localhost:5000/api/user/history', { withCredentials: true })
      .then(res => setHistory(res.data))
      .catch(err => setError('Failed to fetch history'));
  }, []);

  return (
    <div className="p-4">
      <h2 className="text-2xl">Queue History</h2>
      {error && <p className="text-red-500">{error}</p>}
      <ul>
        {history.map((entry, index) => (
          <li key={index} className="my-2">
            Queue: {entry.queueId?.name} | Token: {entry.tokenNumber} | Status: {entry.status} | Joined: {new Date(entry.joinedAt).toLocaleString()}
            {entry.servedAt && ` | Served: ${new Date(entry.servedAt).toLocaleString()}`}
          </li>
        ))}
      </ul>
    </div>
  );
};

const AdminDashboard = () => {
  const [queues, setQueues] = useState([]);
  const [error, setError] = useState('');

  useEffect(() => {
    axios.get('http://localhost:5000/api/queues', { withCredentials: true })
      .then(res => setQueues(res.data))
      .catch(err => setError(err.response?.data?.error || 'Failed to fetch queues'));
  }, []);

  const handleServe = async (queueId) => {
    try {
      await axios.patch(`http://localhost:5000/api/admin/queues/${queueId}/serve`, {}, { withCredentials: true });
      const res = await axios.get('http://localhost:5000/api/queues');
      setQueues(res.data);
      setError('');
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to serve user');
    }
  };

  const handleSkip = async (queueId) => {
    try {
      await axios.patch(`http://localhost:5000/api/admin/queues/${queueId}/skip`, {}, { withCredentials: true });
      const res = await axios.get('http://localhost:5000/api/queues');
      setQueues(res.data);
      setError('');
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to skip user');
    }
  };

  const handlePause = async (queueId) => {
    try {
      await axios.patch(`http://localhost:5000/api/admin/queues/${queueId}/pause`, {}, { withCredentials: true });
      const res = await axios.get('http://localhost:5000/api/queues');
      setQueues(res.data);
      setError('');
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to pause/resume queue');
    }
  };

  const fetchStats = async (queueId) => {
    try {
      const res = await axios.get(`http://localhost:5000/api/stats/queue/${queueId}`, { withCredentials: true });
      alert(`Users Served: ${res.data.usersServed}, Avg Wait Time: ${Math.round(res.data.avgWaitTime / 60)} minutes, Queue Length: ${res.data.queueLength}`);
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to fetch stats');
    }
  };

  return (
    <div className="p-4">
      <h2 className="text-2xl">Admin Dashboard</h2>
      {error && <p className="text-red-500">{error}</p>}
      {queues.map(queue => (
        <div key={queue._id} className="border p-4 my-2">
          <h3>{queue.name} (Active: {queue.isActive ? 'Yes' : 'No'})</h3>
          <p>Now Serving: {queue.nowServing}</p>
          <p>Queue Length: {queue.queue.length}</p>
          <button onClick={() => handleServe(queue._id)} className="bg-green-500 text-white p-2 rounded mr-2">Serve</button>
          <button onClick={() => handleSkip(queue._id)} className="bg-yellow-500 text-white p-2 rounded mr-2">Skip</button>
          <button onClick={() => handlePause(queue._id)} className="bg-blue-500 text-white p-2 rounded mr-2">
            {queue.isActive ? 'Pause' : 'Resume'}
          </button>
          <button onClick={() => fetchStats(queue._id)} className="bg-purple-500 text-white p-2 rounded">View Stats</button>
        </div>
      ))}
    </div>
  );
};

const App = () => {
  return (
    <Router>
      <Routes>
        <Route path="/" element={<HomePage />} />
        <Route path="/queue/:id" element={<QueueJoinPage />} />
        <Route path="/dashboard" element={<AdminDashboard />} />
        <Route path="/history" element={<HistoryPage />} />
      </Routes>
    </Router>
  );
};

export default App;