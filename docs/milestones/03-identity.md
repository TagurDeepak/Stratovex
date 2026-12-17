# Milestone 3 — Identity and workspaces

Start PostgreSQL using the root README. Copy apps/api/.env.example to apps/api/.env and match DATABASE_URL to the database. Generate a unique BETTER_AUTH_SECRET using the following PowerShell command from the root after copying the template.

```powershell
node -e "const fs=require('node:fs'),p='apps/api/.env';fs.writeFileSync(p,fs.readFileSync(p,'utf8').replace(/^BETTER_AUTH_SECRET=$/m,'BETTER_AUTH_SECRET='+require('node:crypto').randomBytes(48).toString('hex')))"
npm run migrate -w @stratovex/api
```

Start both apps as described in the README. Use http://127.0.0.1:3000/#Workspace. Register, open the verification URL from the newest matching JSON file in apps/api/.mailbox, and sign in. Use the same mailbox for password resets and invitations. Create a team, invite another verified email, and open its invitation URL in that user's browser profile. Accept the invitation and switch teams using the selector. Settings lists sessions and offers authenticator enrollment.

Optional Google sign-in requires GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in the API environment, NEXT_PUBLIC_GOOGLE_LOGIN=true in apps/web/.env and a registered redirect to the web origin at /api/auth/callback/google. Restart both apps after configuration.

For integration tests set TEST_DATABASE_URL to a disposable PostgreSQL database and run npm test. The test applies migrations and creates fixture accounts. CI runs it against Compose. The development mailbox is a local delivery adapter. Anyone with file access can read its links.

## Learning notes

Compare the sign-in cookie with the workspace selector. A valid identity proves who made the request. Every tenant read and mutation still needs a current membership check. See [the identity decision](../adr/0004-identity.md) for transaction and session behavior.

Policies, quotas, API keys, private research resources and active streams belong to later increments. Google requires external credentials. Production mail delivery and multi-instance rate limiting remain open.
