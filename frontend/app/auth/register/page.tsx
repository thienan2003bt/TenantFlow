import type { Metadata } from "next";
import RegisterPage from "@/components/auth/register-page";
import { getApiOrigin } from "@/lib/auth/config";

export const metadata: Metadata = { title: "Create account" };
export default function Page() {
  return <RegisterPage apiOrigin={getApiOrigin()} />;
}
