# ADR 0003 — Foundation quality gates

**Status** Accepted for milestone 1

Run ESLint, TypeScript checks, an HTTP integration test, and production builds on pushes and pull requests. Use Node's built-in test runner for the health endpoint. On Linux CI, smoke-test the web-to-API request and query PostgreSQL in Compose.

A handler-only test would miss routing and bootstrapping failures. A browser test framework would add installation overhead for a single link and JSON response. Add browser coverage with user journeys and database integration tests with the first migration. The health endpoint reports liveness. Add dependency readiness alongside the first dependency the API needs to serve requests.
