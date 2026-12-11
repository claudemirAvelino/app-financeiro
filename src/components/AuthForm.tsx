"use client";

import Link from "next/link";
import { useActionState } from "react";
import { login, signup } from "@/actions/auth";

export function AuthForm({ mode, inviteOnly, oauthReturn }: {
  mode: "login" | "signup";
  inviteOnly?: boolean;
  oauthReturn?: string;
}) {
  const [state, action, pending] = useActionState(mode === "login" ? login : signup, undefined);
  return (
    <form action={action} className="space-y-3">
      {mode === "login" && oauthReturn && <input type="hidden" name="oauthReturn" value={oauthReturn} />}
      {mode === "signup" && (
        <div>
          <label className="label" htmlFor="name">Seu nome</label>
          <input id="name" name="name" className="input" autoComplete="name" required />
        </div>
      )}
      <div>
        <label className="label" htmlFor="email">E-mail</label>
        <input id="email" name="email" type="email" className="input" autoComplete="email" required />
      </div>
      <div>
        <label className="label" htmlFor="password">Senha</label>
        <input
          id="password"
          name="password"
          type="password"
          className="input"
          minLength={mode === "signup" ? 8 : undefined}
          autoComplete={mode === "login" ? "current-password" : "new-password"}
          required
        />
      </div>
      {mode === "signup" && (
        <div>
          <label className="label" htmlFor="inviteCode">
            Código de convite {inviteOnly ? "" : "(opcional)"}
          </label>
          <input id="inviteCode" name="inviteCode" className="input uppercase" autoComplete="off" required={inviteOnly} />
          <p className="mt-1 text-xs text-muted">
            Use o código para entrar nas finanças de alguém da família. Sem código, você começa um controle novo.
          </p>
        </div>
      )}
      {state?.error && <p role="alert" className="text-sm text-expense">{state.error}</p>}
      <button type="submit" className="btn btn-primary w-full" disabled={pending}>
        {pending ? "Aguarde…" : mode === "login" ? "Entrar" : "Criar conta"}
      </button>
      <p className="text-center text-sm text-muted">
        {mode === "login" ? (
          <>Ainda não tem conta? <Link className="font-medium text-primary" href="/cadastro">Criar conta</Link></>
        ) : (
          <>Já tem conta? <Link className="font-medium text-primary" href="/login">Entrar</Link></>
        )}
      </p>
    </form>
  );
}
