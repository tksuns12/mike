#!/usr/bin/env node
/**
 * Verifies that every non-English message catalog mirrors `en.json` key-for-key.
 *
 * `en.json` is the source of truth: `src/types/next-intl.d.ts` binds the
 * TypeScript message types to it, but the per-locale catalogs are loaded by a
 * runtime dynamic import in `i18n/request.ts`, so a missing/extra key in a
 * translated file is NOT caught by `tsc`. This script closes that gap.
 *
 * Exits non-zero (and prints the offending keys) on any mismatch.
 *
 * Usage: node scripts/check-locale-parity.mjs
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const messagesDir = join(here, "..", "messages");

const REFERENCE_LOCALE = "en";
const TARGET_LOCALES = ["ko"];

/** Collects the dotted key paths of every leaf value in a message object. */
function flattenKeys(value, prefix = "") {
    const keys = [];
    for (const [key, child] of Object.entries(value)) {
        const path = prefix ? `${prefix}.${key}` : key;
        if (child && typeof child === "object" && !Array.isArray(child)) {
            keys.push(...flattenKeys(child, path));
        } else {
            keys.push(path);
        }
    }
    return keys;
}

function loadCatalog(locale) {
    const file = join(messagesDir, `${locale}.json`);
    return JSON.parse(readFileSync(file, "utf8"));
}

const referenceKeys = new Set(flattenKeys(loadCatalog(REFERENCE_LOCALE)));
let failed = false;

for (const locale of TARGET_LOCALES) {
    const targetKeys = new Set(flattenKeys(loadCatalog(locale)));
    const missing = [...referenceKeys].filter((key) => !targetKeys.has(key));
    const extra = [...targetKeys].filter((key) => !referenceKeys.has(key));

    if (missing.length === 0 && extra.length === 0) {
        console.log(
            `✓ ${locale}.json — ${targetKeys.size} keys match ${REFERENCE_LOCALE}.json`
        );
        continue;
    }

    failed = true;
    console.error(`✗ ${locale}.json does not match ${REFERENCE_LOCALE}.json`);
    if (missing.length > 0) {
        console.error(`  Missing ${missing.length} key(s):`);
        for (const key of missing) console.error(`    - ${key}`);
    }
    if (extra.length > 0) {
        console.error(`  Extra ${extra.length} key(s):`);
        for (const key of extra) console.error(`    + ${key}`);
    }
}

process.exit(failed ? 1 : 0);
