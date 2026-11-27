import { json, withApi } from "@/lib/api";
import { newPartyOpeningInfo } from "@/server/services/party-opening";

export const dynamic = "force-dynamic";

/**
 * GET /api/v1/parties/opening-info
 * What the New party form needs to offer an opening balance before the party exists: the date
 * it will be dated on (`asOn`), the rupee currency and the foreign currencies to choose from.
 */
export const GET = withApi(async (_req, s) => json(await newPartyOpeningInfo(s)));
