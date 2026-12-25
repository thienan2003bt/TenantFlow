import type { Metadata } from "next";
import AccountPage from "@/components/auth/account-page";
import { getApiOrigin } from "@/lib/auth/config";

export const metadata: Metadata = { title: "Your account" };
export default function Page() {
  return <AccountPage apiOrigin={getApiOrigin()} />;
}
