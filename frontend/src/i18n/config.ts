/**
 * Central i18n configuration.
 *
 * To add a new language:
 *   1. Add its code to `locales` and a label to `localeLabels`.
 *   2. Drop a matching `messages/<locale>.json` file (same shape as `en.json`).
 * Everything else (request config, language switcher, cookie handling) reads
 * from here, so no other wiring is required.
 */
export const locales = ["en", "ko"] as const;

export type Locale = (typeof locales)[number];

export const defaultLocale: Locale = "en";

/** Cookie that stores the user's selected locale (read in `i18n/request.ts`). */
export const LOCALE_COOKIE = "NEXT_LOCALE";

/** Human-readable names shown in the language switcher. */
export const localeLabels: Record<Locale, string> = {
    en: "English",
    ko: "한국어",
};

export function isLocale(value: string | undefined | null): value is Locale {
    return value != null && (locales as readonly string[]).includes(value);
}

/**
 * Picks the best supported locale from an `Accept-Language` header value.
 * Honors q-weights and matches on the primary subtag (so `ko-KR` resolves to
 * `ko`), falling back to `defaultLocale` when nothing matches. Used by
 * `i18n/request.ts` for first-time visitors who have no `NEXT_LOCALE` cookie.
 */
export function matchLocale(acceptLanguage: string | undefined | null): Locale {
    if (!acceptLanguage) return defaultLocale;

    const ranked = acceptLanguage
        .split(",")
        .map((part) => {
            const [tag, ...params] = part.trim().split(";");
            const qParam = params.find((p) => p.trim().startsWith("q="));
            const quality = qParam
                ? Number.parseFloat(qParam.slice(qParam.indexOf("=") + 1))
                : 1;
            return {
                tag: tag.trim().toLowerCase(),
                quality: Number.isNaN(quality) ? 0 : quality,
            };
        })
        .filter((entry) => entry.tag.length > 0)
        .sort((a, b) => b.quality - a.quality);

    for (const { tag } of ranked) {
        const primary = tag.split("-")[0];
        const match = locales.find(
            (locale) => locale === tag || locale === primary
        );
        if (match) return match;
    }

    return defaultLocale;
}
