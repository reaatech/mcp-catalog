---
"@reaatech/mcp-catalog-shared": major
"@reaatech/mcp-catalog-api": major
"@reaatech/mcp-catalog-mcp-server": major
"@reaatech/mcp-catalog-web": major
---

Modernize all dependencies, Node.js requirements, CI, and tokenless publishing. Requires Node.js 22.18 or newer.

Bind refresh JWT IDs to database rows and rotate them atomically, revoke token families on replay, validate every health-check redirect with DNS pinning and comprehensive non-public IP blocking, and repair clean PostgreSQL migrations. Improve MCP client types, web accessibility and hook behavior, and publish verified application/shared artifacts. Closes #100.
