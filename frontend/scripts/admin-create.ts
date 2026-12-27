/*
 * Create or update a separate admin account (no seed data, no default password).
 * Usage: ADMIN_PASSWORD='minimal-12-karakter' npm run admin:create -- <username> [super_admin|analyst]
 */
import { createAdminUser } from "../src/lib/server/admin/auth";

const username = String(process.argv[2] ?? "").trim().toLowerCase();
const role = process.argv[3] === "analyst" ? "analyst" : "super_admin";
const password = process.env.ADMIN_PASSWORD ?? "";
if (!username || !password) {
  console.error("Pakai: ADMIN_PASSWORD='...' npm run admin:create -- <username> [super_admin|analyst]");
  process.exit(1);
}
try {
  await createAdminUser(username, password, role, process.env.ADMIN_DISPLAY_NAME ?? "");
  console.log(`Admin ${username} (${role}) siap dipakai di /admin/login`);
} catch (error) {
  console.error(error instanceof Error ? error.message : "gagal membuat admin");
  process.exit(1);
}
