export type UserRole = "ADMIN" | "WAREHOUSE" | "QC" | "TEAM_LEADER";

export interface CurrentUser {
  id: string;
  name: string;
  email: string;
  roles: UserRole[];
}

const sectionRoles: Record<string, UserRole[]> = {
  dashboard: ["ADMIN", "WAREHOUSE", "QC", "TEAM_LEADER"],
  "job-orders": ["ADMIN", "QC", "TEAM_LEADER"],
  production: ["ADMIN", "QC", "TEAM_LEADER"],
  warehouse: ["ADMIN", "WAREHOUSE", "QC", "TEAM_LEADER"],
  inventory: ["ADMIN", "WAREHOUSE", "QC", "TEAM_LEADER"],
  packaging: ["ADMIN", "WAREHOUSE", "QC", "TEAM_LEADER"],
  "quality-control": ["ADMIN", "QC", "TEAM_LEADER"],
  reports: ["ADMIN", "WAREHOUSE", "QC", "TEAM_LEADER"],
  users: ["ADMIN"],
  settings: ["ADMIN"],
};

export function canAccessSection(user: CurrentUser | null, section: string): boolean {
  if (!user) return false;
  return (sectionRoles[section] ?? []).some((role) => user.roles.includes(role));
}
