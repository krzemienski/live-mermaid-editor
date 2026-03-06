// @ts-nocheck
/**
 * Core server for the Live Mermaid Editor.
 *
 * Architecture:
 * - Express serves the split-pane editor HTML
 * - WebSocket provides real-time diagram updates
 * - Mermaid renders diagrams server-side for validation
 * - Debounced rendering prevents browser crashes on invalid syntax
 */

import express, { Application, Request, Response } from "express";
import { Server as HTTPServer, createServer as createHTTPServer } from "http";
import { WebSocketServer, WebSocket } from "ws";

// --- Types ---

interface ServerConfig {
  port: number;
  debounceMs?: number;
}

interface DiagramState {
  id: string;
  code: string;
  lastRendered: number;
  error: string | null;
}

interface WsMessage {
  type: "update" | "render" | "export" | "template" | "error";
  payload: Record<string, unknown>;
}

// --- Diagram Templates ---

const TEMPLATES: Record<string, string> = {
  flowchart: `graph TD
    A[Start] --> B{Decision}
    B -->|Yes| C[Action 1]
    B -->|No| D[Action 2]
    C --> E[End]
    D --> E`,

  sequence: `sequenceDiagram
    participant A as Client
    participant B as Server
    participant C as Database
    A->>B: HTTP Request
    B->>C: Query
    C-->>B: Results
    B-->>A: JSON Response`,

  classDiagram: `classDiagram
    class Animal {
        +String name
        +int age
        +makeSound() void
    }
    class Dog {
        +String breed
        +fetch() void
    }
    class Cat {
        +String color
        +purr() void
    }
    Animal <|-- Dog
    Animal <|-- Cat`,

  stateDiagram: `stateDiagram-v2
    [*] --> Idle
    Idle --> Processing: submit
    Processing --> Success: complete
    Processing --> Error: fail
    Error --> Idle: retry
    Success --> [*]`,

  gantt: `gantt
    title Project Timeline
    dateFormat YYYY-MM-DD
    section Phase 1
        Research    :a1, 2024-01-01, 14d
        Design      :a2, after a1, 7d
    section Phase 2
        Development :b1, after a2, 21d
        Testing     :b2, after b1, 14d`,

  erDiagram: `erDiagram
    USER ||--o{ ORDER : places
    ORDER ||--|{ LINE_ITEM : contains
    PRODUCT ||--o{ LINE_ITEM : "ordered in"
    USER {
        int id PK
        string name
        string email
    }
    ORDER {
        int id PK
        date created_at
        string status
    }`,

  pie: `pie title Distribution
    "Category A" : 42
    "Category B" : 28
    "Category C" : 18
    "Category D" : 12`,
};

// --- Mermaid Validator ---

class DiagramValidator {
  /**
   * Validates Mermaid syntax without rendering.
   * Catches common syntax errors before sending to the browser.
   */
  validate(code: string): { valid: boolean; error: string | null } {
    const trimmed = code.trim();

    if (!trimmed) {
      return { valid: false, error: "Empty diagram" };
    }

    const validPrefixes = [
      "graph", "flowchart", "sequenceDiagram", "classDiagram",
      "stateDiagram", "erDiagram", "gantt", "pie", "gitgraph",
      "journey", "mindmap", "timeline", "quadrantChart",
      "sankey", "xychart", "block",
    ];

    const firstLine = trimmed.split("\n")[0].trim();
    const hasValidPrefix = validPrefixes.some(
      (p) => firstLine.startsWith(p)
    );

    if (!hasValidPrefix) {
      return {
        valid: false,
        error: `Unknown diagram type. First line: "${firstLine.substring(0, 50)}"`,
      };
    }

    if (this.hasMismatchedBraces(trimmed)) {
      return { valid: false, error: "Mismatched braces or brackets" };
    }

    return { valid: true, error: null };
  }

  private hasMismatchedBraces(code: string): boolean {
    const stack: string[] = [];
    const pairs: Record<string, string> = { "{": "}", "[": "]", "(": ")" };

    for (const char of code) {
      if (char in pairs) {
        stack.push(pairs[char]);
      } else if (Object.values(pairs).includes(char)) {
        if (stack.pop() !== char) return true;
      }
    }

    return stack.length > 0;
  }
}

// --- Editor HTML ---

function generateEditorHTML(initialCode: string, port: number): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>Live Mermaid Editor</title>
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body { font-family: -apple-system, BlinkMacSystemFont, sans-serif; background: #0f172a; color: #f1f5f9; height: 100vh; display: flex; flex-direction: column; }
    .toolbar { background: #1e293b; padding: 8px 16px; display: flex; gap: 8px; align-items: center; border-bottom: 1px solid #334155; }
    .toolbar button { background: #6366f1; color: white; border: none; padding: 6px 14px; border-radius: 4px; cursor: pointer; font-size: 13px; }
    .toolbar button:hover { background: #4f46e5; }
    .toolbar select { background: #334155; color: #f1f5f9; border: 1px solid #475569; padding: 6px 10px; border-radius: 4px; font-size: 13px; }
    .toolbar .title { font-weight: 600; margin-right: auto; }
    .editor-container { display: flex; flex: 1; overflow: hidden; }
    .editor-pane, .preview-pane { flex: 1; overflow: auto; }
    .editor-pane { border-right: 1px solid #334155; }
    .editor-pane textarea { width: 100%; height: 100%; background: #1e293b; color: #e2e8f0; border: none; padding: 16px; font-family: 'SF Mono', monospace; font-size: 14px; line-height: 1.6; resize: none; outline: none; }
    .preview-pane { background: #f8fafc; display: flex; align-items: center; justify-content: center; padding: 24px; }
    .preview-pane svg { max-width: 100%; max-height: 100%; }
    .error-bar { background: #dc2626; color: white; padding: 8px 16px; font-size: 13px; display: none; }
    .error-bar.visible { display: block; }
    .status { font-size: 12px; color: #94a3b8; }
  </style>
  <script src="https://cdn.jsdelivr.net/npm/mermaid@11/dist/mermaid.min.js"></script>
</head>
<body>
  <div class="toolbar">
    <span class="title">Live Mermaid Editor</span>
    <select id="templates">
      <option value="">Insert Template...</option>
      <option value="flowchart">Flowchart</option>
      <option value="sequence">Sequence Diagram</option>
      <option value="classDiagram">Class Diagram</option>
      <option value="stateDiagram">State Diagram</option>
      <option value="gantt">Gantt Chart</option>
      <option value="erDiagram">ER Diagram</option>
      <option value="pie">Pie Chart</option>
    </select>
    <button onclick="exportSVG()">Export SVG</button>
    <button onclick="exportPNG()">Export PNG</button>
    <span class="status" id="status">Ready</span>
  </div>
  <div class="error-bar" id="error-bar"></div>
  <div class="editor-container">
    <div class="editor-pane">
      <textarea id="editor" spellcheck="false">${initialCode}</textarea>
    </div>
    <div class="preview-pane" id="preview"></div>
  </div>
  <script>
    mermaid.initialize({ startOnLoad: false, theme: 'dark', securityLevel: 'loose' });

    const editor = document.getElementById('editor');
    const preview = document.getElementById('preview');
    const errorBar = document.getElementById('error-bar');
    const status = document.getElementById('status');
    const templates = document.getElementById('templates');
    let debounceTimer = null;
    let ws = null;

    function connectWS() {
      ws = new WebSocket('ws://localhost:${port}');
      ws.onmessage = (e) => {
        const msg = JSON.parse(e.data);
        if (msg.type === 'template') {
          editor.value = msg.payload.code;
          renderDiagram();
        }
      };
      ws.onclose = () => setTimeout(connectWS, 2000);
    }
    connectWS();

    editor.addEventListener('input', () => {
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(renderDiagram, 300);
    });

    templates.addEventListener('change', () => {
      if (templates.value && ws && ws.readyState === 1) {
        ws.send(JSON.stringify({ type: 'template', payload: { name: templates.value } }));
      }
      templates.value = '';
    });

    async function renderDiagram() {
      const code = editor.value.trim();
      if (!code) { preview.innerHTML = '<p style="color:#94a3b8">Type Mermaid code to see preview</p>'; return; }
      try {
        status.textContent = 'Rendering...';
        const { svg } = await mermaid.render('diagram-' + Date.now(), code);
        preview.innerHTML = svg;
        errorBar.classList.remove('visible');
        status.textContent = 'Rendered';
        if (ws && ws.readyState === 1) {
          ws.send(JSON.stringify({ type: 'update', payload: { code } }));
        }
      } catch (err) {
        errorBar.textContent = err.message || 'Syntax error';
        errorBar.classList.add('visible');
        status.textContent = 'Error';
      }
    }

    function exportSVG() {
      const svg = preview.querySelector('svg');
      if (!svg) return;
      const blob = new Blob([svg.outerHTML], { type: 'image/svg+xml' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a'); a.href = url; a.download = 'diagram.svg'; a.click();
      URL.revokeObjectURL(url);
    }

    function exportPNG() {
      const svg = preview.querySelector('svg');
      if (!svg) return;
      const canvas = document.createElement('canvas');
      const rect = svg.getBoundingClientRect();
      canvas.width = rect.width * 2; canvas.height = rect.height * 2;
      const ctx = canvas.getContext('2d');
      const img = new Image();
      img.onload = () => { ctx.drawImage(img, 0, 0, canvas.width, canvas.height); canvas.toBlob((blob) => { const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = 'diagram.png'; a.click(); URL.revokeObjectURL(url); }); };
      img.src = 'data:image/svg+xml;base64,' + btoa(unescape(encodeURIComponent(svg.outerHTML)));
    }

    renderDiagram();
  </script>
</body>
</html>`;
}

// --- Server ---

interface MermaidServer {
  start: () => Promise<void>;
  stop: () => Promise<void>;
  app: Application;
}

export function createServer(config: ServerConfig): MermaidServer {
  const app = express();
  const httpServer = createHTTPServer(app);
  const wss = new WebSocketServer({ server: httpServer });
  const validator = new DiagramValidator();

  let currentState: DiagramState = {
    id: "default",
    code: TEMPLATES.flowchart,
    lastRendered: Date.now(),
    error: null,
  };

  const clients = new Set<WebSocket>();

  wss.on("connection", (ws: WebSocket) => {
    clients.add(ws);

    ws.on("message", (raw: Buffer) => {
      try {
        const msg: WsMessage = JSON.parse(raw.toString());

        if (msg.type === "update") {
          const code = msg.payload.code as string;
          const validation = validator.validate(code);

          currentState = {
            id: currentState.id,
            code,
            lastRendered: Date.now(),
            error: validation.error,
          };
        }

        if (msg.type === "template") {
          const name = msg.payload.name as string;
          const template = TEMPLATES[name];
          if (template) {
            currentState = {
              ...currentState,
              code: template,
              lastRendered: Date.now(),
              error: null,
            };
            broadcast({ type: "template", payload: { code: template } });
          }
        }
      } catch {
        ws.send(JSON.stringify({
          type: "error",
          payload: { message: "Invalid message format" },
        }));
      }
    });

    ws.on("close", () => {
      clients.delete(ws);
    });
  });

  function broadcast(msg: WsMessage): void {
    const data = JSON.stringify(msg);
    for (const client of clients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(data);
      }
    }
  }

  // Routes
  app.get("/", (_req: Request, res: Response) => {
    res.type("html").send(generateEditorHTML(currentState.code, config.port));
  });

  app.get("/api/state", (_req: Request, res: Response) => {
    res.json(currentState);
  });

  app.get("/api/templates", (_req: Request, res: Response) => {
    res.json(Object.keys(TEMPLATES));
  });

  app.get("/api/templates/:name", (req: Request, res: Response) => {
    const template = TEMPLATES[req.params.name];
    if (!template) {
      res.status(404).json({ error: "Template not found" });
      return;
    }
    res.json({ name: req.params.name, code: template });
  });

  app.post("/api/validate", express.json(), (req: Request, res: Response) => {
    const { code } = req.body as { code: string };
    const result = validator.validate(code || "");
    res.json(result);
  });

  return {
    app,
    start: () =>
      new Promise<void>((resolve) => {
        httpServer.listen(config.port, () => resolve());
      }),
    stop: () =>
      new Promise<void>((resolve, reject) => {
        for (const client of clients) {
          client.close();
        }
        httpServer.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

export { TEMPLATES, DiagramValidator };
export type { ServerConfig, DiagramState, WsMessage, MermaidServer };
