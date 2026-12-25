import type { Metadata } from "next";
import EmailVerificationPage from "@/components/auth/email-verification-page";
import { getApiOrigin } from "@/lib/auth/config";

export const metadata: Metadata = { title: "Verify email" };
export default function Page() {
  return <EmailVerificationPage apiOrigin={getApiOrigin()} />;
}
