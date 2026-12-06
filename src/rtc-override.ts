/** A token service entered in the settings; it takes the place of what the servers announce. */
export const rtcOverride = { serviceUrl: "" };

export type CallServer = { source: "manual" | "homeserver" | "well-known" | "none"; url?: string };
