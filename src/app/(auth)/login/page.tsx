import { AuthForm } from "@/components/AuthForm";

export const metadata = { title: "Entrar" };

export default async function LoginPage({ searchParams }: {
  searchParams: Promise<{ oauthReturn?: string | string[] }>;
}) {
  const { oauthReturn } = await searchParams;
  return <AuthForm mode="login" oauthReturn={typeof oauthReturn === "string" ? oauthReturn : undefined} />;
}
