# LoopSpring Backend (`loopspring-backend`)

Standalone REST API server for the **LoopSpring Enterprise Management System**, built with **Bun.js**, **Elysia.js**, **TypeScript**, **PostgreSQL** (**Drizzle ORM**), and **Dragonfly**.

---

## Prerequisites (No Docker Required)

1. **Bun.js** (`>= 1.2`)
2. **Local PostgreSQL** (`17+` recommended) running on `127.0.0.1:5432`
3. **Local Dragonfly** (Redis-compatible cache) running on `127.0.0.1:6379`

---

## 1. Local PostgreSQL Setup

Ensure database `pg_management` and user `pg_admin` exist in your local PostgreSQL instance:

```sql
CREATE USER pg_admin WITH PASSWORD 'pg_password';
CREATE DATABASE pg_management OWNER pg_admin;
GRANT ALL PRIVILEGES ON DATABASE pg_management TO pg_admin;
```

## 2. Local Dragonfly Installation & Startup (Without Docker)

### Option A: Windows via WSL2 (Ubuntu)
1. Open WSL (`wsl`).
2. Download and run the official Dragonfly Linux binary:
   ```bash
   curl -L https://github.com/dragonflydb/dragonfly/releases/latest/download/dragonfly-x86_64.tar.gz -o dragonfly.tar.gz
   tar -xzf dragonfly.tar.gz
   sudo mv dragonfly-x86_64 /usr/local/bin/dragonfly
   dragonfly --alsologtostderr --bind 127.0.0.1 --port 6379
   ```
### Option B: Linux
Use the same binary commands above or install via your distribution package manager, then start with `dragonfly --bind 127.0.0.1 --port 6379`.

---

## 3. Environment Configuration

Copy `.env.example` to `.env` and set your real local credentials:

```bash
cp .env.example .env
```

```env
PORT=3000
NODE_ENV=development
DATABASE_URL=postgresql://pg_admin:pg_password@127.0.0.1:5432/pg_management
DRAGONFLY_URL=redis://127.0.0.1:6379
JWT_ACCESS_SECRET=change-me-to-a-long-random-access-secret-min-32-chars
JWT_REFRESH_SECRET=change-me-to-a-long-random-refresh-secret-min-32-chars
JWT_ACCESS_EXPIRES_IN=15m
JWT_REFRESH_EXPIRES_IN=7d
CORS_ORIGIN=http://localhost:5173,tauri://localhost,http://tauri.localhost
```

---

## 4. Install, Migrate, Seed & Run

```bash
# Install dependencies
bun install

# Generate Drizzle migrations (if schema changed)
bun run db:generate

# Apply Drizzle migrations to PostgreSQL
bun run db:migrate

# Development/test only: seed role test accounts & initial data (blocked in production)
bun run db:seed

# Start development server (with hot reload)
bun run dev

# Start production server
bun run start
```

- API Base URL: `http://127.0.0.1:3000/api`
- Health check: `http://127.0.0.1:3000/api/health`
- Swagger / OpenAPI Docs: `http://127.0.0.1:3000/docs`

---

## 5. Seed Test Credentials

> **Development/test only.** These credentials are public defaults. Never seed or use them in production. `bun run db:seed` now refuses to run when `NODE_ENV=production`.

| Role | Email | Password |
|---|---|---|
| `ADMIN` | `admin@loopspring.in` | `Admin@1234` |
| `SALES_MANAGER` | `sales.manager@loopspring.in` | `Manager@1234` |
| `SALES_EXECUTIVE` | `sales.exec@loopspring.in` | `Exec@1234` |
| `DEVELOPER` | `developer@loopspring.in` | `Dev@1234` |

---

## 6. Testing & Typecheck

```bash
bun run typecheck
bun test
```
