import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearGeocodeCache,
  extractCityAndDistrict,
  extractLocationDetails,
  parseCityDistrictFromAddress,
  reverseGeocodeDetails,
  reverseGeocodeLocation,
} from "./_core/geocoding";

describe("geocoding helpers", () => {
  beforeEach(() => {
    clearGeocodeCache();
  });

  it("extracts and normalizes Arabic city and district from Nominatim response", () => {
    const result = extractCityAndDistrict({
      city: "مدينة الرياض",
      suburb: "حي العليا",
      state: "منطقة الرياض",
    });
    expect(result).toEqual({ city: "الرياض", district: "العليا" });
  });

  it("falls back through city/municipality/town hierarchy and avoids duplicating city as district", () => {
    const result = extractCityAndDistrict({
      town: "الخبر",
      neighbourhood: "الخبر",
    });
    expect(result).toEqual({ city: "الخبر", district: null });
  });

  it("parses city and district cleanly from Arabic free-text addresses", () => {
    expect(parseCityDistrictFromAddress("الرياض، حي النرجس، طريق أنس بن مالك")).toEqual({
      city: "الرياض",
      district: "النرجس",
    });

    expect(parseCityDistrictFromAddress("جدة - الحمراء - شارع فلسطين")).toEqual({
      city: "جدة",
      district: "الحمراء",
    });
  });

  it("caches reverse geocode responses by rounded coordinates", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        address: {
          city: "جدة",
          suburb: "حي الشاطئ",
        },
      }),
    });

    const first = await reverseGeocodeLocation(21.54331, 39.17281, null, {
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    const second = await reverseGeocodeLocation(21.54334, 39.17284, null, {
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(first).toEqual({ city: "جدة", district: "الشاطئ" });
    expect(second).toEqual({ city: "جدة", district: "الشاطئ" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("gracefully falls back to address parsing when reverse geocode fails", async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error("Network error"));

    const result = await reverseGeocodeLocation(26.4207, 50.0888, "الدمام، حي الشاطئ الغربي", {
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(result).toEqual({ city: "الدمام", district: "الشاطئ الغربي" });
  });

  it("extracts formatted Arabic location details with road for VisitForm autofill", async () => {
    expect(
      extractLocationDetails({
        city: "مدينة الرياض",
        suburb: "حي العليا",
        road: "طريق الملك فهد",
      }),
    ).toEqual({
      city: "الرياض",
      district: "العليا",
      formattedAddress: "الرياض، حي العليا، طريق الملك فهد",
    });

    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        address: {
          city: "الرياض",
          suburb: "حي النرجس",
          road: "طريق أنس بن مالك",
        },
      }),
    });

    const details = await reverseGeocodeDetails(24.8123, 46.6321, {
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(details).toEqual({
      city: "الرياض",
      district: "النرجس",
      formattedAddress: "الرياض، حي النرجس، طريق أنس بن مالك",
    });
  });
});
