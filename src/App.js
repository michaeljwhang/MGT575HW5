import { useState } from 'react';
import Auth from './components/Auth';
import Chat from './components/Chat';
import './App.css';

function App() {
  const [user, setUser] = useState(() => {
    const raw = localStorage.getItem('chatapp_user');
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && parsed.username) return parsed;
      // Fallback for legacy string values
      return { username: String(raw), firstName: '', lastName: '', email: '' };
    } catch {
      return { username: String(raw), firstName: '', lastName: '', email: '' };
    }
  });

  const handleLogin = (userObj) => {
    const payload = {
      username: userObj.username,
      firstName: userObj.firstName || '',
      lastName: userObj.lastName || '',
      email: userObj.email || '',
    };
    localStorage.setItem('chatapp_user', JSON.stringify(payload));
    setUser(payload);
  };

  const handleLogout = () => {
    localStorage.removeItem('chatapp_user');
    setUser(null);
  };

  if (user) {
    return <Chat username={user.username} profile={user} onLogout={handleLogout} />;
  }
  return <Auth onLogin={handleLogin} />;
}

export default App;
