// PM2 process config — DMK Mart on the Hostinger VPS.
// Usage (in the project root after a successful `npm run build`):
//   pm2 start ecosystem.config.cjs && pm2 save && pm2 startup
module.exports = {
  apps: [
    {
      name: "dmk-mart",
      // `output: "standalone"` — the build produces a self-contained server.
      script: ".next/standalone/server.js",
      cwd: __dirname,
      instances: 1,
      exec_mode: "fork",
      autorestart: true,
      max_memory_restart: "700M",
      env: {
        NODE_ENV: "production",
        PORT: 3000,
        HOSTNAME: "127.0.0.1",
      },
      out_file: "/var/log/dmk-mart.out.log",
      error_file: "/var/log/dmk-mart.err.log",
      time: true,
    },
  ],
};
