import { AuthForm } from "@/components/AuthForm";

export const metadata = { title: "Criar conta" };

export default function SignupPage() {
  return <AuthForm mode="signup" inviteOnly={process.env.SIGNUP_MODE === "invite"} />;
}
