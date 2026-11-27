export type LocationMeta = {
  city: string | null;
  district: string | null;
};

export type LocationDetails = LocationMeta & {
  formattedAddress: string | null;
};

type NominatimAddress = {
  city?: string;
  town?: string;
  village?: string;
  municipality?: string;
  county?: string;
  state_district?: string;
  state?: string;
  suburb?: string;
  neighbourhood?: string;
  quarter?: string;
  city_district?: string;
  borough?: string;
  residential?: string;
  hamlet?: string;
  road?: string;
};

const MAX_CACHE_ENTRIES = 1000;
const geocodeCache = new Map<string, LocationMeta>();
const detailsCache = new Map<string, LocationDetails>();

function normalizeLabel(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const cleaned = value
    .replace(/^حي\s+/, "")
    .replace(/^مدينة\s+/, "")
    .replace(/^محافظة\s+/, "")
    .replace(/^منطقة\s+/, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned || cleaned.length < 2) return null;
  return cleaned.slice(0, 120);
}

export function extractCityAndDistrict(address?: NominatimAddress | null): LocationMeta {
  if (!address || typeof address !== "object") {
    return { city: null, district: null };
  }

  const city =
    normalizeLabel(address.city) ??
    normalizeLabel(address.town) ??
    normalizeLabel(address.municipality) ??
    normalizeLabel(address.village) ??
    normalizeLabel(address.county) ??
    normalizeLabel(address.state_district) ??
    normalizeLabel(address.state);

  const rawDistrict =
    normalizeLabel(address.suburb) ??
    normalizeLabel(address.neighbourhood) ??
    normalizeLabel(address.quarter) ??
    normalizeLabel(address.city_district) ??
    normalizeLabel(address.borough) ??
    normalizeLabel(address.residential) ??
    normalizeLabel(address.hamlet);

  // Avoid setting district identical to city
  const district = rawDistrict && rawDistrict !== city ? rawDistrict : null;

  return { city, district };
}

export function extractLocationDetails(address?: NominatimAddress | null): LocationDetails {
  const { city, district } = extractCityAndDistrict(address);
  const road =
    typeof address?.road === "string" && address.road.trim().length >= 2
      ? address.road.trim().slice(0, 120)
      : null;

  const segments: string[] = [];
  if (city) segments.push(city);
  if (district) segments.push(`حي ${district}`);
  if (road && road !== district && road !== city) segments.push(road);

  return {
    city,
    district,
    formattedAddress: segments.length > 0 ? segments.join("، ") : null,
  };
}

/**
 * Lightweight heuristic fallback to extract city/district from Arabic/English comma-separated addresses
 * (e.g. "الرياض، حي العليا، طريق الملك فهد" -> { city: "الرياض", district: "العليا" }).
 */
export function parseCityDistrictFromAddress(addressText?: string | null): LocationMeta {
  if (!addressText || typeof addressText !== "string") {
    return { city: null, district: null };
  }

  const parts = addressText
    .split(/[،,\-\n/]+/)
    .map(part => part.trim())
    .filter(Boolean);

  if (parts.length === 0) return { city: null, district: null };

  // Detect explicit "حي ..." segment anywhere in the address
  const explicitDistrictIndex = parts.findIndex(part => /^حي\s+/.test(part));
  const explicitCityIndex = parts.findIndex(part => /^مدينة\s+/.test(part));

  let city: string | null = null;
  let district: string | null = null;

  if (explicitCityIndex !== -1) {
    city = normalizeLabel(parts[explicitCityIndex]);
  }
  if (explicitDistrictIndex !== -1) {
    district = normalizeLabel(parts[explicitDistrictIndex]);
  }

  if (!city) {
    const candidateIndex = explicitDistrictIndex === 0 ? 1 : 0;
    const candidate = parts[candidateIndex];
    if (candidate && candidate.length <= 40 && !/^(شارع|طريق|مبنى|عمارة|بجوار|قرب)\s+/.test(candidate)) {
      city = normalizeLabel(candidate);
    }
  }

  if (!district && parts.length >= 2) {
    const candidate = parts[1];
    if (
      candidate &&
      candidate.length <= 45 &&
      !/^(شارع|طريق|مبنى|عمارة|بجوار|قرب|مقابل|خلف)\s+/.test(candidate)
    ) {
      const normalized = normalizeLabel(candidate);
      if (normalized && normalized !== city) {
        district = normalized;
      }
    }
  }

  return { city, district };
}

function getCacheKey(latitude: number, longitude: number): string {
  // ~110m precision grid so nearby visits share reverse-geocoded city/district cleanly
  return `${latitude.toFixed(3)},${longitude.toFixed(3)}`;
}

function setCachedLocation(key: string, value: LocationMeta) {
  if (geocodeCache.size >= MAX_CACHE_ENTRIES) {
    const firstKey = geocodeCache.keys().next().value;
    if (firstKey !== undefined) geocodeCache.delete(firstKey);
  }
  geocodeCache.set(key, value);
}

export function clearGeocodeCache() {
  geocodeCache.clear();
  detailsCache.clear();
}

function setCachedDetails(key: string, value: LocationDetails) {
  if (detailsCache.size >= MAX_CACHE_ENTRIES) {
    const firstKey = detailsCache.keys().next().value;
    if (firstKey !== undefined) detailsCache.delete(firstKey);
  }
  detailsCache.set(key, value);
}

export async function reverseGeocodeDetails(
  latitude: number,
  longitude: number,
  options?: { timeoutMs?: number; skipNetwork?: boolean; fetchImpl?: typeof fetch },
): Promise<LocationDetails> {
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
    return { city: null, district: null, formattedAddress: null };
  }

  const key = getCacheKey(latitude, longitude);
  const cached = detailsCache.get(key);
  if (cached) return cached;

  const shouldSkipNetwork =
    options?.skipNetwork ?? (process.env.NODE_ENV === "test" && !options?.fetchImpl);

  if (!shouldSkipNetwork) {
    const timeoutMs = options?.timeoutMs ?? 3000;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const fetchFn = options?.fetchImpl ?? globalThis.fetch;
      const url = new URL("https://nominatim.openstreetmap.org/reverse");
      url.searchParams.set("format", "jsonv2");
      url.searchParams.set("lat", latitude.toFixed(6));
      url.searchParams.set("lon", longitude.toFixed(6));
      url.searchParams.set("zoom", "18");
      url.searchParams.set("addressdetails", "1");
      url.searchParams.set("accept-language", "ar");

      const response = await fetchFn(url.toString(), {
        headers: {
          "User-Agent": "FieldVisitsTracker/1.0 (https://track.sindean.com)",
          "Accept-Language": "ar,en;q=0.5",
        },
        signal: controller.signal,
      });

      if (response.ok) {
        const data = (await response.json()) as { address?: NominatimAddress };
        const details = extractLocationDetails(data.address);
        if (details.city || details.district || details.formattedAddress) {
          setCachedDetails(key, details);
          setCachedLocation(key, { city: details.city, district: details.district });
          return details;
        }
      }
    } catch {
      // Fail-safe: never fail UI location preview if Nominatim is slow/unreachable
    } finally {
      clearTimeout(timer);
    }
  }

  return { city: null, district: null, formattedAddress: null };
}

export async function reverseGeocodeLocation(
  latitude: number,
  longitude: number,
  fallbackAddress?: string | null,
  options?: { timeoutMs?: number; skipNetwork?: boolean; fetchImpl?: typeof fetch },
): Promise<LocationMeta> {
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
    return parseCityDistrictFromAddress(fallbackAddress);
  }

  const key = getCacheKey(latitude, longitude);
  const cached = geocodeCache.get(key);
  if (cached) {
    return cached;
  }

  const shouldSkipNetwork =
    options?.skipNetwork ?? (process.env.NODE_ENV === "test" && !options?.fetchImpl);

  if (!shouldSkipNetwork) {
    const timeoutMs = options?.timeoutMs ?? 3000;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const fetchFn = options?.fetchImpl ?? globalThis.fetch;
      const url = new URL("https://nominatim.openstreetmap.org/reverse");
      url.searchParams.set("format", "jsonv2");
      url.searchParams.set("lat", latitude.toFixed(6));
      url.searchParams.set("lon", longitude.toFixed(6));
      url.searchParams.set("zoom", "16");
      url.searchParams.set("addressdetails", "1");
      url.searchParams.set("accept-language", "ar");

      const response = await fetchFn(url.toString(), {
        headers: {
          "User-Agent": "FieldVisitsTracker/1.0 (https://track.sindean.com)",
          "Accept-Language": "ar,en;q=0.5",
        },
        signal: controller.signal,
      });

      if (response.ok) {
        const data = (await response.json()) as { address?: NominatimAddress };
        const extracted = extractCityAndDistrict(data.address);
        if (extracted.city || extracted.district) {
          const fallback = parseCityDistrictFromAddress(fallbackAddress);
          const merged: LocationMeta = {
            city: extracted.city ?? fallback.city,
            district: extracted.district ?? fallback.district,
          };
          setCachedLocation(key, merged);
          return merged;
        }
      }
    } catch {
      // Fail-safe: never block visit creation when external geocoding fails or times out
    } finally {
      clearTimeout(timer);
    }
  }

  return parseCityDistrictFromAddress(fallbackAddress);
}
