# Code formatting

The project uses a formatter appropriate to each language:

- **TypeScript:** Prettier formats application source, test files, and root-level TypeScript configuration files.
- **Prisma schema:** the Prisma CLI formats `prisma/schema.prisma`. Do not pass `.prisma` files to Prettier unless a compatible Prisma plugin is installed and intentionally configured.

Run the formatters:

```powershell
npm run format
```

Check formatting without changing files:

```powershell
npm run format:check
```

The TypeScript formatter ignores installed dependencies, build output, generated Prisma Client files, coverage output, and test reports. Prisma schema formatting is checked separately with `prisma format --check`.

Formatting changes should be kept separate from behavioral changes when practical. When adopting formatting for previously unformatted files, review the resulting diff to confirm it contains only formatting changes.
