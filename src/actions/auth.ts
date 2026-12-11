"use server";

import { redirect } from "next/navigation";
import { randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { accounts, categories, households, users } from "@/db/schema";
import { createSession, destroySession } from "@/lib/auth";
import { DEFAULT_CATEGORIES } from "@/lib/defaults";

export type FormState = { error?: string; ok?: boolean } | undefined;

// Hash fixo para gastar o mesmo tempo quando o e-mail não existe.
const DUMMY_HASH = "$2b$10$CwTycUXWue0Thq9StjUM0uJ8.6Q9N1x1l1r1b1Hk0m5l1cQeW1x2K";

const signupSchema = z.object({
  name: z.string().trim().min(1, "Informe seu nome").max(80),
  email: z.string().trim().toLowerCase().email("E-mail inválido"),
  password: z.string().min(8, "A senha precisa de pelo menos 8 caracteres").max(200),
  inviteCode: z.string().trim().toUpperCase().max(20),
});

export async function signup(_: FormState, formData: FormData): Promise<FormState> {
  const parsed = signupSchema.safeParse({
    name: formData.get("name") ?? "",
    email: formData.get("email") ?? "",
    password: formData.get("password") ?? "",
    inviteCode: formData.get("inviteCode") ?? "",
  });
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const { name, email, password, inviteCode } = parsed.data;

  if (!inviteCode && process.env.SIGNUP_MODE === "invite") {
    return { error: "O cadastro está restrito: informe o código de convite da família." };
  }
  const [existing] = await db.select({ id: users.id }).from(users).where(eq(users.email, email));
  if (existing) return { error: "Já existe uma conta com este e-mail." };

  const passwordHash = await bcrypt.hash(password, 10);
  let userId: string;
  if (inviteCode) {
    const [household] = await db
      .select({ id: households.id })
      .from(households)
      .where(eq(households.inviteCode, inviteCode));
    if (!household) return { error: "Código de convite não encontrado." };
    const [u] = await db
      .insert(users)
      .values({ name, email, passwordHash, householdId: household.id })
      .returning({ id: users.id });
    userId = u.id;
  } else {
    userId = await db.transaction(async (tx) => {
      const [household] = await tx
        .insert(households)
        .values({
          name: `Família de ${name.split(" ")[0]}`,
          inviteCode: randomBytes(5).toString("hex").toUpperCase(),
        })
        .returning({ id: households.id });
      const [u] = await tx
        .insert(users)
        .values({ name, email, passwordHash, householdId: household.id })
        .returning({ id: users.id });
      await tx
        .insert(categories)
        .values(DEFAULT_CATEGORIES.map((c) => ({ ...c, householdId: household.id })));
      await tx
        .insert(accounts)
        .values({ householdId: household.id, name: "Carteira", type: "cash" });
      return u.id;
    });
  }
  await createSession(userId);
  redirect("/");
}

export async function login(_: FormState, formData: FormData): Promise<FormState> {
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const password = String(formData.get("password") ?? "");
  const [user] = await db
    .select({ id: users.id, passwordHash: users.passwordHash })
    .from(users)
    .where(eq(users.email, email));
  const ok = await bcrypt.compare(password, user?.passwordHash ?? DUMMY_HASH);
  if (!user || !ok) return { error: "E-mail ou senha incorretos." };
  await createSession(user.id);
  const oauthReturn = formData.get("oauthReturn");
  if (typeof oauthReturn === "string" && (oauthReturn.startsWith("/api/oauth/authorize?") ||
      /^\/api\/mcp\/approve\/[0-9a-f-]{36}$/i.test(oauthReturn)) &&
      oauthReturn.length <= 8192 && !/[\x00-\x20\x7f]/.test(oauthReturn)) {
    redirect(oauthReturn);
  }
  redirect("/");
}

export async function logout(): Promise<void> {
  await destroySession();
  redirect("/login");
}
