import type { Metadata } from "next";
import LoginPage from "@/components/auth/login-page";
import { getApiOrigin } from "@/lib/auth/config";

export const metadata: Metadata = { title: "Sign in" };
export default function Page() {
  return <LoginPage apiOrigin={getApiOrigin()} />;
}
