// Fetches Endfield sanity from SKPORT card detail and records
// stamina-state.json. The file is rewritten when the predicted full
// time moves materially, or as a freshness heartbeat once the previous
// checked_at is over two hours old, so readers can tell how fresh the
// value is even when scheduled runs are thinned by GitHub.
import { existsSync, readFileSync, writeFileSync } from "fs";
import { performAuthFlow, generateSignV2 } from "./auth";
import { BASE_HEADERS, PLATFORM, VNAME } from "./constants";
import { fetchWithTimeout } from "./fetch";

const STATE_FILE = "stamina-state.json";
const REGEN_SECONDS = 432; // 7m12s per sanity

interface AccountConfig {
    accountToken: string;
    accountName: string;
    language?: string;
}

function writeState(state: Record<string, unknown>) {
    let prev: Record<string, unknown> | null = null;
    if (existsSync(STATE_FILE)) {
        try { prev = JSON.parse(readFileSync(STATE_FILE, "utf8")); } catch { /* ignore */ }
    }
    const sameFull = prev && state.full_at && prev.full_at &&
        Math.abs(Date.parse(state.full_at as string) - Date.parse(prev.full_at as string)) < 10 * 60 * 1000;
    const sameError = prev && state.error && prev.error === state.error && prev.error_detail === state.error_detail;
    const stale = !prev?.checked_at ||
        Date.now() - Date.parse(prev.checked_at as string) > 2 * 60 * 60 * 1000;
    if ((sameFull && !stale) || (sameError && !stale)) {
        console.log("No material change; state file left as-is.");
        return;
    }
    writeFileSync(STATE_FILE, JSON.stringify(state, null, 2) + "\n");
    console.log("State updated:", JSON.stringify(state));
}

async function main() {
    const tokensEnv = process.env.SKPORT_TOKENS;
    if (!tokensEnv) throw new Error("SKPORT_TOKENS environment variable is missing.");
    const accounts = JSON.parse(tokensEnv) as AccountConfig[];
    const config = accounts[0];
    const language = config.language ?? "ja";

    const { cred, signToken, gameRole } = await performAuthFlow(config.accountToken);

    const path = "/api/v1/game/endfield/card/detail";
    const timestamp = String(Math.floor(Date.now() / 1000));
    const sign = generateSignV2(path, timestamp, PLATFORM, VNAME, signToken);
    const headers: Record<string, string> = {
        ...BASE_HEADERS,
        "cred": cred,
        "platform": PLATFORM,
        "vName": VNAME,
        "timestamp": timestamp,
        "sk-language": language,
        "sk-game-role": gameRole,
        "sign": sign,
        "dId": "",
    };

    const response = await fetchWithTimeout(`https://zonai.skport.com${path}`, { method: "GET", headers });
    const data = await response.json() as {
        code: number;
        message?: string;
        data?: { detail?: { dungeon?: { curStamina: string | number; maxStamina: string | number; maxTs?: string | number } } };
    };
    const dungeon = data.data?.detail?.dungeon;
    if (data.code !== 0 || !dungeon) {
        throw new Error(`card/detail failed: [${data.code}] ${data.message ?? ""}`);
    }

    const current = Number(dungeon.curStamina);
    const max = Number(dungeon.maxStamina);
    const maxTs = dungeon.maxTs ? Number(dungeon.maxTs) : 0;
    const fullAt = maxTs > 0
        ? new Date(maxTs * 1000)
        : new Date(Date.now() + Math.max(0, max - current) * REGEN_SECONDS * 1000);

    writeState({
        game: "endfield",
        current,
        max,
        regen_seconds_per_unit: REGEN_SECONDS,
        checked_at: new Date().toISOString(),
        full_at: fullAt.toISOString(),
    });
}

main().catch((error) => {
    const detail = (error instanceof Error ? error.message : String(error)).slice(0, 300);
    writeState({
        game: "endfield",
        checked_at: new Date().toISOString(),
        error: "fetch_failed",
        error_detail: detail,
    });
    console.error(detail);
    process.exitCode = 1;
});
