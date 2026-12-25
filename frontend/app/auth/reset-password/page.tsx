import type { Metadata } from "next";
import ResetPasswordPage from "@/components/auth/reset-password-page";
import { getApiOrigin } from "@/lib/auth/config";

export const metadata: Metadata = { title: "Reset password" };

export default function Page() {
  return <ResetPasswordPage apiOrigin={getApiOrigin()} />;
}
