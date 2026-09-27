import { Router, type Request, type Response } from "express";
import {
  createAccessToken,
  decodeToken,
  getCurrentUser,
  requireAdmin,
  verifyPassword,
  DEFAULT_ADMIN,
} from "../auth";
import { config } from "../config";
import { collections, toObjectId } from "../db";

export const authRouter = Router();

authRouter.get("/me", getCurrentUser, (req: Request, res: Response) => {
  res.json({ user: (req as any).user });
});

authRouter.post("/login", async (req: Request, res: Response) => {
  const nickname = String(req.body?.nickname ?? "");
  const password = String(req.body?.password ?? "");
  const user = await collections.users.findOne({ nickname });
  if (!user || !verifyPassword(password, user.password)) {
    res.status(401).json({ detail: "Yanlış istifadəçi adı və ya şifrə" });
    return;
  }
  res.json({
    access_token: createAccessToken({ sub: user.nickname, role: user.role }),
    token_type: "bearer",
    user: {
      id: String(user._id),
      nickname: user.nickname,
      role: user.role,
      created_at: String(user.created_at ?? ""),
    },
  });
});

authRouter.post("/register", getCurrentUser, requireAdmin, async (req: Request, res: Response) => {
  const nickname = String(req.body?.nickname ?? "").trim();
  const password = String(req.body?.password ?? "").trim();
  const role = String(req.body?.role ?? "user");
  if (!nickname || !password) {
    res.status(400).json({ detail: "Nickname və şifrə tələb olunur" });
    return;
  }
  if (password.length < 4) {
    res.status(400).json({ detail: "Şifrə ən az 4 simvol olmalıdır" });
    return;
  }
  if (await collections.users.findOne({ nickname })) {
    res.status(400).json({ detail: "Bu istifadəçi artıq mövcuddur" });
    return;
  }
  const { hashPassword } = await import("../auth");
  await collections.users.insertOne({
    nickname,
    password: hashPassword(password),
    role,
    created_at: new Date().toISOString(),
  } as any);
  res.json({ status: "success", message: "İstifadəçi yaradıldı" });
});

/** The frontend expects a bare array, not { users: [...] }. */
authRouter.get("/users", getCurrentUser, requireAdmin, async (_req: Request, res: Response) => {
  const users = await collections.users.find({}, { projection: { password: 0 } }).toArray();
  res.json(users.map((u) => ({ ...u, _id: String(u._id) })));
});

authRouter.delete("/users/:id", getCurrentUser, requireAdmin, async (req: Request, res: Response) => {
  const oid = toObjectId(req.params.id);
  if (!oid) {
    res.status(404).json({ detail: "İstifadəçi tapılmadı" });
    return;
  }
  const user = await collections.users.findOne({ _id: oid });
  if (!user) {
    res.status(404).json({ detail: "İstifadəçi tapılmadı" });
    return;
  }
  if (user.role === "admin") {
    const admins = await collections.users.countDocuments({ role: "admin" });
    if (admins <= 1) {
      res.status(400).json({ detail: "Son admin silinə bilməz" });
      return;
    }
  }
  await collections.users.deleteOne({ _id: oid });
  res.json({ status: "success" });
});

/** Telegram bot provisioning endpoint. Guarded by a shared secret header. */
export const botRouter = Router();

botRouter.post("/create-user", async (req: Request, res: Response) => {
  if (req.headers["x-bot-secret"] !== config.botSecret) {
    res.status(403).json({ detail: "Qadağan olunmuş sorğu" });
    return;
  }
  const nickname = String(req.body?.username ?? "").trim();
  const password = String(req.body?.password ?? "").trim();
  if (!nickname || !password) {
    res.status(400).json({ detail: "Username və password tələb olunur" });
    return;
  }
  if (nickname.length < 3 || nickname.length > 20) {
    res.status(400).json({ detail: "Username 3-20 simvol arası olmalıdır" });
    return;
  }
  if (!/^[a-zA-Z0-9]+$/.test(nickname)) {
    res.status(400).json({
      detail: "Username yalnız latın hərfləri və rəqəmlərdən ibarət ola bilər, boşluq olmaz",
    });
    return;
  }
  if (password.length < 6) {
    res.status(400).json({ detail: "Şifrə minimum 6 simvol olmalıdır" });
    return;
  }
  if (password.length > 40) {
    res.status(400).json({ detail: "Şifrə maksimum 40 simvol ola bilər" });
    return;
  }
  if (await collections.users.findOne({ nickname })) {
    res.status(400).json({ detail: "Bu istifadəçi artıq mövcuddur" });
    return;
  }

  const { hashPassword } = await import("../auth");
  const now = new Date();
  const result = await collections.users.insertOne({
    nickname,
    password: hashPassword(password),
    role: "user",
    created_at: now.toISOString(),
  } as any);
  const userId = String(result.insertedId);

  await collections.subscriptions.insertOne({
    user_id: userId,
    nickname,
    created_at: now.toISOString(),
    expires_at: new Date(now.getTime() + 30 * 24 * 3600 * 1000).toISOString(),
    expired: false,
  } as any);

  res.json({ status: "success", message: "İstifadəçi yaradıldı" });
});

export { DEFAULT_ADMIN, decodeToken };
