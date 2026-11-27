import { Building2, ClipboardList, LayoutDashboard, MapPinned, PlusCircle, Users } from "lucide-react";
import type { LucideIcon } from "lucide-react";

export type AppNavigationItem = { label: string; path: string; icon: LucideIcon };

export const representativeNavigation: AppNavigationItem[] = [
  { icon: ClipboardList, label: "تقاريري", path: "/reports" },
  { icon: PlusCircle, label: "تقرير جديد", path: "/reports/new" },
];

export const managerNavigation: AppNavigationItem[] = [
  { icon: LayoutDashboard, label: "لوحة المتابعة", path: "/manager" },
  { icon: MapPinned, label: "خريطة الزيارات", path: "/manager/map" },
  { icon: Users, label: "فريق العمل والأداء", path: "/manager/staff" },
  { icon: Building2, label: "دليل العملاء", path: "/manager/clients" },
];
