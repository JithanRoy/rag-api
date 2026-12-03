// Only lets a request through if it sends the correct `x-admin-key` header
import { createHash, timingSafeEqual } from "node:crypto";

// Hash both sides so timingSafeEqual always compares equal-length buffers
const hash = (s) => createHash("sha256").update(s).digest();

export function requireAdmin(req, res, next) {
  const adminKey = process.env.ADMIN_KEY;
  if (!adminKey) {
    return res.status(503).json({ error: "Admin is disabled: set ADMIN_KEY in .env" });
  }

  const given = req.get("x-admin-key") ?? "";
  // timingSafeEqual: comparison time doesn't reveal how many characters matched
  if (!timingSafeEqual(hash(given), hash(adminKey))) {
    return res.status(401).json({ error: "Invalid or missing admin key" });
  }
  next();
}
