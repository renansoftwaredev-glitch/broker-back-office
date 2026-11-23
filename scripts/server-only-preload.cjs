// Preload for tsx scripts that import server code: "server-only" throws outside a Next.js server build, so its module is replaced by an empty one.
const path = require.resolve("server-only");
require.cache[path] = { id: path, filename: path, loaded: true, exports: {}, children: [], paths: [] };
