import { performAuthFlow, generateSignV2 } from "./auth";
import { sendDiscordWebhook } from "./discord";
import { BASE_HEADERS, PLATFORM, URLS, VNAME } from "./constants";
import { fetchWithTimeout } from "./fetch";

// ─── Types ────────────────────────────────────────────────────────

interface AccountConfig {
    accountToken: string;
    accountName: string;
    language?: string;
}

interface ResourceInfo {
    name: string;
    count: number;
}

interface AttendanceData {
    signInCount?: number;
    awardIds?: Array<{ id: string }>;
    resourceInfoMap?: Record<string, ResourceInfo>;
}

interface AttendanceResponse {
    code: number;
    message?: string;
    data?: AttendanceData;
}

// ─── Check-in Logic ───────────────────────────────────────────────

async function performCheckin(config: AccountConfig): Promise<string> {
    const { accountToken, accountName, language = "en" } = config;

    const { cred, signToken, gameRole } = await performAuthFlow(accountToken);

    const path = "/web/v1/game/endfield/attendance";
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

    try {
        const response = await fetchWithTimeout(URLS.ATTENDANCE, { method: "POST", headers });
        const data = await response.json() as AttendanceResponse;

        let resultMsg = `**Endfield:** Check-in for \`${accountName}\``;

        if (data.code === 0) {
            const dayCount = data.data?.signInCount
                ? `\n Day: ${data.data.signInCount}`
                : "";
            const rewards = data.data?.awardIds
                ?.map(a => data.data!.resourceInfoMap?.[a.id])
                .filter((r): r is ResourceInfo => r != null)
                .map(r => `${r.name} x${r.count}`)
                .join(", ");
            const rewardStr = rewards ? `\n Rewards: ${rewards}` : "";
            resultMsg += `\n✅ Success!${dayCount}${rewardStr}`;
        } else if (
            data.code === 1001 ||
            data.code === 10001 ||
            data.message?.toLowerCase().includes("already")
        ) {
            resultMsg += `\n✅ Already signed in today.`;
        } else if (data.code === 10002) {
            resultMsg += `\n⚠️ Account token expired. Please update ACCOUNT_TOKEN.`;
        } else {
            resultMsg += `\n❌ Failed: [${data.code}] ${data.message}`;
        }

        return resultMsg;
    } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        return `**Endfield:** Check-in for \`${accountName}\`\n❌ Network Error: ${msg}`;
    }
}

// ─── Entry Point ──────────────────────────────────────────────────

async function main() {
    console.log("Starting Arknights Endfield Auto Check-in...\n");

    const tokensEnv = process.env.SKPORT_TOKENS;
    if (!tokensEnv) {
        console.error("Error: SKPORT_TOKENS environment variable is missing.");
        process.exit(1);
    }

    let accounts: AccountConfig[];
    try {
        const parsed = JSON.parse(tokensEnv);
        if (!Array.isArray(parsed)) throw new Error("SKPORT_TOKENS must be a JSON array.");
        accounts = parsed as AccountConfig[];
    } catch (error) {
        console.error("Error parsing SKPORT_TOKENS. Make sure the JSON format is valid.", error);
        process.exit(1);
    }

    const results: string[] = [];

    for (let i = 0; i < accounts.length; i++) {
        const account = accounts[i];
        console.log(`\nProcessing check-in for account: ${account.accountName}...`);
        try {
            const result = await performCheckin(account);
            console.log(result);
            results.push(result);
        } catch (error) {
            const msg = error instanceof Error ? error.message : String(error);
            const errMsg = `**Endfield:** Check-in for \`${account.accountName}\`\n❌ Error: ${msg}`;
            console.error(errMsg);
            results.push(errMsg);
        }

        if (i < accounts.length - 1) {
            await new Promise(resolve => setTimeout(resolve, 2000));
        }
    }

    const webhookUrl = process.env.DISCORD_WEBHOOK_URL;
    if (webhookUrl && results.some(r => r.includes("❌") || r.includes("⚠️"))) {
        console.log("\nSending webhook to Discord...");
        await sendDiscordWebhook(webhookUrl, results);
    } else {
        console.log("\nDiscord webhook URL not configured, skipping notification.");
    }

    console.log("Done!");

    if (results.some(r => r.includes("❌") || r.includes("⚠️"))) {
        process.exitCode = 1;
    }
}

main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
