import { redirect } from "next/navigation";
import { AuthForm } from "@/components/auth-form";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { hasAnyUser } from "@/server/auth/session";
import { setupAction } from "../actions";

export const metadata = { title: "Set up workspace" };
/** Decides where to send the visitor from request-time data before rendering anything. */
export const instant = false;

export default async function SetupPage() {
  if (await hasAnyUser()) redirect("/login");
  return (
    <Card className="bg-transparent shadow-none ring-0 p-0">
      <CardHeader className="px-0">
        <CardTitle className="text-2xl">Create the owner account</CardTitle>
        <CardDescription>
          This is a fresh installation. The first account becomes the workspace owner and can add teammates later.
        </CardDescription>
      </CardHeader>
      <CardContent className="px-0">
        <AuthForm
          action={setupAction}
          submitLabel="Create workspace"
          fields={[
            { name: "name", label: "Your name", autoComplete: "name" },
            { name: "email", label: "Work email", type: "email", autoComplete: "email" },
            { name: "password", label: "Password", type: "password", autoComplete: "new-password", hint: "At least 12 characters." },
          ]}
        />
      </CardContent>
    </Card>
  );
}
