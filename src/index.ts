/**
 * Live Mermaid Editor - Entry point
 *
 * Starts an Express server with WebSocket support for real-time
 * Mermaid diagram editing and preview.
 */

import { createServer } from "./core";

const port = parseInt(process.env.PORT || "3200", 10);

const server = createServer({ port });

server.start().then(() => {
  console.log(`Live Mermaid Editor running at http://localhost:${port}`);
  console.log("Open in your browser to start editing diagrams.");
});
