import DashboardLayout from "@/components/DashboardLayout";
import CameraCapture from "@/components/CameraCapture";
import PhotoLightbox from "@/components/PhotoLightbox";
import SubmissionSuccessDialog from "@/components/SubmissionSuccessDialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { trpc } from "@/lib/trpc";
import {
  clearVisitDraft,
  enqueuePendingVisit,
  loadVisitDraft,
  saveVisitDraft,
} from "@/lib/visitOfflineQueue";
import { formatShortDate, purposeLabels } from "@/lib/visits";
import { representativeNavigation } from "@/lib/navigation";
import {
  AlertTriangle,
  Building2,
  Camera,
  CheckCircle2,
  Clock3,
  FileText,
  ImagePlus,
  Loader2,
  LocateFixed,
  MapPin,
  MoreHorizontal,
  Navigation,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
} from "lucide-react";
import React, { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { useLocation } from "wouter";

type PositionState = { latitude: number; longitude: number; accuracy: number } | null;

const initialForm = {
  clientName: "",
  employeeName: "",
  employeeRole: "",
  phone: "",
  address: "",
  city: "",
  district: "",
  visitPurpose: "quote" as keyof typeof purposeLabels,
  report: "",
};

const PURPOSE_OPTIONS: Array<{
  value: keyof typeof purposeLabels;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { value: "quote", label: purposeLabels.quote, icon: FileText },
  { value: "follow_up", label: purposeLabels.follow_up, icon: RefreshCw },
  { value: "complaint_follow_up", label: purposeLabels.complaint_follow_up, icon: AlertTriangle },
  { value: "other", label: purposeLabels.other, icon: MoreHorizontal },
];

const QUICK_REPORT_SNIPPETS = [
  "تم طلب عرض سعر",
  "تم تسليم الكتالوج والتعريف بالمنتجات",
  "العميل غير متواجد — يُعاد التواصل",
  "تمت متابعة الطلب السابق بنجاح",
  "طلب موعد لاحق مع الإدارة",
] as const;

function getAccuracyMeta(accuracy: number) {
  const meters = Math.round(accuracy);
  if (meters <= 50) {
    return {
      level: "good" as const,
      text: `دقة ممتازة (${meters} م)`,
      badgeClass: "border-0 bg-[#D8FFB6] text-[#0B4C46]",
    };
  }
  if (meters <= 200) {
    return {
      level: "medium" as const,
      text: `دقة متوسطة (${meters} م)`,
      badgeClass: "border-0 bg-amber-200 text-amber-950",
    };
  }
  return {
    level: "weak" as const,
    text: `دقة ضعيفة (${meters} م)`,
    badgeClass: "border-0 bg-orange-200 text-orange-950",
  };
}

function getDevelopmentPreviewPhotos() {
  if (!import.meta.env.DEV) return [];
  const requestedCount = Number(new URLSearchParams(window.location.search).get("photo-preview"));
  const count = Number.isFinite(requestedCount) ? Math.min(Math.max(Math.floor(requestedCount), 0), 5) : 0;
  const colors = [["#DDF3EE", "#0D625B"], ["#E9E3FB", "#5B4A9E"], ["#FFF0CF", "#966413"], ["#DFF1E2", "#386D4A"], ["#FCE3E9", "#A74760"]];
  return Array.from({ length: count }, (_, index) => {
    const [background, foreground] = colors[index] ?? colors[0];
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400"><rect width="400" height="400" fill="${background}"/><circle cx="200" cy="158" r="56" fill="${foreground}" opacity=".18"/><path d="M160 210l30-34 24 23 29-35 41 46v50H116v-28l44-22z" fill="${foreground}" opacity=".8"/><text x="200" y="328" text-anchor="middle" font-family="Arial" font-size="24" font-weight="700" fill="${foreground}">معاينة ${index + 1}</text></svg>`;
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  });
}

function getDevelopmentSuccessPreview() {
  if (!import.meta.env.DEV) return null;
  const previewId = Number(new URLSearchParams(window.location.search).get("success-preview"));
  return Number.isInteger(previewId) && previewId > 0 ? previewId : null;
}

function getDevicePosition() {
  return new Promise<PositionState>((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error("هذا الجهاز لا يدعم تحديد الموقع."));
    navigator.geolocation.getCurrentPosition(
      position => resolve({ latitude: position.coords.latitude, longitude: position.coords.longitude, accuracy: position.coords.accuracy }),
      error => {
        if (error.code === 1) {
          reject(new Error("تم رفض صلاحية الموقع. فعّل إذن الموقع من إعدادات المتصفح."));
        } else {
          reject(new Error("تعذر التقاط إحداثية GPS الحالية. حاول في مكان مفتوح."));
        }
      },
      { enableHighAccuracy: true, maximumAge: 60_000, timeout: 15000 },
    );
  });
}

function isNetworkFailure(error: unknown): boolean {
  if (typeof navigator !== "undefined" && !navigator.onLine) return true;
  if (error && typeof error === "object") {
    const maybeErr = error as { data?: { code?: string }; message?: string };
    // Server business errors (BAD_REQUEST, UNAUTHORIZED, FORBIDDEN) should NOT be queued offline
    if (maybeErr.data?.code) return false;
    const msg = (maybeErr.message || "").toLowerCase();
    return (
      msg.includes("failed to fetch") ||
      msg.includes("network") ||
      msg.includes("load failed") ||
      msg.includes("fetch")
    );
  }
  return false;
}

export default function VisitForm() {
  const [, setLocation] = useLocation();
  const [form, setForm] = useState(initialForm);
  const [position, setPosition] = useState<PositionState>(null);
  const [locating, setLocating] = useState(false);
  const [photos, setPhotos] = useState<string[]>(getDevelopmentPreviewPhotos);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [previewIndex, setPreviewIndex] = useState<number | null>(null);
  const [submittedVisitId, setSubmittedVisitId] = useState<number | null>(getDevelopmentSuccessPreview);
  const [previewTime, setPreviewTime] = useState(() => new Date());
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [autofilledClient, setAutofilledClient] = useState<string | null>(null);
  const [gpsAutofilledMeta, setGpsAutofilledMeta] = useState(false);

  const dirtyRef = useRef(false);
  const cityManuallyEditedRef = useRef(false);
  const districtManuallyEditedRef = useRef(false);

  const lastPayloadRef = useRef<{
    clientName: string;
    employeeName: string;
    employeeRole: string;
    phone: string;
    address: string;
    city?: string;
    district?: string;
    visitPurpose: keyof typeof purposeLabels;
    report: string;
    latitude: number;
    longitude: number;
    locationAccuracy: number | null;
    photos: string[];
  } | null>(null);

  const { data: clientSuggestions, isLoading: searchingClients } = trpc.clients.search.useQuery(
    { query: form.clientName },
    { enabled: form.clientName.trim().length >= 1 && showSuggestions },
  );

  // Resolve readable City / District / Address from GPS coordinates
  const roundedLat = position ? Number(position.latitude.toFixed(4)) : 0;
  const roundedLng = position ? Number(position.longitude.toFixed(4)) : 0;
  const { data: resolvedLocation, isFetching: resolvingLocation } = trpc.visits.resolveLocation.useQuery(
    { latitude: roundedLat, longitude: roundedLng },
    {
      enabled: Boolean(position),
      staleTime: 5 * 60_000,
      retry: false,
    },
  );

  // Auto-fill city & district once from GPS unless rep manually edited them
  useEffect(() => {
    if (!resolvedLocation) return;
    const nextCity = resolvedLocation.city;
    const nextDistrict = resolvedLocation.district;
    if (!nextCity && !nextDistrict) return;

    setForm(prev => {
      const shouldFillCity = Boolean(nextCity) && !cityManuallyEditedRef.current && !prev.city.trim();
      const shouldFillDistrict = Boolean(nextDistrict) && !districtManuallyEditedRef.current && !prev.district.trim();
      if (!shouldFillCity && !shouldFillDistrict) return prev;
      setGpsAutofilledMeta(true);
      return {
        ...prev,
        city: shouldFillCity ? nextCity ?? "" : prev.city,
        district: shouldFillDistrict ? nextDistrict ?? "" : prev.district,
      };
    });
  }, [resolvedLocation]);

  const createVisit = trpc.visits.create.useMutation({
    onSuccess: result => {
      void clearVisitDraft();
      setSubmittedVisitId(result.id);
    },
    onError: async error => {
      if (isNetworkFailure(error) && lastPayloadRef.current) {
        const queued = await enqueuePendingVisit(lastPayloadRef.current);
        if (queued) {
          await clearVisitDraft();
          toast.warning("انقطع الاتصال بالشبكة؛ حُفظ التقرير محلياً على جهازك للمزامنة التلقائية.");
          setLocation("/reports");
          return;
        }
      }
      toast.error(error.message || "تعذر إرسال التقرير.");
    },
  });

  // Load saved draft on mount if user hasn't started typing yet
  useEffect(() => {
    let active = true;
    void loadVisitDraft().then(draft => {
      if (!active || !draft || dirtyRef.current) return;
      const hasContent =
        draft.clientName || draft.address || draft.employeeName || draft.report || draft.photos.length > 0;
      if (!hasContent) return;
      setForm({
        clientName: draft.clientName,
        employeeName: draft.employeeName,
        employeeRole: draft.employeeRole,
        phone: draft.phone,
        address: draft.address,
        city: draft.city ?? "",
        district: draft.district ?? "",
        visitPurpose: draft.visitPurpose,
        report: draft.report,
      });
      if (draft.photos.length > 0) {
        setPhotos(draft.photos);
      }
      toast.info("تم استرجاع مسودة التقرير غير المكتملة تلقائياً.");
    });
    return () => {
      active = false;
    };
  }, []);

  // Auto-save draft changes with debounce
  useEffect(() => {
    if (submittedVisitId !== null) return;
    const hasContent =
      form.clientName || form.address || form.employeeName || form.report || photos.length > 0;
    if (!hasContent) return;
    const timer = window.setTimeout(() => {
      void saveVisitDraft({ ...form, photos });
    }, 500);
    return () => window.clearTimeout(timer);
  }, [form, photos, submittedVisitId]);

  const locate = useCallback(async (silent = false) => {
    setLocating(true);
    try {
      const current = await getDevicePosition();
      setPosition(current);
      if (!silent) toast.success("تم تحديث موقع الزيارة.");
      return current;
    } catch (error) {
      if (!silent) {
        toast.error(error instanceof Error ? error.message : "تعذر التقاط الموقع. تحقق من صلاحية الموقع.");
      }
      return null;
    } finally {
      setLocating(false);
    }
  }, []);

  useEffect(() => {
    void locate(true);
  }, [locate]);

  useEffect(() => {
    const timer = window.setInterval(() => setPreviewTime(new Date()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  function updateForm<K extends keyof typeof initialForm>(key: K, value: (typeof initialForm)[K]) {
    dirtyRef.current = true;
    if (key === "city") {
      cityManuallyEditedRef.current = true;
      setGpsAutofilledMeta(false);
    }
    if (key === "district") {
      districtManuallyEditedRef.current = true;
      setGpsAutofilledMeta(false);
    }
    setForm(prev => ({ ...prev, [key]: value }));
  }

  function applySuggestedAddress() {
    if (!resolvedLocation?.formattedAddress) return;
    dirtyRef.current = true;
    setForm(prev => ({
      ...prev,
      address: resolvedLocation.formattedAddress || prev.address,
      city: resolvedLocation.city || prev.city,
      district: resolvedLocation.district || prev.district,
    }));
    toast.success("تمت تعبئة العنوان من موقعك الحالي.");
  }

  function appendQuickSnippet(snippet: string) {
    dirtyRef.current = true;
    setForm(prev => {
      const current = prev.report.trim();
      if (current.includes(snippet)) return prev;
      const nextReport = current ? `${current}\n• ${snippet}` : snippet;
      return { ...prev, report: nextReport };
    });
  }

  function validateFormFields(): string | null {
    if (form.clientName.trim().length < 2) return "اسم العميل يجب ألا يقل عن حرفين.";
    if (form.address.trim().length < 5) return "يرجى كتابة عنوان الزيارة بشكل واضح (5 أحرف فأكثر).";
    if (form.employeeName.trim().length < 2) return "اسم الموظف يجب ألا يقل عن حرفين.";
    if (form.employeeRole.trim().length < 2) return "دور الموظف يجب ألا يقل عن حرفين.";
    if (form.phone.trim().length < 6) return "يرجى إدخال رقم هاتف صالح (6 خانات فأكثر).";
    if (form.report.trim().length < 10) return "يرجى كتابة ملخص واضح للتقرير (10 أحرف فأكثر).";
    return null;
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const validationError = validateFormFields();
    if (validationError) {
      toast.error(validationError);
      return;
    }

    const refreshedPosition = await locate(true);
    const effectivePosition = refreshedPosition ?? position;
    if (!effectivePosition) {
      toast.error("يجب السماح بالوصول للموقع عند إرسال التقرير.");
      return;
    }

    const payload = {
      clientName: form.clientName,
      employeeName: form.employeeName,
      employeeRole: form.employeeRole,
      phone: form.phone,
      address: form.address,
      city: form.city.trim() || undefined,
      district: form.district.trim() || undefined,
      visitPurpose: form.visitPurpose,
      report: form.report,
      latitude: effectivePosition.latitude,
      longitude: effectivePosition.longitude,
      locationAccuracy: effectivePosition.accuracy,
      photos,
    };
    lastPayloadRef.current = payload;

    if (typeof navigator !== "undefined" && !navigator.onLine) {
      const queued = await enqueuePendingVisit(payload);
      if (queued) {
        await clearVisitDraft();
        toast.warning("أنت غير متصل بالإنترنت؛ حُفظ التقرير محلياً وسيتم إرساله فور عودة الاتصال.");
        setLocation("/reports");
        return;
      }
    }

    createVisit.mutate(payload);
  }

  function handleSelectClient(client: {
    name: string;
    address: string;
    contactPerson: string | null;
    contactRole: string | null;
    phone: string;
  }) {
    dirtyRef.current = true;
    setForm(prev => ({
      ...prev,
      clientName: client.name,
      address: client.address,
      employeeName: client.contactPerson || prev.employeeName,
      employeeRole: client.contactRole || prev.employeeRole,
      phone: client.phone || prev.phone,
    }));
    setAutofilledClient(client.name);
    setShowSuggestions(false);
    toast.success(`تم ملء بيانات (${client.name}) تلقائيًا من سجل العملاء.`);
  }

  const viewSubmittedReport = () => {
    if (submittedVisitId) setLocation(`/reports/${submittedVisitId}`);
  };

  const accuracyMeta = position ? getAccuracyMeta(position.accuracy) : null;
  const readableLocation = [resolvedLocation?.city, resolvedLocation?.district ? `حي ${resolvedLocation.district}` : null]
    .filter(Boolean)
    .join(" — ");

  const locationDisplayValue = readableLocation
    ? readableLocation
    : position
      ? `${position.latitude.toFixed(5)}, ${position.longitude.toFixed(5)}`
      : "بانتظار سماح الموقع";

  return (
    <DashboardLayout title="تقرير زيارة جديد" subtitle="أدخل تفاصيل الزيارة ثم أرسلها من موقعك" navigation={representativeNavigation}>
      <SubmissionSuccessDialog open={submittedVisitId !== null} reportId={submittedVisitId} onViewReport={viewSubmittedReport} />
      <form onSubmit={submit} className="mx-auto max-w-4xl space-y-5">
        {/* Verified Field Metadata & Smart GPS Quality Banner */}
        <Card className="overflow-hidden border-0 bg-[#104946] text-white shadow-[0_18px_45px_-28px_rgba(16,73,70,.6)]">
          <CardContent className="flex flex-col gap-4 p-5 md:p-6">
            <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
              <div>
                <div className="flex items-center gap-2">
                  <MapPin className="h-5 w-5 text-[#D8FFB6]" />
                  <h2 className="font-bold">بيانات ميدانية موثّقة</h2>
                </div>
                <p className="mt-1.5 text-sm leading-6 text-white/65">
                  يُحدَّد موقعك وتوقيت الزيارة تلقائياً وتُعرض في خريطة المتابعة الإدارية.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Badge className={accuracyMeta ? accuracyMeta.badgeClass : "border-0 bg-white/15 text-white"}>
                  {accuracyMeta ? (
                    accuracyMeta.level === "weak" ? (
                      <AlertTriangle className="ml-1 h-3.5 w-3.5" />
                    ) : (
                      <CheckCircle2 className="ml-1 h-3.5 w-3.5" />
                    )
                  ) : (
                    <LocateFixed className="ml-1 h-3.5 w-3.5" />
                  )}
                  {accuracyMeta ? accuracyMeta.text : "جارٍ التحقق من الموقع"}
                </Badge>
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => void locate()}
                  disabled={locating}
                  className="border border-white/15 text-white hover:bg-white/10 hover:text-white"
                >
                  {locating ? <Loader2 className="ml-2 h-4 w-4 animate-spin" /> : <LocateFixed className="ml-2 h-4 w-4" />}
                  تحديث
                </Button>
              </div>
            </div>

            {accuracyMeta?.level === "weak" && (
              <div className="flex items-center gap-2.5 rounded-xl border border-orange-300/40 bg-orange-500/20 px-3.5 py-2.5 text-xs font-medium text-orange-100">
                <AlertTriangle className="h-4 w-4 shrink-0 text-orange-200" />
                <span>
                  دقة الموقع الحالي ضعيفة نسبياً — يُفضل الضغط على «تحديث» قرب نافذة أو في مكان مفتوح لظهور الزيارة في موقعها الدقيق على الخريطة.
                </span>
              </div>
            )}

            <div className="grid gap-3 md:grid-cols-3">
              <div className="space-y-1">
                <Label className="text-xs text-white/65">التاريخ النظامي</Label>
                <Input
                  readOnly
                  value={formatShortDate(previewTime)}
                  className="h-10 border-white/10 bg-white/10 text-white placeholder:text-white/50 focus-visible:ring-[#D8FFB6]"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs text-white/65">الوقت النظامي</Label>
                <Input
                  readOnly
                  value={previewTime.toLocaleTimeString("ar-SA", { hour: "2-digit", minute: "2-digit" })}
                  className="h-10 border-white/10 bg-white/10 text-white placeholder:text-white/50 focus-visible:ring-[#D8FFB6]"
                />
              </div>
              <div className="space-y-1">
                <Label className="flex items-center justify-between text-xs text-white/65">
                  <span>الموقع الحالي</span>
                  {resolvingLocation && <Loader2 className="h-3 w-3 animate-spin text-[#D8FFB6]" />}
                </Label>
                <Input
                  readOnly
                  value={locationDisplayValue}
                  className="h-10 border-white/10 bg-white/10 text-white placeholder:text-white/50 focus-visible:ring-[#D8FFB6]"
                />
              </div>
            </div>
          </CardContent>
        </Card>

        <section className="grid gap-5 lg:grid-cols-2">
          {/* Section 1: Client & Location */}
          <Card className="border-[#DCE8E5] shadow-sm">
            <CardContent className="space-y-5 p-5 md:p-6">
              <div>
                <p className="text-xs font-bold tracking-[.13em] text-[#35766E]">١ — جهة الزيارة</p>
                <h2 className="mt-1 text-lg font-extrabold text-[#153D3A]">بيانات العميل والموقع</h2>
              </div>

              <div className="relative space-y-2">
                <div className="flex items-center justify-between">
                  <Label htmlFor="clientName">اسم العميل</Label>
                  {autofilledClient && form.clientName === autofilledClient && (
                    <Badge className="gap-1 border-emerald-200 bg-emerald-50 text-[11px] font-normal text-emerald-700">
                      <Sparkles className="h-3 w-3 text-emerald-600" />
                      تم التعبئة من السجل
                    </Badge>
                  )}
                </div>
                <div className="relative">
                  <Input
                    id="clientName"
                    value={form.clientName}
                    onChange={e => {
                      updateForm("clientName", e.target.value);
                      setShowSuggestions(true);
                      if (autofilledClient && e.target.value !== autofilledClient) {
                        setAutofilledClient(null);
                      }
                    }}
                    onFocus={() => {
                      if (form.clientName.trim().length >= 1) {
                        setShowSuggestions(true);
                      }
                    }}
                    onBlur={() => {
                      setTimeout(() => setShowSuggestions(false), 250);
                    }}
                    placeholder="اسم الشركة أو العميل (ابحث لاقتراح عميل سابق)"
                    autoComplete="off"
                    required
                  />
                  {searchingClients && (
                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400">
                      <Loader2 className="h-4 w-4 animate-spin" />
                    </span>
                  )}
                </div>

                {showSuggestions && clientSuggestions && clientSuggestions.length > 0 && (
                  <div className="absolute right-0 left-0 z-50 mt-1 max-h-60 overflow-y-auto rounded-xl border border-[#DCE8E5] bg-white p-1.5 shadow-xl">
                    <div className="px-2 py-1 text-[10px] font-bold tracking-wider text-[#35766E] uppercase">
                      عملاء سابقون مطابقون (اضغط للتعبئة التلقائية)
                    </div>
                    {clientSuggestions.map(client => (
                      <button
                        key={client.id}
                        type="button"
                        onMouseDown={e => {
                          e.preventDefault();
                          handleSelectClient(client);
                        }}
                        className="flex w-full cursor-pointer flex-col items-start gap-1 rounded-lg p-2.5 text-right text-slate-800 transition-colors hover:bg-[#E5F3EF]"
                      >
                        <div className="flex w-full items-center justify-between">
                          <span className="flex items-center gap-1.5 font-bold text-[#153D3A]">
                            <Building2 className="h-3.5 w-3.5 text-[#24746B]" />
                            {client.name}
                          </span>
                          <span className="font-mono text-xs text-slate-500" dir="ltr">
                            {client.phone}
                          </span>
                        </div>
                        <div className="flex w-full items-center justify-between text-xs text-slate-500">
                          <span className="max-w-[200px] truncate" title={client.address}>
                            📍 {client.address}
                          </span>
                          {client.contactPerson && (
                            <span className="text-slate-600">
                              👤 {client.contactPerson} {client.contactRole ? `(${client.contactRole})` : ""}
                            </span>
                          )}
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Auto-filled City & District (Editable) */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-600">المدينة والحي (تظهر في خريطة الإدارة)</span>
                  {gpsAutofilledMeta && (form.city || form.district) && (
                    <Badge className="gap-1 border-teal-200 bg-teal-50 text-[10px] font-bold text-teal-800">
                      <Navigation className="h-2.5 w-2.5" />
                      مُعبّأ من GPS
                    </Badge>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  <div className="space-y-1">
                    <Label htmlFor="city" className="text-xs text-slate-500">
                      المدينة
                    </Label>
                    <Input
                      id="city"
                      value={form.city}
                      onChange={e => updateForm("city", e.target.value)}
                      placeholder="مثال: الرياض"
                      className="h-9 text-sm"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="district" className="text-xs text-slate-500">
                      الحي
                    </Label>
                    <Input
                      id="district"
                      value={form.district}
                      onChange={e => updateForm("district", e.target.value)}
                      placeholder="مثال: العليا"
                      className="h-9 text-sm"
                    />
                  </div>
                </div>
              </div>

              {/* Address with One-Click Auto-Fill from GPS */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <Label htmlFor="address">العنوان</Label>
                  {resolvedLocation?.formattedAddress && (
                    <button
                      type="button"
                      onClick={applySuggestedAddress}
                      className="inline-flex items-center gap-1 rounded-lg bg-[#E5F3EF] px-2.5 py-1 text-[11px] font-bold text-[#0D625B] transition-colors hover:bg-[#D4ECE5]"
                    >
                      <Navigation className="h-3 w-3" />
                      <span>تعبئة من موقعي</span>
                    </button>
                  )}
                </div>
                <Textarea
                  id="address"
                  value={form.address}
                  onChange={e => updateForm("address", e.target.value)}
                  placeholder="المدينة، الحي، اسم الشارع أو وصف الموقع"
                  className="min-h-22 resize-none"
                  required
                />
              </div>

              {/* Enhancement 3: One-Tap Purpose Pills */}
              <div className="space-y-2">
                <Label>الغرض من الزيارة</Label>
                <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="الغرض من الزيارة">
                  {PURPOSE_OPTIONS.map(option => {
                    const Icon = option.icon;
                    const active = form.visitPurpose === option.value;
                    return (
                      <button
                        key={option.value}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        onClick={() => updateForm("visitPurpose", option.value)}
                        className={`flex items-center gap-2 rounded-xl border px-3 py-2.5 text-right text-xs font-bold transition-all ${
                          active
                            ? "border-[#104946] bg-[#104946] text-[#D8FFB6] shadow-sm"
                            : "border-[#DCE8E5] bg-white text-[#153D3A] hover:border-[#0D756B] hover:bg-[#F4FAF8]"
                        }`}
                      >
                        <Icon className={`h-4 w-4 shrink-0 ${active ? "text-[#D8FFB6]" : "text-[#0D756B]"}`} />
                        <span>{option.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Section 2: Contact */}
          <Card className="border-[#DCE8E5] shadow-sm">
            <CardContent className="space-y-5 p-5 md:p-6">
              <div>
                <p className="text-xs font-bold tracking-[.13em] text-[#35766E]">٢ — التواصل</p>
                <h2 className="mt-1 text-lg font-extrabold text-[#153D3A]">بيانات الموظف</h2>
              </div>
              <div className="space-y-2">
                <Label htmlFor="employeeName">اسم الموظف</Label>
                <Input
                  id="employeeName"
                  value={form.employeeName}
                  onChange={e => updateForm("employeeName", e.target.value)}
                  placeholder="اسم جهة الاتصال"
                  required
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="employeeRole">دور الموظف</Label>
                <Input
                  id="employeeRole"
                  value={form.employeeRole}
                  onChange={e => updateForm("employeeRole", e.target.value)}
                  placeholder="مثال: مدير المشتريات"
                  required
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="phone">رقم الهاتف</Label>
                <Input
                  id="phone"
                  dir="ltr"
                  inputMode="tel"
                  value={form.phone}
                  onChange={e => updateForm("phone", e.target.value)}
                  placeholder="+966 5X XXX XXXX"
                  required
                />
              </div>
            </CardContent>
          </Card>
        </section>

        {/* Section 3: Report Summary with Quick Snippets */}
        <Card className="border-[#DCE8E5] shadow-sm">
          <CardContent className="space-y-4 p-5 md:p-6">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-xs font-bold tracking-[.13em] text-[#35766E]">٣ — ملخص الزيارة</p>
                <h2 className="mt-1 text-lg font-extrabold text-[#153D3A]">تقرير الزيارة</h2>
              </div>
              <Clock3 className="h-5 w-5 text-[#78A7A0]" />
            </div>

            {/* Enhancement 5: One-Tap Quick Report Snippets */}
            <div className="space-y-1.5">
              <p className="text-xs font-semibold text-slate-500">إضافة سريعة للتقرير (اضغط للإدراج):</p>
              <div className="flex flex-wrap gap-1.5">
                {QUICK_REPORT_SNIPPETS.map(snippet => {
                  const alreadyUsed = form.report.includes(snippet);
                  return (
                    <button
                      key={snippet}
                      type="button"
                      onClick={() => appendQuickSnippet(snippet)}
                      className={`inline-flex items-center gap-1 rounded-full border px-3 py-1 text-xs font-bold transition-colors ${
                        alreadyUsed
                          ? "border-[#0D756B]/40 bg-[#E5F3EF] text-[#0D625B]"
                          : "border-[#DCE8E5] bg-[#FAFCFC] text-slate-700 hover:border-[#0D756B] hover:bg-[#E5F3EF] hover:text-[#153D3A]"
                      }`}
                    >
                      <Plus className="h-3 w-3" />
                      <span>{snippet}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <Textarea
              value={form.report}
              onChange={e => updateForm("report", e.target.value)}
              placeholder="اذكر ما تم خلال الزيارة، ملاحظات العميل، الخطوات التالية وأي تفاصيل مهمة..."
              className="min-h-40 resize-y leading-7"
              required
            />
          </CardContent>
        </Card>

        {/* Section 4: Integrated Camera Capture & Photos */}
        <Card className="border-[#DCE8E5] shadow-sm">
          <CardContent className="p-5 md:p-6">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="text-xs font-bold tracking-[.13em] text-[#35766E]">٤ — توثيق بصري</p>
                <h2 className="mt-1 text-lg font-extrabold text-[#153D3A]">صور الزيارة</h2>
                <p className="mt-1 text-sm text-slate-500">التقط صوراً ميدانية للموقع أو الملاحظات مباشرة (حتى ٥ صور).</p>
              </div>
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="inline-flex h-9 items-center rounded-full bg-[#EDF7F5] px-3 text-xs font-bold text-[#17675F]">
                  {photos.length}/٥ صور مرفقة
                </span>
                <CameraCapture
                  open={cameraOpen}
                  onOpenChange={setCameraOpen}
                  disabled={photos.length >= 5}
                  photos={photos}
                  onCapture={photo => {
                    dirtyRef.current = true;
                    setPhotos(current => [...current, photo]);
                  }}
                  onRemove={index => {
                    dirtyRef.current = true;
                    setPhotos(current => current.filter((_, photoIndex) => photoIndex !== index));
                  }}
                  triggerClassName="h-10 px-3.5"
                />
              </div>
            </div>

            {photos.length ? (
              <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-5">
                {photos.map((photo, index) => (
                  <div
                    key={`${index}-${photo.slice(-24)}`}
                    className="group relative overflow-hidden rounded-xl border border-[#DCE8E5] bg-[#F4F7F7]"
                  >
                    <button
                      type="button"
                      onClick={() => setPreviewIndex(index)}
                      className="block aspect-square w-full cursor-pointer focus:outline-none"
                      aria-label={`استعراض الصورة ${index + 1}`}
                    >
                      <img src={photo} alt={`صورة الزيارة ${index + 1}`} className="h-full w-full object-cover transition hover:scale-105" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        dirtyRef.current = true;
                        setPhotos(current => current.filter((_, photoIndex) => photoIndex !== index));
                      }}
                      className="absolute left-1.5 top-1.5 grid h-7 w-7 place-items-center rounded-lg bg-slate-950/70 text-white opacity-100 sm:opacity-0 sm:transition-opacity sm:group-hover:opacity-100"
                      aria-label={`حذف الصورة ${index + 1}`}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                    <span className="pointer-events-none absolute bottom-1.5 right-1.5 rounded-md bg-slate-950/65 px-1.5 py-0.5 text-[10px] font-bold text-white">
                      {index + 1}
                    </span>
                  </div>
                ))}
                {photos.length < 5 && (
                  <button
                    type="button"
                    onClick={() => setCameraOpen(true)}
                    className="flex aspect-square flex-col items-center justify-center gap-1.5 rounded-xl border-2 border-dashed border-[#C6DCD8] bg-[#FAFCFC] text-xs font-bold text-[#17675F] transition-colors hover:border-[#0D756B] hover:bg-[#EDF7F5]"
                  >
                    <Camera className="h-5 w-5" />
                    <span>إضافة صورة</span>
                  </button>
                )}
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setCameraOpen(true)}
                className="mt-5 flex w-full cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed border-[#C6DCD8] bg-[#FAFCFC] py-8 text-center transition-colors hover:border-[#0D756B] hover:bg-[#EDF7F5]/70"
              >
                <span className="grid h-12 w-12 place-items-center rounded-2xl bg-[#E5F3EF] text-[#0D625B]">
                  <ImagePlus className="h-6 w-6" />
                </span>
                <p className="mt-3 text-sm font-bold text-[#153D3A]">اضغط هنا لالتقاط صورة من الكاميرا</p>
                <p className="mt-1 text-xs text-slate-500">لا توجد صور مرفقة حتى الآن — يُسمح حتى ٥ صور مضغوطة تلقائياً</p>
              </button>
            )}
          </CardContent>
        </Card>

        {/* Clean Focused Submission Footer */}
        <section
          className="flex flex-col gap-4 rounded-2xl border border-[#DCE8E5] bg-[#F8FBFA] p-4 sm:flex-row sm:items-center sm:justify-between"
          aria-label="إجراءات إنهاء التقرير"
        >
          <div className="space-y-1">
            <h2 className="font-extrabold text-[#153D3A]">إنهاء وإرسال التقرير</h2>
            <p className="text-xs text-slate-500">
              {position
                ? `الموقع جاهز${form.city ? ` (${form.city}${form.district ? ` — ${form.district}` : ""})` : ""} • ${photos.length} صور مرفقة`
                : "بانتظار التقاط موقع الـ GPS لتوثيق الزيارة"}
            </p>
          </div>
          <Button
            type="submit"
            disabled={createVisit.isPending || locating}
            className="h-12 w-full bg-[#0D625B] px-8 text-base font-bold shadow-[0_12px_28px_-14px_rgba(13,98,91,.65)] hover:bg-[#094D48] sm:w-auto"
          >
            {createVisit.isPending ? <Loader2 className="ml-2 h-4 w-4 animate-spin" /> : <CheckCircle2 className="ml-2 h-4 w-4" />}
            {createVisit.isPending ? "جارٍ إرسال التقرير..." : "إرسال التقرير"}
          </Button>
        </section>
      </form>
      <PhotoLightbox
        photos={photos.map((p, i) => ({ url: p, title: `معاينة الصورة (${i + 1} من ${photos.length})` }))}
        initialIndex={previewIndex ?? 0}
        isOpen={previewIndex !== null}
        onClose={() => setPreviewIndex(null)}
      />
    </DashboardLayout>
  );
}
