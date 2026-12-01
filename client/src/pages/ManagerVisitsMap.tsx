import { useAuth } from "@/_core/hooks/useAuth";
import DashboardLayout from "@/components/DashboardLayout";
import VisitsInteractiveMap, {
  getRepresentativeColor,
  type MapBoundsPayload,
} from "@/components/VisitsInteractiveMap";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { managerNavigation, representativeNavigation } from "@/lib/navigation";
import { trpc } from "@/lib/trpc";
import { formatDateTime, purposeLabels } from "@/lib/visits";
import {
  ArrowRight,
  Building2,
  CalendarDays,
  Compass,
  CreditCard,
  ExternalLink,
  FilterX,
  ListFilter,
  Loader2,
  Lock,
  MapPin,
  MapPinned,
  Navigation,
  PanelRightClose,
  PanelRightOpen,
  Route as RouteIcon,
  Search,
  Sparkles,
  UsersRound,
} from "lucide-react";
import React, { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Link, useLocation } from "wouter";

// TEMPORARY LOCK: غيّر هذه القيمة إلى false لإعادة تفعيل قسم خريطة الزيارات بالكامل لاحقاً.
const MAP_SUBSCRIPTION_LOCKED = true;
const MAP_SUBSCRIPTION_URL = "https://www.esri.com/ar-sa/arcgis/products/how-to-buy";

type PurposeFilter = "all" | keyof typeof purposeLabels;
type DatePreset = "all" | "today" | "7d" | "month" | "custom";

function computeDateRange(preset: DatePreset, customFrom: string, customTo: string) {
  const now = new Date();
  if (preset === "today") {
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
    const end = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
    return { dateFrom: start.toISOString(), dateTo: end.toISOString() };
  }
  if (preset === "7d") {
    const start = new Date(now);
    start.setDate(start.getDate() - 6);
    start.setHours(0, 0, 0, 0);
    return { dateFrom: start.toISOString(), dateTo: now.toISOString() };
  }
  if (preset === "month") {
    const start = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
    return { dateFrom: start.toISOString(), dateTo: now.toISOString() };
  }
  if (preset === "custom") {
    const dateFrom = customFrom ? new Date(`${customFrom}T00:00:00`).toISOString() : undefined;
    const dateTo = customTo ? new Date(`${customTo}T23:59:59.999`).toISOString() : undefined;
    return { dateFrom, dateTo };
  }
  return { dateFrom: undefined, dateTo: undefined };
}

export default function ManagerVisitsMap() {
  const { user } = useAuth();
  const [, setLocation] = useLocation();
  const utils = trpc.useUtils();

  const [searchInput, setSearchInput] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [representativeId, setRepresentativeId] = useState<string>("all");
  const [city, setCity] = useState<string>("all");
  const [district, setDistrict] = useState<string>("all");
  const [purpose, setPurpose] = useState<PurposeFilter>("all");
  const [datePreset, setDatePreset] = useState<DatePreset>("all");
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");
  const [showRoute, setShowRoute] = useState(false);
  const [selectedVisitId, setSelectedVisitId] = useState<number | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [fitTrigger, setFitTrigger] = useState(0);

  // Viewport bounds state
  const [latestViewport, setLatestViewport] = useState<MapBoundsPayload | null>(null);
  const [activeBounds, setActiveBounds] = useState<MapBoundsPayload | undefined>(undefined);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
    }, 250);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  // Reset district when city changes
  useEffect(() => {
    setDistrict("all");
  }, [city]);

  // Turn off route mode automatically if representative is cleared
  useEffect(() => {
    if (representativeId === "all" && showRoute) {
      setShowRoute(false);
    }
  }, [representativeId, showRoute]);

  const { dateFrom, dateTo } = useMemo(
    () => computeDateRange(datePreset, customFrom, customTo),
    [datePreset, customFrom, customTo],
  );

  const parsedRepId = representativeId !== "all" ? Number(representativeId) : undefined;

  const { data: filterOptions } = trpc.visits.managerMapFilters.useQuery(
    { city: city !== "all" ? city : undefined },
    { enabled: user?.role === "admin" && !MAP_SUBSCRIPTION_LOCKED },
  );

  const { data: mapData, isLoading, isFetching, error } = trpc.visits.managerMap.useQuery(
    {
      representativeId: parsedRepId,
      city: city !== "all" ? city : undefined,
      district: district !== "all" ? district : undefined,
      purpose: purpose !== "all" ? purpose : undefined,
      dateFrom,
      dateTo,
      search: debouncedSearch || undefined,
      bounds: activeBounds,
    },
    { enabled: user?.role === "admin" && !MAP_SUBSCRIPTION_LOCKED },
  );

  const backfillMutation = trpc.visits.backfillLocations.useMutation({
    onSuccess: async res => {
      if (res.updated > 0) {
        toast.success(
          res.remaining > 0
            ? `تم تصنيف ${res.updated} زيارة بنجاح. متبقي ${res.remaining} زيارة.`
            : `تم تصنيف جميع الزيارات (${res.updated} زيارة) بنجاح!`,
        );
      } else {
        toast.info("لم تتوفر بيانات إضافية للتصنيف حالياً.");
      }
      await Promise.all([
        utils.visits.managerMap.invalidate(),
        utils.visits.managerMapFilters.invalidate(),
      ]);
    },
    onError: err => {
      toast.error(err.message || "تعذر تحديث المدن والأحياء.");
    },
  });

  // Trigger map fitBounds when primary filters change (but NOT when viewport bounds filter is active)
  useEffect(() => {
    if (!activeBounds && mapData) {
      setFitTrigger(prev => prev + 1);
    }
  }, [parsedRepId, city, district, purpose, datePreset, debouncedSearch, activeBounds, mapData?.totalMatching]);

  const items = mapData?.items ?? [];

  const liveStats = useMemo(() => {
    const citiesSet = new Set<string>();
    const districtsSet = new Set<string>();
    const clientsSet = new Set<string>();
    const repsSet = new Set<number>();

    for (const v of items) {
      if (v.city) citiesSet.add(v.city);
      if (v.district) districtsSet.add(v.district);
      clientsSet.add(v.clientName.trim());
      repsSet.add(v.representativeId);
    }

    return {
      visitsCount: items.length,
      citiesCount: citiesSet.size,
      districtsCount: districtsSet.size,
      clientsCount: clientsSet.size,
      repsCount: repsSet.size,
    };
  }, [items]);

  const activeRepsInView = useMemo(() => {
    const map = new Map<number, { id: number; name: string; count: number; color: string }>();
    for (const v of items) {
      const existing = map.get(v.representativeId);
      if (existing) {
        existing.count += 1;
      } else {
        map.set(v.representativeId, {
          id: v.representativeId,
          name: v.representativeName || v.representativeOpenId,
          count: 1,
          color: getRepresentativeColor(v.representativeId),
        });
      }
    }
    return Array.from(map.values()).sort((a, b) => b.count - a.count);
  }, [items]);

  const hasActiveFilters =
    Boolean(debouncedSearch) ||
    representativeId !== "all" ||
    city !== "all" ||
    district !== "all" ||
    purpose !== "all" ||
    datePreset !== "all" ||
    Boolean(activeBounds);

  function resetAllFilters() {
    setSearchInput("");
    setDebouncedSearch("");
    setRepresentativeId("all");
    setCity("all");
    setDistrict("all");
    setPurpose("all");
    setDatePreset("all");
    setCustomFrom("");
    setCustomTo("");
    setShowRoute(false);
    setActiveBounds(undefined);
    setSelectedVisitId(null);
    setFitTrigger(prev => prev + 1);
  }

  function handleToggleRoute() {
    if (!parsedRepId) {
      toast.info("اختر مندوباً محدداً أولاً لعرض خط مساره الميداني.");
      return;
    }
    setShowRoute(prev => !prev);
  }

  function handleToggleViewportFilter() {
    if (activeBounds) {
      setActiveBounds(undefined);
      toast.info("تم إلغاء التصفية بنطاق الخريطة وعرض جميع النتائج.");
      return;
    }
    if (!latestViewport) {
      toast.info("حرّك الخريطة أو قرّبها أولاً لتحديد نطاق معين.");
      return;
    }
    setActiveBounds(latestViewport);
    toast.success("تمت التصفية لعرض الزيارات داخل النطاق المرئي حالياً فقط.");
  }

  if (user && user.role !== "admin") {
    return (
      <DashboardLayout title="خريطة الزيارات" navigation={representativeNavigation}>
        <Card>
          <CardContent className="p-10 text-center">
            <h2 className="font-bold text-[#153D3A]">هذه الصفحة مخصصة للإدارة</h2>
            <p className="mt-2 text-sm text-slate-500">
              لا تملك صلاحية استعراض خريطة التغطية الجغرافية لجميع المناديب.
            </p>
          </CardContent>
        </Card>
      </DashboardLayout>
    );
  }

  if (MAP_SUBSCRIPTION_LOCKED) {
    return (
      <DashboardLayout
        title="خريطة الزيارات التفاعلية"
        subtitle="تتبع التغطية الجغرافية للمدن والأحياء ومسارات المناديب"
        navigation={managerNavigation}
      >
        <div className="relative min-h-[640px] overflow-hidden rounded-3xl border border-[#DCE8E5] bg-[#EDF3F2]">
          {/* Blurred background preview (no external map tile requests while disabled) */}
          <div
            aria-hidden="true"
            className="pointer-events-none select-none space-y-4 p-4 opacity-70 blur-[6px]"
          >
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              {["الزيارات على الخريطة", "المدن / الأحياء المغطاة", "العملاء ضمن النطاق", "المناديب النشطون"].map(
                label => (
                  <div
                    key={label}
                    className="rounded-2xl border border-[#DCE8E5] bg-white p-4 shadow-sm"
                  >
                    <p className="text-xs font-semibold text-slate-400">{label}</p>
                    <p className="mt-2 h-7 w-16 rounded-lg bg-slate-200/80" />
                  </div>
                ),
              )}
            </div>

            <div className="rounded-2xl border border-[#DCE8E5] bg-white p-4 shadow-sm">
              <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
                {Array.from({ length: 5 }).map((_, idx) => (
                  <div key={idx} className="h-10 rounded-xl bg-slate-100" />
                ))}
              </div>
            </div>

            <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_330px]">
              <div className="relative h-[460px] overflow-hidden rounded-2xl border border-[#DCE8E5] bg-[#DFECE9]">
                <svg
                  className="h-full w-full text-[#B9D5CF]"
                  viewBox="0 0 800 500"
                  fill="none"
                  xmlns="http://www.w3.org/2000/svg"
                >
                  <path d="M0 120 Q 220 90 420 180 T 800 140" stroke="currentColor" strokeWidth="10" />
                  <path d="M80 0 Q 170 210 140 500" stroke="currentColor" strokeWidth="8" />
                  <path d="M460 0 Q 430 230 560 500" stroke="currentColor" strokeWidth="9" />
                  <path d="M0 360 Q 320 310 600 390 T 800 340" stroke="currentColor" strokeWidth="7" />
                  <circle cx="240" cy="180" r="18" fill="#0D625B" opacity="0.7" />
                  <circle cx="430" cy="240" r="24" fill="#104946" opacity="0.75" />
                  <circle cx="560" cy="170" r="16" fill="#2563EB" opacity="0.65" />
                  <circle cx="330" cy="330" r="16" fill="#D97706" opacity="0.65" />
                  <circle cx="620" cy="340" r="20" fill="#0D756B" opacity="0.7" />
                </svg>
              </div>
              <div className="hidden space-y-3 rounded-2xl border border-[#DCE8E5] bg-white p-4 lg:block">
                {Array.from({ length: 5 }).map((_, idx) => (
                  <div key={idx} className="h-18 rounded-xl bg-slate-100" />
                ))}
              </div>
            </div>
          </div>

          {/* Frosted Glass Subscription Lock Overlay */}
          <div className="absolute inset-0 z-10 flex items-center justify-center bg-[#F4F7F7]/65 p-4 backdrop-blur-sm sm:p-6">
            <Card className="w-full max-w-lg overflow-hidden border border-[#CBE0DC] bg-white/95 shadow-[0_24px_60px_-24px_rgba(16,73,70,0.45)]">
              <div className="h-1.5 w-full bg-gradient-to-l from-[#104946] via-[#0D756B] to-[#D8FFB6]" />
              <CardContent className="p-6 text-center sm:p-8">
                <div className="relative mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-[#104946] text-[#D8FFB6] shadow-md">
                  <MapPinned className="h-8 w-8" />
                  <span className="absolute -bottom-1.5 -left-1.5 grid h-7 w-7 place-items-center rounded-full border-2 border-white bg-amber-500 text-white shadow">
                    <Lock className="h-3.5 w-3.5" />
                  </span>
                </div>

                <Badge className="mt-5 border-amber-200 bg-amber-50 px-3 py-1 text-xs font-bold text-amber-800 hover:bg-amber-50">
                  الخدمة غير مفعّلة حالياً
                </Badge>

                <h2 className="mt-3 text-xl font-black text-[#153D3A] sm:text-2xl">
                  تم تعطيل قسم خريطة الزيارات
                </h2>

                <p className="mt-3 text-sm leading-7 text-slate-600">
                  تعذّر فتح الخريطة التفاعلية لعدم وجود اشتراك فعّال في خدمة الخرائط، أو بسبب انتهاء صلاحية الاشتراك الحالي.
                </p>

                <div className="mt-5 rounded-2xl border border-[#DCE8E5] bg-[#F6FAF9] p-4 text-right text-xs text-slate-700">
                  <p className="mb-2 font-extrabold text-[#153D3A]">
                    بادر بالاشتراك أو التجديد للاستفادة الفورية من:
                  </p>
                  <ul className="space-y-1.5 text-slate-600">
                    <li className="flex items-center gap-2">
                      <Sparkles className="h-3.5 w-3.5 shrink-0 text-[#0D756B]" />
                      <span>استعراض جميع مواقع الزيارات على خريطة تفاعلية عالية الدقة.</span>
                    </li>
                    <li className="flex items-center gap-2">
                      <Sparkles className="h-3.5 w-3.5 shrink-0 text-[#0D756B]" />
                      <span>الفلترة والبحث الفوري حسب المدينة، الحي، والمندوب.</span>
                    </li>
                    <li className="flex items-center gap-2">
                      <Sparkles className="h-3.5 w-3.5 shrink-0 text-[#0D756B]" />
                      <span>تتبع خط مسار كل مندوب ميدانياً بالترتيب الزمني.</span>
                    </li>
                  </ul>
                </div>

                <div className="mt-6 flex flex-col gap-2.5">
                  <Button
                    asChild
                    size="lg"
                    className="h-12 w-full gap-2 rounded-xl bg-[#104946] text-base font-extrabold text-[#D8FFB6] shadow-[0_14px_30px_-14px_rgba(16,73,70,0.7)] transition-all hover:bg-[#0B3A38]"
                  >
                    <a
                      href={MAP_SUBSCRIPTION_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <CreditCard className="h-5 w-5" />
                      <span>اشترك الآن لتفعيل خريطة الزيارات</span>
                      <ExternalLink className="h-4 w-4 opacity-80" />
                    </a>
                  </Button>

                  <Button
                    asChild
                    variant="ghost"
                    size="sm"
                    className="mt-1 gap-1.5 text-xs font-bold text-slate-500 hover:bg-slate-100 hover:text-[#153D3A]"
                  >
                    <Link href="/manager">
                      <ArrowRight className="h-3.5 w-3.5" />
                      <span>العودة إلى لوحة المتابعة</span>
                    </Link>
                  </Button>
                </div>

                <p className="mt-4 text-[11px] text-slate-400">
                  سيتم تحويلك إلى صفحة باقات واشتراكات Esri ArcGIS الرسمية لإتمام الاشتراك.
                </p>
              </CardContent>
            </Card>
          </div>
        </div>
      </DashboardLayout>
    );
  }

  return (
    <DashboardLayout
      title="خريطة الزيارات التفاعلية"
      subtitle="تتبع التغطية الجغرافية للمدن والأحياء ومسارات المناديب"
      navigation={managerNavigation}
    >
      <div className="space-y-4">
        {/* Top Action Controls */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#DCE8E5] bg-white px-4 py-3 shadow-sm">
          <div>
            <p className="text-xs font-bold tracking-wider text-[#35766E]">التغطية الميدانية المباشرة</p>
            <p className="text-sm font-extrabold text-[#153D3A]">
              استعرض مواقع الزيارات، فلتر بالمدينة والحي، وتتبع مسارات المناديب
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant={showRoute ? "default" : "outline"}
              size="sm"
              onClick={handleToggleRoute}
              className={
                showRoute
                  ? "gap-1.5 bg-[#104946] text-[#D8FFB6] hover:bg-[#0B3A38]"
                  : "gap-1.5 border-[#CBE0DC] text-[#153D3A] hover:bg-[#E5F3EF]"
              }
            >
              <RouteIcon className="h-4 w-4" />
              <span>{showRoute ? "إخفاء خط المسار" : "عرض خط المسار"}</span>
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setSidebarOpen(prev => !prev)}
              className="gap-1.5 border-[#CBE0DC] text-[#153D3A] hover:bg-[#E5F3EF]"
            >
              {sidebarOpen ? <PanelRightClose className="h-4 w-4" /> : <PanelRightOpen className="h-4 w-4" />}
              <span className="hidden sm:inline">{sidebarOpen ? "إخفاء القائمة" : "عرض القائمة"}</span>
            </Button>
          </div>
        </div>
        {/* Backfill banner for legacy visits missing city/district */}
        {filterOptions && filterOptions.unclassifiedCount > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50/90 px-4 py-3 text-sm text-amber-950">
            <div className="flex items-center gap-2.5">
              <Sparkles className="h-4 w-4 shrink-0 text-amber-600" />
              <span>
                يوجد <strong>{filterOptions.unclassifiedCount}</strong> زيارة مسجلة سابقاً بدون تصنيف تلقائي للمدينة والحي.
                يمكنك استخراج مدنها وأحيائها تلقائياً من إحداثيات الـ GPS.
              </span>
            </div>
            <Button
              type="button"
              size="sm"
              disabled={backfillMutation.isPending}
              onClick={() => backfillMutation.mutate({ limit: 15 })}
              className="gap-1.5 bg-amber-600 text-white hover:bg-amber-700"
            >
              {backfillMutation.isPending ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>جارٍ التصنيف...</span>
                </>
              ) : (
                <>
                  <Compass className="h-3.5 w-3.5" />
                  <span>تصنيف المدن والأحياء الآن</span>
                </>
              )}
            </Button>
          </div>
        )}

        {/* Live Map KPI Strip */}
        <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Card className="border-[#DCE8E5] shadow-sm">
            <CardContent className="flex items-center justify-between p-4">
              <div>
                <p className="text-xs font-semibold text-slate-500">الزيارات على الخريطة</p>
                <p className="mt-1 text-2xl font-black text-[#153D3A]">
                  {isLoading ? "—" : liveStats.visitsCount}
                </p>
              </div>
              <span className="grid h-10 w-10 place-items-center rounded-xl bg-[#E5F3EF] text-[#0D625B]">
                <MapPinned className="h-5 w-5" />
              </span>
            </CardContent>
          </Card>

          <Card className="border-[#DCE8E5] shadow-sm">
            <CardContent className="flex items-center justify-between p-4">
              <div>
                <p className="text-xs font-semibold text-slate-500">المدن / الأحياء المغطاة</p>
                <p className="mt-1 text-2xl font-black text-[#153D3A]">
                  {isLoading ? "—" : `${liveStats.citiesCount} / ${liveStats.districtsCount}`}
                </p>
              </div>
              <span className="grid h-10 w-10 place-items-center rounded-xl bg-blue-50 text-blue-700">
                <Navigation className="h-5 w-5" />
              </span>
            </CardContent>
          </Card>

          <Card className="border-[#DCE8E5] shadow-sm">
            <CardContent className="flex items-center justify-between p-4">
              <div>
                <p className="text-xs font-semibold text-slate-500">العملاء ضمن النطاق</p>
                <p className="mt-1 text-2xl font-black text-[#153D3A]">
                  {isLoading ? "—" : liveStats.clientsCount}
                </p>
              </div>
              <span className="grid h-10 w-10 place-items-center rounded-xl bg-amber-50 text-amber-700">
                <Building2 className="h-5 w-5" />
              </span>
            </CardContent>
          </Card>

          <Card className="border-[#DCE8E5] shadow-sm">
            <CardContent className="flex items-center justify-between p-4">
              <div>
                <p className="text-xs font-semibold text-slate-500">المناديب النشطون</p>
                <p className="mt-1 text-2xl font-black text-[#153D3A]">
                  {isLoading ? "—" : liveStats.repsCount}
                </p>
              </div>
              <span className="grid h-10 w-10 place-items-center rounded-xl bg-emerald-50 text-emerald-700">
                <UsersRound className="h-5 w-5" />
              </span>
            </CardContent>
          </Card>
        </section>

        {/* Advanced Filter Bar */}
        <Card className="border-[#DCE8E5] shadow-sm">
          <CardContent className="space-y-3 p-4">
            <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
              {/* Text Search */}
              <div className="relative sm:col-span-2 lg:col-span-1">
                <Search className="pointer-events-none absolute top-1/2 right-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <Input
                  value={searchInput}
                  onChange={e => setSearchInput(e.target.value)}
                  placeholder="ابحث بمدينة، حي، عميل..."
                  className="h-10 pr-9"
                />
              </div>

              {/* Representative Filter */}
              <Select value={representativeId} onValueChange={setRepresentativeId}>
                <SelectTrigger className="h-10">
                  <SelectValue placeholder="جميع المناديب" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">جميع المناديب</SelectItem>
                  {filterOptions?.representatives.map(rep => (
                    <SelectItem key={rep.id} value={String(rep.id)}>
                      <span className="inline-flex items-center gap-2">
                        <span
                          className="inline-block h-2.5 w-2.5 rounded-full"
                          style={{ backgroundColor: getRepresentativeColor(rep.id) }}
                        />
                        <span>{rep.name}</span>
                        <span className="text-xs text-slate-400">({rep.visitCount})</span>
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              {/* City Filter */}
              <Select value={city} onValueChange={setCity}>
                <SelectTrigger className="h-10">
                  <SelectValue placeholder="جميع المدن" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">جميع المدن</SelectItem>
                  {filterOptions?.cities.map(c => (
                    <SelectItem key={c.name} value={c.name}>
                      {c.name} ({c.visitCount})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              {/* District Filter (Cascading from City) */}
              <Select
                value={district}
                onValueChange={setDistrict}
                disabled={!filterOptions?.districts.length}
              >
                <SelectTrigger className="h-10">
                  <SelectValue placeholder={city !== "all" ? `أحياء ${city}` : "جميع الأحياء"} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">جميع الأحياء</SelectItem>
                  {filterOptions?.districts.map(d => (
                    <SelectItem key={d.name} value={d.name}>
                      {d.name} ({d.visitCount})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              {/* Purpose Filter */}
              <Select value={purpose} onValueChange={v => setPurpose(v as PurposeFilter)}>
                <SelectTrigger className="h-10">
                  <SelectValue placeholder="كل أغراض الزيارة" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">كل أغراض الزيارة</SelectItem>
                  {(Object.keys(purposeLabels) as Array<keyof typeof purposeLabels>).map(key => (
                    <SelectItem key={key} value={key}>
                      {purposeLabels[key]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* Second row: Date Presets & Viewport Filter */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="ml-1 inline-flex items-center gap-1 text-xs font-bold text-slate-500">
                  <CalendarDays className="h-3.5 w-3.5" />
                  الفترة:
                </span>
                {(
                  [
                    { key: "all", label: "الكل" },
                    { key: "today", label: "اليوم" },
                    { key: "7d", label: "آخر 7 أيام" },
                    { key: "month", label: "هذا الشهر" },
                    { key: "custom", label: "فترة مخصصة" },
                  ] as const
                ).map(item => (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => setDatePreset(item.key)}
                    className={`rounded-lg px-2.5 py-1 text-xs font-bold transition-colors ${
                      datePreset === item.key
                        ? "bg-[#104946] text-[#D8FFB6]"
                        : "bg-slate-100 text-slate-600 hover:bg-[#E5F3EF] hover:text-[#153D3A]"
                    }`}
                  >
                    {item.label}
                  </button>
                ))}

                {datePreset === "custom" && (
                  <div className="mr-2 flex flex-wrap items-center gap-1.5">
                    <Input
                      type="date"
                      value={customFrom}
                      onChange={e => setCustomFrom(e.target.value)}
                      className="h-8 w-36 text-xs"
                      aria-label="من تاريخ"
                    />
                    <span className="text-xs text-slate-400">إلى</span>
                    <Input
                      type="date"
                      value={customTo}
                      onChange={e => setCustomTo(e.target.value)}
                      className="h-8 w-36 text-xs"
                      aria-label="إلى تاريخ"
                    />
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant={activeBounds ? "default" : "outline"}
                  onClick={handleToggleViewportFilter}
                  className={
                    activeBounds
                      ? "h-8 gap-1.5 bg-[#0D756B] text-xs text-white hover:bg-[#0B5E56]"
                      : "h-8 gap-1.5 border-[#CBE0DC] text-xs text-[#153D3A] hover:bg-[#E5F3EF]"
                  }
                >
                  <ListFilter className="h-3.5 w-3.5" />
                  <span>{activeBounds ? "إلغاء قيد المنطقة المرئية" : "البحث في المنطقة الظاهرة"}</span>
                </Button>

                {hasActiveFilters && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={resetAllFilters}
                    className="h-8 gap-1 text-xs text-rose-700 hover:bg-rose-50 hover:text-rose-800"
                  >
                    <FilterX className="h-3.5 w-3.5" />
                    <span>مسح الفلاتر</span>
                  </Button>
                )}
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Representative Legend Chips */}
        {activeRepsInView.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-bold text-slate-500">دليل ألوان المناديب:</span>
            {activeRepsInView.map(rep => {
              const isActive = parsedRepId === rep.id;
              return (
                <button
                  key={rep.id}
                  type="button"
                  onClick={() => setRepresentativeId(isActive ? "all" : String(rep.id))}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-bold transition-all ${
                    isActive
                      ? "border-[#104946] bg-[#104946] text-white shadow-sm"
                      : "border-[#DCE8E5] bg-white text-[#153D3A] hover:border-[#0D756B]"
                  }`}
                >
                  <span
                    className="h-2.5 w-2.5 rounded-full border border-white/60"
                    style={{ backgroundColor: rep.color }}
                  />
                  <span>{rep.name}</span>
                  <span className={isActive ? "text-[#D8FFB6]" : "text-slate-400"}>({rep.count})</span>
                </button>
              );
            })}
          </div>
        )}

        {/* Map + Synced Side List */}
        {error ? (
          <Card className="border-rose-200 bg-rose-50">
            <CardContent className="p-8 text-center text-sm text-rose-800">
              تعذر تحميل بيانات الخريطة: {error.message}
            </CardContent>
          </Card>
        ) : (
          <div
            className={`grid gap-4 ${
              sidebarOpen ? "lg:grid-cols-[minmax(0,1fr)_350px]" : "grid-cols-1"
            }`}
          >
            {/* Interactive Map Area */}
            <div className="relative h-[500px] lg:h-[640px]">
              {isLoading ? (
                <Skeleton className="h-full w-full rounded-2xl" />
              ) : (
                <VisitsInteractiveMap
                  visits={items}
                  selectedVisitId={selectedVisitId}
                  showRoute={showRoute}
                  fitTrigger={fitTrigger}
                  onSelectVisit={setSelectedVisitId}
                  onOpenReport={visitId => setLocation(`/manager/reports/${visitId}`)}
                  onViewportChange={setLatestViewport}
                />
              )}

              {isFetching && !isLoading && (
                <div className="pointer-events-none absolute bottom-4 right-4 z-[400] inline-flex items-center gap-2 rounded-full bg-[#104946]/90 px-3 py-1.5 text-xs font-bold text-[#D8FFB6] shadow-lg">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>جارٍ تحديث الخريطة...</span>
                </div>
              )}

              {mapData?.truncated && (
                <div className="pointer-events-none absolute bottom-4 left-14 z-[400] rounded-xl bg-amber-900/90 px-3 py-1.5 text-xs font-bold text-amber-50 shadow-lg">
                  يتم عرض أحدث {items.length} زيارة من أصل {mapData.totalMatching}. استخدم الفلاتر لتضييق النطاق.
                </div>
              )}
            </div>

            {/* Synced Side List */}
            {sidebarOpen && (
              <Card className="flex h-[500px] flex-col overflow-hidden border-[#DCE8E5] shadow-sm lg:h-[640px]">
                <div className="flex items-center justify-between border-b border-slate-100 bg-[#F8FBFA] px-4 py-3">
                  <div>
                    <h2 className="text-sm font-extrabold text-[#153D3A]">الأماكن المُزارة</h2>
                    <p className="text-xs text-slate-500">
                      {items.length > 0
                        ? `اضغط على أي زيارة للانتقال إليها على الخريطة`
                        : "لا توجد زيارات مطابقة"}
                    </p>
                  </div>
                  <Badge variant="secondary" className="bg-[#E5F3EF] font-bold text-[#0D625B]">
                    {items.length}
                  </Badge>
                </div>

                <div className="flex-1 divide-y divide-slate-100 overflow-y-auto p-2">
                  {isLoading ? (
                    <div className="space-y-2 p-2">
                      {Array.from({ length: 5 }).map((_, i) => (
                        <Skeleton key={i} className="h-24 rounded-xl" />
                      ))}
                    </div>
                  ) : items.length === 0 ? (
                    <div className="flex h-full flex-col items-center justify-center p-6 text-center">
                      <MapPin className="h-10 w-10 text-slate-300" />
                      <p className="mt-3 text-sm font-bold text-[#153D3A]">لا توجد زيارات ضمن هذه الفلاتر</p>
                      <p className="mt-1 text-xs text-slate-500">
                        جرّب توسيع الفترة الزمنية أو مسح فلاتر المدينة والحي.
                      </p>
                      {hasActiveFilters && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={resetAllFilters}
                          className="mt-4 text-xs"
                        >
                          إعادة ضبط الفلاتر
                        </Button>
                      )}
                    </div>
                  ) : (
                    items.map(visit => {
                      const color = getRepresentativeColor(visit.representativeId);
                      const isSelected = visit.id === selectedVisitId;
                      const locationLabel = [visit.city, visit.district].filter(Boolean).join(" — ");

                      return (
                        <div
                          key={visit.id}
                          onClick={() => setSelectedVisitId(visit.id)}
                          className={`group cursor-pointer rounded-xl p-3 transition-colors ${
                            isSelected
                              ? "bg-[#E5F3EF] ring-1 ring-[#0D756B]"
                              : "hover:bg-slate-50"
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <span
                                className="mt-0.5 h-3 w-3 shrink-0 rounded-full ring-2 ring-white shadow-sm"
                                style={{ backgroundColor: color }}
                              />
                              <h3 className="text-sm font-extrabold text-[#153D3A] line-clamp-1">
                                {visit.clientName}
                              </h3>
                            </div>
                            <Badge
                              variant="secondary"
                              className="shrink-0 bg-white/90 text-[10px] font-bold text-[#0D625B]"
                            >
                              {purposeLabels[visit.visitPurpose]}
                            </Badge>
                          </div>

                          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
                            <span className="font-semibold">
                              👤 {visit.representativeName || visit.representativeOpenId}
                            </span>
                            {locationLabel && (
                              <span className="font-bold text-[#0D756B]">📍 {locationLabel}</span>
                            )}
                          </div>

                          <p className="mt-1 line-clamp-1 text-xs text-slate-500" title={visit.address}>
                            {visit.address}
                          </p>

                          <div className="mt-2 flex items-center justify-between text-[11px] text-slate-400">
                            <span>{formatDateTime(visit.visitedAt)}</span>
                            <Link
                              href={`/manager/reports/${visit.id}`}
                              onClick={e => e.stopPropagation()}
                              className="inline-flex items-center gap-1 font-bold text-[#0D756B] hover:underline"
                            >
                              <span>التقرير</span>
                              <ExternalLink className="h-3 w-3" />
                            </Link>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </Card>
            )}
          </div>
        )}
      </div>
    </DashboardLayout>
  );
}
