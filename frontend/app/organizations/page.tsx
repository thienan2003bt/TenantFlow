import type { Metadata } from "next";
import OrganizationsPage from "@/components/tenants/organizations-page";
import { getApiOrigin } from "@/lib/auth/config";

export const metadata: Metadata = { title: "Organizations" };

export default function Page() {
  return <OrganizationsPage apiOrigin={getApiOrigin()} />;
}
