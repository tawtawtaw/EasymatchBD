"use client";

import { useTranslations } from "next-intl";
import { isSuperAdminRole, isVerificationOfficerRole } from "@easymatch/shared";
import { Link } from "@/i18n/routing";
import { canViewAdminProfiles } from "@/lib/admin";
import { useStaffAlerts } from "@/components/StaffAlertsProvider";
import {
  adminNavBadgeCount,
  NavCountBadge,
  navLinkWithBadgeClass,
} from "@/components/StaffNavBadge";
import { useAuthSession } from "@/hooks/use-auth-session";
import type { SiteNavLayout } from "@/lib/site-nav-styles";

type AdminNavLinkProps = {
  layout?: SiteNavLayout;
  onNavigate?: () => void;
};

export function AdminNavLink({ layout = "inline", onNavigate }: AdminNavLinkProps) {
  const t = useTranslations("common");
  const { user, ready } = useAuthSession();
  const { summary } = useStaffAlerts();

  if (!ready || !user || !canViewAdminProfiles(user.role)) return null;

  // Super admin: full admin home. VO: enquiry-only profiles/interests (not admin home).
  const isAdmin = isSuperAdminRole(user.role);
  const isOfficer = isVerificationOfficerRole(user.role);
  const href = isAdmin ? "/admin/home" : "/admin?tab=profiles";
  const label = isOfficer && !isAdmin ? t("enquiry") : t("admin");
  const badge = adminNavBadgeCount(user.role, summary);

  return (
    <Link href={href} className={navLinkWithBadgeClass(layout)} onClick={onNavigate}>
      {label}
      <NavCountBadge count={badge} />
    </Link>
  );
}
