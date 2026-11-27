// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  mutate: vi.fn(),
  onSuccess: null as null | ((result: { id: number }) => void),
  resolvedLocation: {
    city: "الرياض",
    district: "العليا",
    formattedAddress: "الرياض، حي العليا، طريق الملك فهد",
  } as { city: string | null; district: string | null; formattedAddress: string | null } | undefined,
}));

vi.mock("@/lib/trpc", () => ({
  trpc: {
    visits: {
      create: {
        useMutation: (options: { onSuccess: (result: { id: number }) => void }) => {
          mocks.onSuccess = options.onSuccess;
          return { mutate: mocks.mutate, isPending: false };
        },
      },
      resolveLocation: {
        useQuery: () => ({ data: mocks.resolvedLocation, isFetching: false }),
      },
    },
    clients: {
      search: {
        useQuery: () => ({ data: [], isLoading: false }),
      },
    },
  },
}));

vi.mock("@/components/DashboardLayout", () => ({ default: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));
vi.mock("wouter", () => ({ useLocation: () => ["/reports/new", vi.fn()] }));

import VisitForm from "./VisitForm";

describe("VisitForm submission and UX enhancements", () => {
  beforeEach(() => {
    mocks.mutate.mockReset();
    mocks.onSuccess = null;
    mocks.resolvedLocation = {
      city: "الرياض",
      district: "العليا",
      formattedAddress: "الرياض، حي العليا، طريق الملك فهد",
    };
    Object.defineProperty(navigator, "geolocation", {
      configurable: true,
      value: {
        getCurrentPosition: (success: PositionCallback) =>
          success({ coords: { latitude: 24.7136, longitude: 46.6753, accuracy: 12 } } as GeolocationPosition),
      },
    });
  });

  it("auto-fills city/district from GPS, supports quick purpose pills & snippets, and submits cleanly", async () => {
    render(<VisitForm />);

    // Auto-filled city & district from resolvedLocation
    await waitFor(() => {
      expect((screen.getByLabelText("المدينة") as HTMLInputElement).value).toBe("الرياض");
      expect((screen.getByLabelText("الحي") as HTMLInputElement).value).toBe("العليا");
    });

    // Apply suggested address with one click
    fireEvent.click(screen.getByRole("button", { name: "تعبئة من موقعي" }));
    expect((screen.getByLabelText("العنوان") as HTMLTextAreaElement).value).toBe("الرياض، حي العليا، طريق الملك فهد");

    // Select visit purpose via one-tap pill button
    fireEvent.click(screen.getByRole("radio", { name: "متابعة زيارة" }));

    // Fill client & contact fields
    fireEvent.change(screen.getByLabelText("اسم العميل"), { target: { value: "شركة المثال" } });
    fireEvent.change(screen.getByLabelText("اسم الموظف"), { target: { value: "أحمد" } });
    fireEvent.change(screen.getByLabelText("دور الموظف"), { target: { value: "مدير المشتريات" } });
    fireEvent.change(screen.getByLabelText("رقم الهاتف"), { target: { value: "+966500000000" } });

    // Insert report content using a quick snippet chip
    fireEvent.click(screen.getByRole("button", { name: "تم طلب عرض سعر" }));
    expect(
      (screen.getByPlaceholderText("اذكر ما تم خلال الزيارة، ملاحظات العميل، الخطوات التالية وأي تفاصيل مهمة...") as HTMLTextAreaElement)
        .value,
    ).toContain("تم طلب عرض سعر");

    const form = document.querySelector("form");
    if (!form) throw new Error("نموذج الزيارة غير متاح للاختبار");
    fireEvent.submit(form);

    await waitFor(() => expect(mocks.mutate).toHaveBeenCalledOnce());
    expect(mocks.mutate).toHaveBeenCalledWith(
      expect.objectContaining({
        clientName: "شركة المثال",
        city: "الرياض",
        district: "العليا",
        visitPurpose: "follow_up",
      }),
    );

    mocks.onSuccess?.({ id: 91 });

    await waitFor(() => expect(screen.getByText("تم إرسال تقرير الزيارة")).toBeTruthy());
    expect(screen.getByText("رقم التقرير #91")).toBeTruthy();
  });

  it("displays a warning banner when GPS accuracy is weak (> 200m)", async () => {
    Object.defineProperty(navigator, "geolocation", {
      configurable: true,
      value: {
        getCurrentPosition: (success: PositionCallback) =>
          success({ coords: { latitude: 24.7136, longitude: 46.6753, accuracy: 350 } } as GeolocationPosition),
      },
    });

    render(<VisitForm />);

    await waitFor(() => {
      expect(screen.getByText(/دقة ضعيفة \(350 م\)/)).toBeTruthy();
      expect(screen.getByText(/دقة الموقع الحالي ضعيفة نسبياً/)).toBeTruthy();
    });
  });
});
