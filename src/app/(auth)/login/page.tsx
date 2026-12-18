import { redirect } from "next/navigation";
import { AuthForm } from "@/components/auth-form";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { getCurrentUser, hasAnyUser } from "@/server/auth/session";
import { loginAction } from "../actions";

export const metadata = { title: "Sign in" };
/** Decides where to send the visitor from request-time data before rendering anything. */
export const instant = false;

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  if (!(await hasAnyUser())) redirect("/setup");
  if (await getCurrentUser()) redirect("/");
  const { next } = await searchParams;
  return (
    <Card className="bg-transparent shadow-none ring-0 p-0">
      <CardHeader className="px-0">
        <CardTitle className="text-2xl">Sign in</CardTitle>
        <CardDescription>Use the account your workspace owner created for you.</CardDescription>
      </CardHeader>
      <CardContent className="px-0">
        <AuthForm
          action={loginAction}
          submitLabel="Sign in"
          hidden={{ next: typeof next === "string" ? next : "/" }}
          fields={[
            { name: "email", label: "Email", type: "email", autoComplete: "email" },
            { name: "password", label: "Password", type: "password", autoComplete: "current-password" },
          ]}
        />
      </CardContent>
    </Card>
  );
}
