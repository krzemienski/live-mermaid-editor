/**
 * Example: Custom Mermaid editor server with additional routes.
 */

import { createServer, TEMPLATES } from "../src/core";

async function main(): Promise<void> {
  const server = createServer({ port: 3200, debounceMs: 300 });

  // Add custom route for batch validation
  server.app.post("/api/batch-validate", (req, res) => {
    const { diagrams } = req.body as { diagrams: string[] };
    const { DiagramValidator } = require("../src/core");
    const validator = new DiagramValidator();

    const results = diagrams.map((code: string, index: number) => ({
      index,
      ...validator.validate(code),
    }));

    res.json({ results, total: results.length, valid: results.filter((r: any) => r.valid).length });
  });

  await server.start();
  console.log("Custom Mermaid Editor at http://localhost:3200");
  console.log(`Available templates: ${Object.keys(TEMPLATES).join(", ")}`);
}

main().catch(console.error);
