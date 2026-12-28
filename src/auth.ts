import crypto from "crypto";
import { APP_CODE, BASE_HEADERS, PLATFORM, URLS, VNAME } from "./constants";
import { fetchWithTimeout } from "./fetch";

export interface AuthResult {
    cred: string;
    signToken: string;
    gameRole: string;
}

// ─── API Response Types ───────────────────────────────────────────

interface GrantResponse {
    status: number;
    msg?: string;
    data?: { code: string };
}

interface GenerateCredResponse {
    code: number;
    message?: string;
    data?: { cred: string; token: string; userId: string };
}

interface RefreshTokenResponse {
    code: number;
    message?: string;
    data?: { token: string };
}

interface BindingApp {
    appCode: string;
    bindingList?: Array<{
        defaultRole?: { roleId: string; serverId: string };
        roles?: Array<{ roleId: string; serverId: string }>;
    }>;
}

interface BindingResponse {
    code: number;
    message?: string;
    data?: { list: BindingApp[] };
}

// ─── Crypto ───────────────────────────────────────────────────────

/** V2 Sign: HMAC-SHA256 then MD5 */
export function generateSignV2(
    path: string,
    timestamp: string,
    platform: string,
    vName: string,
    salt: string
): string {
    const headerJson = JSON.stringify({ platform, timestamp, dId: "", vName });
    const s = `${path}${timestamp}${headerJson}`;
    const hmac = crypto.createHmac("sha256", salt).update(s).digest("hex");
    return crypto.createHash("md5").update(hmac).digest("hex");
}

// ─── Auth Steps ───────────────────────────────────────────────────

async function getOAuthCode(accountToken: string): Promise<string> {
    const response = await fetchWithTimeout(URLS.GRANT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: accountToken, appCode: APP_CODE, type: 0 }),
    });
    const json = await response.json() as GrantResponse;
    if (json.status !== 0 || !json.data?.code) {
        throw new Error(`[Auth Step 1] Failed to get OAuth code: ${json.msg ?? JSON.stringify(json)}`);
    }
    return json.data.code;
}

async function generateCred(oauthCode: string): Promise<{ cred: string }> {
    const response = await fetchWithTimeout(URLS.GENERATE_CRED, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            "platform": PLATFORM,
            "Referer": "https://www.skport.com/",
            "Origin": "https://www.skport.com",
        },
        body: JSON.stringify({ code: oauthCode, kind: 1 }),
    });
    const json = await response.json() as GenerateCredResponse;
    if (json.code !== 0 || !json.data?.cred) {
        throw new Error(`[Auth Step 2] Failed to generate cred: ${json.message ?? JSON.stringify(json)}`);
    }
    return { cred: json.data.cred };
}

async function getSignToken(cred: string): Promise<string> {
    const timestamp = String(Math.floor(Date.now() / 1000));
    const response = await fetchWithTimeout(URLS.REFRESH_TOKEN, {
        method: "GET",
        headers: {
            ...BASE_HEADERS,
            "cred": cred,
            "platform": PLATFORM,
            "vName": VNAME,
            "timestamp": timestamp,
            "sk-language": "en",
        },
    });
    const json = await response.json() as RefreshTokenResponse;
    if (json.code !== 0 || !json.data?.token) {
        throw new Error(`[Auth Step 3] Failed to get sign token: ${json.message ?? JSON.stringify(json)}`);
    }
    return json.data.token;
}

async function getPlayerBinding(cred: string, signToken: string): Promise<string> {
    const timestamp = String(Math.floor(Date.now() / 1000));
    const path = "/api/v1/game/player/binding";
    const sign = generateSignV2(path, timestamp, PLATFORM, VNAME, signToken);
    const response = await fetchWithTimeout(URLS.BINDING, {
        method: "GET",
        headers: {
            ...BASE_HEADERS,
            "cred": cred,
            "platform": PLATFORM,
            "vName": VNAME,
            "timestamp": timestamp,
            "sk-language": "en",
            "sign": sign,
        },
    });
    const json = await response.json() as BindingResponse;
    if (json.code !== 0 || !json.data?.list) {
        throw new Error(`[Auth Step 4] Failed to get player binding: ${json.message ?? JSON.stringify(json)}`);
    }

    for (const app of json.data.list) {
        if (app.appCode === "endfield" && (app.bindingList?.length ?? 0) > 0) {
            const binding = app.bindingList![0];
            const role = binding.defaultRole ?? binding.roles?.[0];
            if (role) {
                return `3_${role.roleId}_${role.serverId}`;
            }
        }
    }
    throw new Error("[Auth Step 4] No Endfield binding found. Make sure your account has an Endfield character.");
}

// ─── Main Export ──────────────────────────────────────────────────

export async function performAuthFlow(accountToken: string): Promise<AuthResult> {
    console.log("  [1/4] Getting OAuth code...");
    const oauthCode = await getOAuthCode(accountToken);

    console.log("  [2/4] Generating cred...");
    const { cred } = await generateCred(oauthCode);

    console.log("  [3/4] Getting sign token...");
    const signToken = await getSignToken(cred);

    console.log("  [4/4] Getting player binding (game role)...");
    const gameRole = await getPlayerBinding(cred, signToken);
    console.log(`  Auth complete! Game role: ${gameRole}`);

    return { cred, signToken, gameRole };
}
