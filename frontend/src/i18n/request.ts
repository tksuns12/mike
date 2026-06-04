import { getRequestConfig } from "next-intl/server";
import { cookies, headers } from "next/headers";
import { isLocale, LOCALE_COOKIE, matchLocale, type Locale } from "./config";

/**
 * Resolves the active locale per request and loads the matching message
 * catalog. The explicit `NEXT_LOCALE` cookie always wins; otherwise (first-time
 * visitors) the locale is negotiated from the `Accept-Language` header, falling
 * back to the default locale. Wired into Next.js via `createNextIntlPlugin` in
 * `next.config.ts`.
 */
export default getRequestConfig(async () => {
    const cookieStore = await cookies();
    const cookieLocale = cookieStore.get(LOCALE_COOKIE)?.value;

    let locale: Locale;
    if (isLocale(cookieLocale)) {
        locale = cookieLocale;
    } else {
        const headerStore = await headers();
        locale = matchLocale(headerStore.get("accept-language"));
    }

    return {
        locale,
        messages: (await import(`../../messages/${locale}.json`)).default,
    };
});
