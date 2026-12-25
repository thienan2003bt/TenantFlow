import ForgotPasswordPage from "@/components/auth/forgot-password-page";
import { getApiOrigin } from "@/lib/auth/config";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Forgot password",
};

export default function Page() {
  return <ForgotPasswordPage apiOrigin={getApiOrigin()} />;
}
