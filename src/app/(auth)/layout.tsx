import { redirect } from "next/navigation";
import { getUser } from "@/lib/auth";

export default async function AuthLayout({ children }: { children: React.ReactNode }) {
  if (await getUser()) redirect("/");
  return (
    <main className="flex min-h-dvh items-center justify-center p-4">
      <div className="w-full max-w-sm">
        <p className="mb-1 text-center text-2xl font-semibold text-primary">Meu Financeiro</p>
        <p className="mb-6 text-center text-sm text-muted">Gastos, ganhos e contas da família em um só lugar.</p>
        <div className="card">{children}</div>
      </div>
    </main>
  );
}
