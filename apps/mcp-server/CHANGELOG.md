# @reaatech/mcp-catalog-mcp-server

## 2.0.0

### Major Changes

- [#146](https://github.com/reaatech/mcp-catalog/pull/146) [`eb27145`](https://github.com/reaatech/mcp-catalog/commit/eb27145c3da7290932d9473ac2f132db85df828f) Thanks [@reaatech](https://github.com/reaatech)! - Modernize all dependencies, Node.js requirements, CI, and tokenless publishing. Requires Node.js 22.18 or newer.

  Bind refresh JWT IDs to database rows and rotate them atomically, revoke token families on replay, validate every health-check redirect with DNS pinning and comprehensive non-public IP blocking, and repair clean PostgreSQL migrations. Improve MCP client types, web accessibility and hook behavior, and publish verified application/shared artifacts. Closes [#100](https://github.com/reaatech/mcp-catalog/issues/100).

### Patch Changes

- Updated dependencies [[`eb27145`](https://github.com/reaatech/mcp-catalog/commit/eb27145c3da7290932d9473ac2f132db85df828f)]:
  - @reaatech/mcp-catalog-shared@2.0.0
