import bcrypt from "bcryptjs";
import jwt, { SignOptions } from "jsonwebtoken";
import { NextFunction, Request, Response } from "express";
import { config } from "./config";
import { collections } from "./db";
import type { AuthUser } from "./types";

export const DEFAULT_ADMIN = {
  nickname: "admin",
  password: "gulmirze123",
  role: "admin",
};

export function hashPassword(plain: string): string {
  return bcrypt.hashSync(plain, 10);
}

export function verifyPassword(plain: string, hashed: string): boolean {
  try {
    return bcrypt.compareSync(plain, hashed);
  } catch {
    return false;
  }
}

export function createAccessToken(payload: { sub: string; role: string }): string {
  // jwtExpiresIn is like "24" from JWT_EXPIRE_HOURS — append "h" so JWT reads it as hours not seconds
  const expiresIn = /^\d+$/.test(config.jwtExpiresIn)
    ? `${config.jwtExpiresIn}h`
    : config.jwtExpiresIn;
  return jwt.sign(payload, config.jwtSecret, { expiresIn } as SignOptions);
}

export function decodeToken(token: string): { sub?: string; role?: string } | null {
  try {
    return jwt.verify(token, config.jwtSecret) as { sub?: string; role?: string };
  } catch {
    return null;
  }
}

/** Port of the Python lifespan hook: guarantees the admin account exists. */
export async function ensureDefaultAdmin(): Promise<void> {
  const existing = await collections.users.findOne({ nickname: DEFAULT_ADMIN.nickname });
  if (existing) return;
  await collections.users.insertOne({
    nickname: DEFAULT_ADMIN.nickname,
    password: hashPassword(DEFAULT_ADMIN.password),
    role: DEFAULT_ADMIN.role,
    created_at: new Date().toISOString(),
  });
  console.log(`Default admin user created: ${DEFAULT_ADMIN.nickname} / ${DEFAULT_ADMIN.password}`);
}

export interface AuthedRequest extends Request {
  user?: AuthUser;
}

function readBearer(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.toLowerCase().startsWith("bearer ")) return null;
  return header.slice(7).trim() || null;
}

export async function getCurrentUser(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const token = readBearer(req);
  if (!token) {
    res.status(401).json({ detail: "Not authenticated" });
    return;
  }
  const payload = decodeToken(token);
  if (!payload) {
    res.status(401).json({ detail: "Invalid or expired token" });
    return;
  }
  const user = await collections.users.findOne({ nickname: payload.sub });
  if (!user) {
    res.status(401).json({ detail: "User not found" });
    return;
  }
  (req as AuthedRequest).user = {
    id: String(user._id),
    nickname: user.nickname,
    role: user.role,
    created_at: String(user.created_at ?? ""),
  };
  next();
}

export function requireAdmin(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  const user = (req as AuthedRequest).user;
  if (!user || user.role !== "admin") {
    res.status(403).json({ detail: "Admin access required" });
    return;
  }
  next();
}
