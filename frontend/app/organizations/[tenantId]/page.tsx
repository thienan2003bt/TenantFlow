import type { Metadata } from "next";
import OrganizationWorkspace from "@/components/tenants/organization-workspace";
import { getApiOrigin } from "@/lib/auth/config";

export const metadata: Metadata = { title: "Organization workspace" };

export default async function Page({ params }: { params: Promise<{ tenantId: string }> }) {
  const { tenantId }: { tenantId: string } = await params;
  return <OrganizationWorkspace tenantId={tenantId} apiOrigin={getApiOrigin()} />;
}
