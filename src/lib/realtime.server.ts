import { getGlobalNews } from "./global-news";
import { describeWeatherCode, type ParsedNewsItem } from "./realtime-parser";

async function fetchJsonWithTimeout<T>(url: string, timeoutMs = 4500): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { "User-Agent": "BuddyX/1.0 (+https://buddyx.app)" },
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchLiveWeather(location: string) {
  const cleanLoc = location.trim() || "Dhaka";
  type GeoRes = {
    results?: Array<{
      name: string;
      country?: string;
      admin1?: string;
      latitude: number;
      longitude: number;
      timezone?: string;
    }>;
  };
  const geo = await fetchJsonWithTimeout<GeoRes>(
    `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(cleanLoc)}&count=1&language=en&format=json`,
  );
  const place = geo?.results?.[0];
  if (!place) {
    return {
      found: false,
      location: cleanLoc,
      message: `Could not find weather coordinates for "${cleanLoc}".`,
    };
  }

  type ForecastRes = {
    current?: {
      time?: string;
      temperature_2m?: number;
      apparent_temperature?: number;
      relative_humidity_2m?: number;
      wind_speed_10m?: number;
      weather_code?: number;
    };
    daily?: {
      temperature_2m_max?: number[];
      temperature_2m_min?: number[];
      precipitation_probability_max?: number[];
    };
  };

  const forecast = await fetchJsonWithTimeout<ForecastRes>(
    `https://api.open-meteo.com/v1/forecast?latitude=${place.latitude}&longitude=${place.longitude}&current=temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m,weather_code&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto`,
  );

  if (!forecast?.current) {
    return {
      found: false,
      location: place.name,
      message: `Weather feed unavailable temporarily for ${place.name}.`,
    };
  }

  return {
    found: true,
    location: [place.name, place.admin1, place.country].filter(Boolean).join(", "),
    observedAt: forecast.current.time ?? new Date().toISOString(),
    condition: describeWeatherCode(forecast.current.weather_code),
    temperatureC: forecast.current.temperature_2m,
    feelsLikeC: forecast.current.apparent_temperature,
    humidityPercent: forecast.current.relative_humidity_2m,
    windKmh: forecast.current.wind_speed_10m,
    highC: forecast.daily?.temperature_2m_max?.[0],
    lowC: forecast.daily?.temperature_2m_min?.[0],
    rainChancePercent: forecast.daily?.precipitation_probability_max?.[0],
    source: "https://open-meteo.com/",
  };
}

export async function fetchLiveNews(
  query: string,
  limit = 6,
  region = "GLOBAL",
): Promise<{
  found: boolean;
  query: string;
  region: string;
  regionLabel: string;
  headlines: ParsedNewsItem[];
}> {
  const res = await getGlobalNews(region, query, Math.max(2, Math.ceil(limit / 2)));
  const headlines: ParsedNewsItem[] = res.articles.slice(0, limit).map((a) => ({
    title: a.title,
    url: a.link,
    source: a.source,
    publishedAt: a.pubDate,
  }));
  return {
    found: headlines.length > 0,
    query: res.query,
    region: res.region,
    regionLabel: res.regionLabel,
    headlines,
  };
}
