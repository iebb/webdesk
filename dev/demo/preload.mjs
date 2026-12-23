// Loaded into the demo gateway (node --import): *.example.com leads to the stand-in host on this computer.
import net from 'node:net';
const connect = net.Socket.prototype.connect, port = Number(process.env.DEMO_PORT);
net.Socket.prototype.connect = function (...args) {
  const o = Array.isArray(args[0]) ? args[0][0] : args[0];
  if (o && /\.example\.com$/.test(o.host || '')) { o.host = '127.0.0.1'; o.port = port; }
  return connect.apply(this, args);
};
