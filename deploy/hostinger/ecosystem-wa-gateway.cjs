// PM2 process config — WebotApp WhatsGateway on the Hostinger VPS.
//
// Install location: /var/www/whats-gateway (the unzipped WebotApp source,
//   its own .env with PORT=3001 + its own wagateway Neon database).
// Usage:
//   cd /var/www/whats-gateway && npm install && npm run build
//   cp <this file> /var/www/whats-gateway/ecosystem.config.cjs
//   cd /var/www/whats-gateway && pm2 start ecosystem.config.cjs && pm2 save
//
// The main DMK Mart app (pm2 "dmk-mart", port 3000) is untouched.

module.exports = {
  apps: [
    {
      name: "wa-gateway",
      // WhatsGateway boots through its own custom server (Next + socket.io + Baileys sessions).
      script: "npm",
      args: "start",
      cwd: "/var/www/whats-gateway",
      instances: 1,
      exec_mode: "fork",
      autorestart: true,
      max_memory_restart: "700M",
      env: {
        NODE_ENV: "production",
        PORT: "3001",
        HOSTNAME: "127.0.0.1",
        TZ: "Asia/Kolkata",
      },
      out_file: "/var/log/wa-gateway.out.log",
      error_file: "/var/log/wa-gateway.err.log",
      time: true,
    },
  ],
};
