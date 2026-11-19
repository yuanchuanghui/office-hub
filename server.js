// Compatibility entry for existing local launchers. Production: npm start.
process.env.OFFICEHUB_SERVE_FRONTEND ??= 'true';
require('./backend/server');
