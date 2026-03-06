# Live Mermaid Editor

Real-time Mermaid diagram editor with split-pane preview, WebSocket sync, and SVG/PNG export.

## Overview

A browser-based editor that renders Mermaid diagrams live as you type. Split-pane layout with code on the left and rendered preview on the right. Debounced rendering prevents crashes on invalid syntax.

## Architecture

```mermaid
graph LR
    A[CodeMirror Editor] -->|WebSocket| B[Express Server]
    B --> C[Diagram Validator]
    C -->|Valid| D[Mermaid Renderer]
    C -->|Invalid| E[Error Bar]
    D --> F[SVG Preview]
    F --> G[Export SVG/PNG]

    subgraph Templates
        H[Flowchart]
        I[Sequence]
        J[Class]
        K[State]
        L[Gantt]
        M[ER Diagram]
    end
```

## Quick Start

```bash
npm install
npm run build
npm start
# Open http://localhost:3200
```

## Features

- Split-pane editor with live preview
- 7 built-in diagram templates (flowchart, sequence, class, state, gantt, ER, pie)
- SVG and PNG export
- WebSocket real-time sync
- Debounced rendering (300ms)
- Syntax validation before render
- Dark theme (Midnight Observatory)

## API

```
GET  /                     - Editor UI
GET  /api/state            - Current diagram state
GET  /api/templates        - List template names
GET  /api/templates/:name  - Get specific template
POST /api/validate         - Validate Mermaid syntax
```

## Programmatic Usage

```typescript
import { createServer } from "./core";

const server = createServer({ port: 3200 });
await server.start();
```

## Part of the Agentic Development Series

Post #44 of "Agentic Development: 61 Lessons from 8,481 AI Coding Sessions" by Nick Krzemienski.

## License

MIT
